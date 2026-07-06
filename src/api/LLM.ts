import { z } from "zod"
import { getToken } from "@/api/auth"
import {
  type ChatSocketClient,
  type ChatSocketEvent,
  markLocalStreamEnd,
  markLocalStreamStart,
} from "@/api/chatSocket"
import { routes } from "@/firebaseConfig"
import { artifactEditPromptMarker } from "@/lib/artifactStructuredEdit"
import { APP_VERSION, getDeviceID } from "@/lib/deviceId"
import { fetchEventSource } from "@/lib/fetch-event-source"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getNativeEventSourceFetch } from "@/lib/nativeStreamingFetch"
import { getPlatformString } from "@/lib/platform"
import { getUserTimezoneOffset } from "@/lib/time"
import { devLog } from "@/lib/utils"
import { addSimulatorConversation } from "@/simulator/mockChatState"
import type { PromptContentType } from "@/types/content"
import {
  DittoBackendError,
  DittoHTTPError,
  ErrorPaymentRequired,
  isBackendErrorPayload,
  isPaymentRequiredError,
  isProblemDetail,
  MODERATION_BLOCKED_CODE,
  ModerationBlockedError,
  ProblemDetailError,
} from "@/types/errors"
import type { ContentSafety } from "@/types/memory"

type TextCallback = (text: string) => void

const ANDROID_APPROVED_STREAM_CHUNK_RUNES = 30
const ANDROID_APPROVED_STREAM_CHUNK_MS = 150
const ANDROID_STREAMING_MODERATION_OBFUSCATED_V1 = "obfuscated-v1"

export interface PromptV2Content {
  type: PromptContentType
  content: string
  originalFilename?: string
  safety?: ContentSafety
}

// Tool call information for streaming
export interface ToolCallInfo {
  id: string
  name: string
  args: string
}

export interface ArtifactPresentedEventData {
  toolCallID?: string
  toolCallId?: string
  artifact?: unknown
  uri?: string
  markdownLink?: string
  previewURL?: string
  fileURL?: string
  presented?: boolean
  message?: string
}

const stringifyToolOutput = (value: unknown) => {
  if (typeof value === "string") return value
  if (value == null) return ""
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const firstString = (...values: unknown[]) => {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value
  }
  return ""
}

const getImageCompletionData = (value: unknown) => {
  const data = asRecord(value)
  const artifact = asRecord(data?.artifact)
  return {
    toolCallId: firstString(data?.id, data?.toolCallID, data?.toolCallId),
    url: firstString(
      data?.url,
      data?.previewURL,
      data?.downloadURL,
      data?.fileURL,
      data?.previewUrl,
      data?.downloadUrl,
      data?.fileUrl,
      artifact?.previewURL,
      artifact?.downloadURL,
      artifact?.fileURL,
      artifact?.previewUrl,
      artifact?.downloadUrl,
      artifact?.fileUrl
    ),
    title: firstString(
      data?.alt,
      data?.title,
      artifact?.title,
      artifact?.path,
      artifact?.originalFilename
    ),
  }
}

const chunkTextByRunes = (text: string, chunkRunes: number): string[] => {
  if (!text) return []
  if (chunkRunes <= 0) return [text]
  const runes = Array.from(text)
  const chunks: string[] = []
  for (let index = 0; index < runes.length; index += chunkRunes) {
    chunks.push(runes.slice(index, index + chunkRunes).join(""))
  }
  return chunks
}

function createApprovedTextDisplayPacer(options: {
  enabled: boolean
  emit?: TextCallback | null
}) {
  let cancelled = false
  let queue = Promise.resolve()
  let activeTimer: ReturnType<typeof setTimeout> | undefined
  let resolveActiveTimer: (() => void) | undefined

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      resolveActiveTimer = resolve
      activeTimer = setTimeout(() => {
        activeTimer = undefined
        resolveActiveTimer = undefined
        resolve()
      }, ms)
    })

  const display = async (text: string) => {
    if (!text || cancelled) return
    if (!options.enabled) {
      options.emit?.(text)
      return
    }

    const chunks = chunkTextByRunes(text, ANDROID_APPROVED_STREAM_CHUNK_RUNES)
    for (const [index, chunk] of chunks.entries()) {
      if (cancelled) return
      options.emit?.(chunk)
      if (index < chunks.length - 1) {
        await sleep(ANDROID_APPROVED_STREAM_CHUNK_MS)
      }
    }
  }

  return {
    enqueue(text: string) {
      if (!options.emit) return
      if (!text) {
        if (!options.enabled) options.emit(text)
        return
      }
      queue = queue.then(() => display(text))
    },
    flush() {
      return queue
    },
    cancel() {
      cancelled = true
      if (activeTimer) {
        clearTimeout(activeTimer)
        activeTimer = undefined
      }
      resolveActiveTimer?.()
      resolveActiveTimer = undefined
    },
  }
}

const moderationBlockedPayloadFrom = (
  value: unknown
): Record<string, unknown> | null => {
  const data = asRecord(value)
  if (!data) return null
  const candidates = [
    data,
    asRecord(data.data),
    asRecord(data.error),
    asRecord(asRecord(data.data)?.error),
  ]
  return (
    candidates.find((candidate) => {
      if (!candidate) return false
      const code = firstString(candidate.code, asRecord(candidate.error)?.code)
      const type = firstString(candidate.type, asRecord(candidate.error)?.type)
      const normalizedCode = code.toLowerCase().replace(/-/g, "_")
      const normalizedType = type.toLowerCase().replace(/-/g, "_")
      return (
        normalizedCode === MODERATION_BLOCKED_CODE ||
        normalizedType.includes(MODERATION_BLOCKED_CODE)
      )
    }) ?? null
  )
}

const parsePromptErrorResponse = async (response: Response): Promise<Error> => {
  const fallbackMessage = `HTTP ${response.status}: ${response.statusText}`

  if (typeof response.text !== "function") {
    return new Error(fallbackMessage)
  }

  let text = ""
  try {
    text = await response.text()
  } catch (error) {
    return new DittoHTTPError(response.status, fallbackMessage, {
      cause: error,
      bodyText: "Unknown error",
    })
  }

  const trimmed = text.trim()
  if (!trimmed) return new DittoHTTPError(response.status, fallbackMessage)

  try {
    const parsed: unknown = JSON.parse(trimmed)
    const moderationPayload = moderationBlockedPayloadFrom(parsed)
    if (moderationPayload) {
      return new ModerationBlockedError(
        {
          ...moderationPayload,
          status: response.status,
        },
        { bodyText: trimmed }
      )
    }
    if (isProblemDetail(parsed)) return new ProblemDetailError(parsed)
    if (isBackendErrorPayload(parsed)) {
      return new DittoBackendError(parsed, { bodyText: trimmed })
    }
  } catch {
    // Fall through to a plain HTTP error when the body is not JSON.
  }

  return new DittoHTTPError(response.status, fallbackMessage, {
    bodyText: trimmed,
  })
}

const simulatorArtifactEditPlan = (inputText: string) => {
  if (!inputText.includes(artifactEditPromptMarker)) return null
  const artifactId = firstString(
    /"artifactId"\s*:\s*"([^"]+)"/.exec(inputText)?.[1]
  )
  const agentId = firstString(/"agentId"\s*:\s*"([^"]+)"/.exec(inputText)?.[1])
  const baseRevision = Number(
    /"baseRevision"\s*:\s*(\d+)/.exec(inputText)?.[1] ?? 1
  )
  if (!artifactId || !Number.isFinite(baseRevision)) return null

  const request =
    /User request:\s*([\s\S]+)$/i.exec(inputText)?.[1]?.trim() ||
    "Polish this file."

  return {
    type: "artifact.edit_plan",
    artifactId,
    agentId: agentId || "main",
    baseRevision,
    operations: [
      {
        type: "append",
        markdown: `## Ditto Draft Note\n\n${request}`,
      },
    ],
    summary: "Added a structured draft note to the file.",
  }
}

// Cancel an active prompt streaming request
export async function cancelPrompt() {
  try {
    await fetchDittoAPIOrThrow(
      (userId) => `/api/v2/users/${userId}/prompt/stop`,
      z.void(),
      { method: "POST" }
    )
    return true
  } catch {
    // 404 (no active prompt) or any error - return false
    return false
  }
}

// Get stream status for cross-device sync
const StreamStatusSchema = z.object({ isStreaming: z.boolean() })

export async function getStreamStatus(userID: string) {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${userID}/prompt/status`,
    StreamStatusSchema
  )
}

// ---------------------------------------------------------------------------
// Pure stream-render dispatch (transport-agnostic)
// ---------------------------------------------------------------------------

/**
 * The render callbacks a stream transport drives. Extracted from `prompt`'s
 * option bag so BOTH transports feed the exact same render path:
 * - the SSE `prompt()` caller (artifact edits, and any remaining direct callers)
 * - the unified WebSocket chat pipeline (ChatSocketContext → conversation store)
 *
 * Wave 1b of the backend publishes each streamer event as a WS frame whose
 * `type` is the canonical SSE EventType (e.g. "chat.content") and whose payload
 * is byte-identical to the corresponding `sse.Event`. So the FE reuses this
 * dispatch verbatim; only the transport feeding it changes.
 */
export interface StreamEventCallbacks {
  textCallback?: TextCallback | null
  pendingTextCallback?: TextCallback | null
  approvedTextCallback?: TextCallback | null
  revealTextCallback?: TextCallback | null
  inputModerationCallback?: (payload: Record<string, unknown>) => void
  onPairID?: (pairID: string) => void
  onImagePartial?: (toolCallId: string, index: number, b64: string) => void
  onImageCompleted?: (toolCallId: string, url: string, title: string) => void
  onToolCalls?: (toolCalls: ToolCallInfo[]) => void
  onToolCallProgress?: (toolCallData: any) => void
  onToolCallCompleted?: (id: string, name: string) => void
  onToolResult?: (toolResult: { id: string; output: string }) => void
  onArtifactPresented?: (data: ArtifactPresentedEventData) => void
  onReasoningContent?: (content: string) => void
  onReasoningComplete?: () => void
  onSeedMemories?: SeedMemoriesCallback
}

export type SeedMemoriesCallback = (seedMemories: SeedMemoriesPayload) => void

export interface SeedMemoriesPayload {
  memories: Array<{
    pairID: string
    parent?: string
    preview?: string
    timestamp?: string
    cosineSim?: number
    recencyScore?: number
    frequencyScore?: number
    compositeScore?: number
    recencyExp?: number
    subjectSemMatch?: number
    sessionContinuity?: number
    neighborDensity?: number
    reranked?: boolean
    crossEncoderScore?: number
    rankBefore?: number
    rankAfter?: number
  }>
  retrieval?: {
    w1Similarity: number
    w2Recency: number
    w3Frequency: number
    predictedIntent: string
    v2Cosine?: number
    v2RecencyLinear?: number
    v2RecencyExp?: number
    v2SubjectFrequency?: number
    v2SubjectSemMatch?: number
    v2SessionContinuity?: number
    v2NeighborDensity?: number
    v2Scale?: number
    variant?: string
    reranked?: boolean
  }
}

/**
 * A single decoded stream event. `type` is the canonical SSE/WS EventType; the
 * remaining fields mirror the `sse.Event` payload shape the switch reads:
 * - `data`    — most events (delta strings, tool payloads, image frames, …)
 * - `id`      — `pair.created`
 * - `message` — moderation/error metadata
 */
export interface StreamEvent {
  type: string
  data?: unknown
  id?: string
  message?: string
}

/**
 * PURE render dispatch: map one decoded stream event to the matching render
 * callback. No transport coupling, no accumulation, no throwing — lifecycle
 * frames (stream.start/done/error) and the SSE `error` control frame are the
 * caller's responsibility. Both the SSE and WS transports call this.
 */
export function applyStreamEvent(
  event: StreamEvent,
  opts: StreamEventCallbacks
): void {
  switch (event.type) {
    case "chat.content": {
      // Backend sends: EventContent{Data: delta} -> {"data": "text content"}
      opts.textCallback?.(String(event.data ?? ""))
      break
    }

    case "chat.content.pending": {
      opts.pendingTextCallback?.(String(event.data ?? ""))
      break
    }

    case "chat.content.approved": {
      opts.approvedTextCallback?.(String(event.data ?? ""))
      break
    }

    case "chat.content.reveal_all": {
      opts.revealTextCallback?.(String(event.data ?? ""))
      break
    }

    case "prompt.moderation": {
      const moderationPayload = moderationBlockedPayloadFrom(event)
      if (moderationPayload) {
        opts.inputModerationCallback?.(moderationPayload)
      }
      break
    }

    case "reasoning.content": {
      opts.onReasoningContent?.(String(event.data ?? ""))
      break
    }

    case "reasoning.complete": {
      devLog("✅ [LLM] Reasoning complete")
      opts.onReasoningComplete?.()
      break
    }

    case "tool.call.progress": {
      if (event.data != null && opts.onToolCallProgress) {
        opts.onToolCallProgress(event.data)
      }
      break
    }

    case "tool.call.completed": {
      const toolCallCompletedData = asRecord(event.data)
      if (toolCallCompletedData && opts.onToolCallCompleted) {
        const id = String(toolCallCompletedData.id ?? "")
        const name = String(toolCallCompletedData.name ?? "")
        if (id) {
          devLog("✅ [LLM] Tool call completed", { id, name })
          opts.onToolCallCompleted(id, name)
        }
      }
      break
    }

    case "tool.result": {
      const toolResultData = asRecord(event.data)
      if (toolResultData && opts.onToolResult) {
        const id = firstString(toolResultData.id, toolResultData.ID)
        const output = stringifyToolOutput(
          toolResultData.output ?? toolResultData.Output
        )
        if (id && output) {
          devLog("✅ [LLM] Tool result received", { id })
          opts.onToolResult({ id, output })
        }
      }
      break
    }

    case "artifact.present": {
      const artifactPresentData = asRecord(event.data)
      if (artifactPresentData && opts.onArtifactPresented) {
        devLog("✅ [LLM] Artifact presented", {
          uri: artifactPresentData.uri,
        })
        opts.onArtifactPresented(event.data as ArtifactPresentedEventData)
      }
      break
    }

    case "pair.created": {
      // Backend sends: EventContent{ID: pairID} -> {"id": "pair-id"}
      const pairId = String(event.id ?? "")
      if (pairId) {
        devLog("✅ [LLM] Pair created", { pairId })
        opts.onPairID?.(pairId)
      }
      break
    }

    case "image.partial": {
      const imgData = asRecord(event.data)
      const imgPartialId = String(imgData?.id ?? "")
      const idx = Number(imgData?.index ?? 0)
      const b64 = String(imgData?.b64 ?? "")
      if (!Number.isNaN(idx) && b64) {
        opts.onImagePartial?.(imgPartialId, idx, b64)
      }
      break
    }

    case "image.completed": {
      // Legacy image event sends {id, url, alt}; tolerate artifact-backed
      // shapes from newer streams and fallback paths.
      const { toolCallId, url, title } = getImageCompletionData(event.data)
      if (url && toolCallId) {
        devLog("✅ [LLM] Image completed", { toolCallId, title })
        opts.onImageCompleted?.(toolCallId, url, title)
      }
      break
    }

    case "seed.memories": {
      const seedMemoriesData = asRecord(event.data)
      if (seedMemoriesData && opts.onSeedMemories) {
        devLog("✅ [LLM] Seed memories received", {
          count: Array.isArray(seedMemoriesData.memories)
            ? seedMemoriesData.memories.length
            : 0,
        })
        opts.onSeedMemories(event.data as SeedMemoriesPayload)
      }
      break
    }

    case "tool.calls": {
      const toolCalls = (event.data ?? []) as ToolCallInfo[]
      if (toolCalls.length > 0) opts.onToolCalls?.(toolCalls)
      break
    }

    case "chat.done":
    case "done":
      break

    default:
      break
  }
}

// ---------------------------------------------------------------------------
// Unified WebSocket chat transport
// ---------------------------------------------------------------------------

/**
 * Normalize a raw chat-socket frame to the {@link StreamEvent} shape the render
 * dispatch reads. Wave 1b of the backend publishes each streamer event as a
 * frame whose `type` is the canonical SSE EventType and whose payload matches
 * the SSE `sse.Event`, so the mapping is a straight field copy. The one
 * exception is text deltas: the unified backend
 * (agentChatQueueStreamer.SendChatContent) rides the delta on the WS envelope's
 * `content` field, not `data` — for both the canonical `chat.content` type and
 * the legacy `stream.content` type — so normalize both to `chat.content` with
 * the delta in `data` (where applyStreamEvent's chat.content case reads it).
 */
export function streamFrameToStreamEvent(frame: ChatSocketEvent): StreamEvent {
  if (frame.type === "chat.content" || frame.type === "stream.content") {
    return { type: "chat.content", data: frame.content }
  }
  // The backend puts the turn's USER input text on the stream.start frame's
  // `content` (see agentChatQueueStreamer.publish). Carry it through so the
  // remote-turn slot renders the user bubble FROM the stream — option 2, the
  // WS-driven user message — instead of the old empty-input slot that waited on
  // an unreliable terminal refetch (which dropped the user bubble entirely for
  // queued / other-device turns). Reconciliation with a self-authored optimistic
  // pair is by clientMessageID (the central bridge suppresses locally-owned
  // turns, so there is no double-render).
  if (frame.type === "stream.start") {
    return { type: "stream.start", data: frame.content, id: frame.id }
  }
  return {
    type: frame.type,
    data: frame.data,
    id: frame.id,
    message: frame.error || undefined,
  }
}

export interface StreamAppChatParams {
  client: ChatSocketClient
  /** Thread topic the turn is enqueued on (thread:<ownerUid>\x00<threadID>). */
  topic: string
  /** Idempotency + frame-correlation key; also the optimistic pair's temp id. */
  clientMessageID: string
  /** The turn's text (the full input array — incl. attachments — rides metadata). */
  content: string
  metadata?: Record<string, unknown>
  opts: StreamEventCallbacks
}

/**
 * Send an interactive chat turn over the unified WebSocket pipeline and render
 * its response from the streamed frames. Mirrors {@link prompt}'s contract so
 * callers keep their existing optimistic/finalize/error handling verbatim:
 * - resolves with the accumulated assistant text on `stream.done`
 * - rejects (ModerationBlockedError / Error) on `stream.error` / `error`
 * - drives {@link applyStreamEvent} for every semantic frame in wire order
 *
 * The frame listener is registered BEFORE the enqueue so a fast first frame is
 * never missed, and the turn is marked locally-owned for its lifetime so the
 * central ChatSocketContext bridge does not also render it.
 */
export function streamAppChatOverSocket(
  params: StreamAppChatParams
): Promise<string> {
  const { client, topic, clientMessageID, content, metadata, opts } = params
  return new Promise<string>((resolve, reject) => {
    const responseChunks: string[] = []
    let settled = false
    let dispose: (() => void) | undefined
    // Wave 3 fan-out publishes every frame to BOTH the thread topic and the
    // user's `userstream:` topic, so this socket receives each of THIS turn's
    // frames twice. seq is monotonic per turn (assigned by the WSSink), so a
    // high-water mark dedups the second copy — without it, every token renders
    // twice and interleaves ("GotGot it it …"). Frames without a numeric seq
    // (pre-Wave-3 / non-stream) are never deduped.
    let lastRenderedSeq = 0
    const finish = (run: () => void) => {
      if (settled) return
      settled = true
      dispose?.()
      markLocalStreamEnd(clientMessageID)
      run()
    }

    // Accumulate the assistant text for the resolved value, mirroring prompt().
    const wrappedOpts: StreamEventCallbacks = {
      ...opts,
      textCallback: (c) => {
        responseChunks.push(c)
        opts.textCallback?.(c)
      },
      revealTextCallback: (c) => {
        responseChunks.length = 0
        responseChunks.push(c)
        opts.revealTextCallback?.(c)
      },
    }

    const rejectFromFrame = (frame: ChatSocketEvent, fallback: string) => {
      const moderationPayload = moderationBlockedPayloadFrom(frame)
      if (moderationPayload) {
        finish(() => reject(new ModerationBlockedError(moderationPayload)))
        return
      }
      finish(() => reject(new Error(frame.error || fallback)))
    }

    markLocalStreamStart(clientMessageID)
    dispose = client.onEvent((frame) => {
      // Only this turn's frames. Semantic frames without a clientMessageID are
      // accepted (single active interactive turn per composer under Wave 2).
      if (frame.clientMessageID && frame.clientMessageID !== clientMessageID) {
        return
      }
      // Drop the duplicate copy of this turn's frame (thread topic + userstream
      // both deliver it). seq is a per-turn high-water mark starting at 1; a 0
      // means "no seq" (schema default), so only dedup real seq'd frames.
      if (frame.seq > 0) {
        if (frame.seq <= lastRenderedSeq) return
        lastRenderedSeq = frame.seq
      }
      switch (frame.type) {
        case "stream.start":
          return
        case "stream.done":
          finish(() => resolve(responseChunks.join("")))
          return
        case "stream.error":
          rejectFromFrame(frame, "The response stream failed.")
          return
        case "error":
          rejectFromFrame(frame, "The server rejected your message.")
          return
        // Non-render lifecycle/queue frames: ignore (completion is driven by the
        // stream.* lifecycle above).
        case "message":
        case "keepalive":
        case "ready":
        case "subscribed":
        case "prompt.status":
        case "queue.summary.snapshot":
        case "queue.messages.snapshot":
        case "sync.required":
          return
        default:
          applyStreamEvent(streamFrameToStreamEvent(frame), wrappedOpts)
      }
    })

    const enqueued = client.enqueue(topic, {
      clientMessageID,
      content,
      metadata,
    })
    if (!enqueued) {
      finish(() =>
        reject(
          new Error("Couldn't send your message. Reconnecting — try again.")
        )
      )
    }
  })
}

// New simplified V2 caller that builds and sends `input` array (types.Content shape)
export async function prompt(opts: {
  input: PromptV2Content[]
  textCallback?: TextCallback | null
  pendingTextCallback?: TextCallback | null
  approvedTextCallback?: TextCallback | null
  revealTextCallback?: TextCallback | null
  inputModerationCallback?: (payload: Record<string, unknown>) => void
  onPairID?: (pairID: string) => void
  onImagePartial?: (toolCallId: string, index: number, b64: string) => void
  onImageCompleted?: (toolCallId: string, url: string, title: string) => void
  onToolCalls?: (toolCalls: ToolCallInfo[]) => void
  onToolCallProgress?: (toolCallData: any) => void
  onToolCallCompleted?: (id: string, name: string) => void
  onToolResult?: (toolResult: { id: string; output: string }) => void
  onArtifactPresented?: (data: ArtifactPresentedEventData) => void
  onReasoningContent?: (content: string) => void
  onReasoningComplete?: () => void
  onOpen?: () => void
  onSeedMemories?: (seedMemories: {
    memories: Array<{
      pairID: string
      parent?: string
      preview?: string
      timestamp?: string
      cosineSim?: number
      recencyScore?: number
      frequencyScore?: number
      compositeScore?: number
      recencyExp?: number
      subjectSemMatch?: number
      sessionContinuity?: number
      neighborDensity?: number
      reranked?: boolean
      crossEncoderScore?: number
      rankBefore?: number
      rankAfter?: number
    }>
    retrieval?: {
      w1Similarity: number
      w2Recency: number
      w3Frequency: number
      predictedIntent: string
      v2Cosine?: number
      v2RecencyLinear?: number
      v2RecencyExp?: number
      v2SubjectFrequency?: number
      v2SubjectSemMatch?: number
      v2SessionContinuity?: number
      v2NeighborDensity?: number
      v2Scale?: number
      variant?: string
      reranked?: boolean
    }
  }) => void
  // Backend now fetches these concurrently - see backend/pkg/api/v2/chatv2.go
  personalitySummary?: string
  memoryStats?: string
  sessionId?: string | null
  // kgID is the active knowledge graph this turn saves into. Empty/omitted = the
  // user's main KG. A company graph requires write access (enforced server-side).
  kgID?: string
  // Source tags the memory pair origin (e.g. "artifact_edit").
  source?: string
  // When provided, the backend persists this instead of the raw input.
  inputSummary?: PromptV2Content[]
  // When provided, the backend persists this instead of the raw LLM output.
  outputSummary?: PromptV2Content[]
}): Promise<string> {
  if (import.meta.env.VITE_SIMULATOR) {
    opts.onOpen?.()
    const inputText = opts.input
      .map((part) => (typeof part.content === "string" ? part.content : ""))
      .join("\n")
    const editPlan = simulatorArtifactEditPlan(inputText)
    if (editPlan) {
      opts.onToolResult?.({
        id: "sim-artifact-edit-plan",
        output: JSON.stringify(editPlan),
      })
      const text = "I prepared a structured edit plan for this file."
      opts.textCallback?.(text)
      return text
    }

    const simulatorStreamConfig =
      typeof window === "undefined"
        ? undefined
        : (
            window as typeof window & {
              __dittoSimulatorStreamConfig?: {
                paragraphs?: number
                chunkMs?: number
              }
            }
          ).__dittoSimulatorStreamConfig
    // Longer, slower chunks so QA can toggle the Files sidebar mid-stream and
    // watch scroll via `window.__dittoReadChatScroll` / `__dittoSampleScroll`.
    const SIMULATOR_STREAM_PARAGRAPHS = simulatorStreamConfig?.paragraphs ?? 14
    const SIMULATOR_STREAM_CHUNK_MS = simulatorStreamConfig?.chunkMs ?? 90
    const text = Array.from(
      { length: SIMULATOR_STREAM_PARAGRAPHS },
      (_, index) =>
        `Simulator streamed response paragraph ${index + 1}: this text is intentionally long so the assistant message grows over several seconds. Use DevTools — __dittoSampleScroll(200) — while opening and closing the right Files sidebar to confirm scroll position is not reset to the top. Reflow from sidebar width changes should preserve relative position when you are not pinned to the bottom.`
    ).join("\n\n")
    const chunks = text.match(/.{1,32}(?:\s|$)/g) ?? [text]
    for (const chunk of chunks) {
      await new Promise((resolve) =>
        setTimeout(resolve, SIMULATOR_STREAM_CHUNK_MS)
      )
      opts.textCallback?.(chunk)
    }
    const memory = addSimulatorConversation(opts.sessionId, opts.input, text)
    opts.onPairID?.(memory.id)
    return text
  }

  const timezoneOffset = getUserTimezoneOffset()

  // Use array for efficient string building instead of concatenation
  const responseChunks: string[] = []
  const tok = await getToken()
  if (tok.err) throw tok.err
  if (!tok.ok) throw new Error("Unable to get token")

  const nativeEventSourceFetch = getNativeEventSourceFetch()
  const platform = getPlatformString()
  const useAndroidObfuscatedStreaming =
    platform === "android" && !!nativeEventSourceFetch
  const approvedTextDisplay = createApprovedTextDisplayPacer({
    enabled:
      platform === "android" &&
      !!nativeEventSourceFetch &&
      !useAndroidObfuscatedStreaming,
    emit: opts.textCallback,
  })
  let sawPendingAndroidContent = false

  try {
    // Backend now fetches personalitySummary and memoryStats concurrently
    // See backend/pkg/api/v2/chatv2.go for the errgroup implementation
    const body: Record<string, unknown> = {
      userID: tok.ok.userID,
      input: opts.input,
      personalitySummary: opts.personalitySummary ?? "",
      timezoneOffset,
      memoryStats: opts.memoryStats ?? "",
    }
    if (opts.sessionId) {
      body.sessionID = opts.sessionId
    }
    if (opts.kgID) {
      body.kgID = opts.kgID
    }
    if (opts.source) {
      body.source = opts.source
    }
    if (opts.inputSummary) {
      body.inputSummary = opts.inputSummary
    }
    if (opts.outputSummary) {
      body.outputSummary = opts.outputSummary
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tok.ok.token}`,
      "X-Device-ID": getDeviceID(),
      "X-App-Version": APP_VERSION,
      "X-Platform": platform,
      "X-Email": tok.ok.email ?? "",
    }
    if (useAndroidObfuscatedStreaming) {
      headers["X-Ditto-Android-Streaming-Moderation"] =
        ANDROID_STREAMING_MODERATION_OBFUSCATED_V1
    }

    // Wrap the caller's callbacks so the SHARED render dispatch (applyStreamEvent)
    // still gets the SSE transport's extras: Android reveal pacing, response
    // accumulation for the return value, and the pair.created flush-then-finalize.
    const wrappedOpts: StreamEventCallbacks = {
      ...opts,
      textCallback: (content) => {
        approvedTextDisplay.enqueue(content)
        if (!sawPendingAndroidContent) responseChunks.push(content)
      },
      pendingTextCallback: (content) => {
        sawPendingAndroidContent = true
        opts.pendingTextCallback?.(content)
        responseChunks.push(content)
      },
      approvedTextCallback: (content) => {
        if (opts.approvedTextCallback) opts.approvedTextCallback(content)
        else approvedTextDisplay.enqueue(content)
      },
      revealTextCallback: (content) => {
        approvedTextDisplay.cancel()
        opts.revealTextCallback?.(content)
        responseChunks.length = 0
        responseChunks.push(content)
      },
      onPairID: (pairId) => {
        approvedTextDisplay.flush().then(() => opts.onPairID?.(pairId))
      },
    }

    await fetchEventSource(routes.promptV2, {
      method: "POST",
      headers,
      fetch: nativeEventSourceFetch,
      openWhenHidden: true,
      body: JSON.stringify(body),
      onopen: async (response) => {
        if (response.status === 402) throw ErrorPaymentRequired
        if (!response.ok) throw await parsePromptErrorResponse(response)
        opts.onOpen?.()
      },
      onmessage: (message) => {
        try {
          const eventData = JSON.parse(message.data)

          // `error` is a transport CONTROL frame (moderation block / fatal): it
          // aborts the stream by throwing, so it stays here rather than in the
          // pure render dispatch.
          if (message.event === "error") {
            // Backend sends: EventContent{Message: msg} -> {"message": "error message"}
            const moderationPayload = moderationBlockedPayloadFrom(eventData)
            if (moderationPayload) {
              approvedTextDisplay.cancel()
              throw new ModerationBlockedError(moderationPayload)
            }
            const msg: string = String(eventData?.message || message.data)
            approvedTextDisplay.cancel()
            throw new Error(msg)
          }

          const payload =
            eventData && typeof eventData === "object" ? eventData : {}
          applyStreamEvent({ ...payload, type: message.event }, wrappedOpts)
        } catch (e) {
          console.error("Error parsing SSE event:", e, message.data)
          // Propagate critical parsing errors to the error handler
          if (
            e instanceof SyntaxError ||
            (e instanceof Error && e.message.includes("JSON"))
          ) {
            throw new Error(
              `Failed to parse server response: ${e instanceof Error ? e.message : String(e)}`
            )
          }
          // Propagate backend stream errors (from "error" SSE events)
          // These are intentional error signals from the server, not parse failures
          if (message.event === "error") {
            throw e
          }
          // Log but continue for non-critical errors
        }
      },
      onerror: (error) => {
        if (isPaymentRequiredError(error)) {
          throw ErrorPaymentRequired
        }
        throw error
      },
    })
    await approvedTextDisplay.flush()

    // If we get here, the streaming completed successfully
    return responseChunks.join("")
  } catch (error) {
    approvedTextDisplay.cancel()
    if (isPaymentRequiredError(error)) {
      throw ErrorPaymentRequired
    }
    throw error
  }
}
