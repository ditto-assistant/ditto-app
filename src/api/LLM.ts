import { isKnownPersonalPRThread } from "@/lib/codeThreads"
import { z } from "zod"
import type { User } from "firebase/auth"
import type { A2UIClientAction } from "@/components/chat-message/genUIProtocol"
import { getToken } from "@/api/auth"
import type { ConversationSurfaceContext } from "@/api/sessions"
import { getAPIBaseURL, routes } from "@/firebaseConfig"
import { desktopMusicLease } from "@/desktop/desktopMusicTools"
import { desktopObsidianLease } from "@/desktop/desktopObsidianTools"
import { xLocalChatAccounts } from "@/desktop/xLocalChatAccounts"
import type { ConversationStart } from "@/lib/conversationStart"
import type { MessageReplyRef } from "@/lib/messageReply"
import { APP_VERSION, getDeviceID } from "@/lib/deviceId"
import { fetchEventSource } from "@/lib/fetch-event-source"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getNativeEventSourceFetch } from "@/lib/nativeStreamingFetch"
import { getPlatformString } from "@/lib/platform"
import { getUserTimezoneOffset } from "@/lib/time"
import { devLog } from "@/lib/utils"
import {
  readTrajectoryControl,
  type TrajectoryControl,
} from "@/lib/trajectoryControl"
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
import type { ContentSafety, ToolCallResponse } from "@/types/memory"

type TextCallback = (text: string) => void

declare global {
  interface Window {
    /**
     * Simulator-only override for the mocked stream shape. Set by the
     * Playwright harnesses in scripts/tests before opening a thread.
     */
    __dittoSimulatorStreamConfig?: {
      paragraphs?: number
      chunkMs?: number
    }
  }
}

const ANDROID_APPROVED_STREAM_CHUNK_RUNES = 30
const ANDROID_APPROVED_STREAM_CHUNK_MS = 150
const ANDROID_STREAMING_MODERATION_OBFUSCATED_V1 = "obfuscated-v1"

export interface PromptRequestContext {
  deviceID: string
  appVersion: string
  platform: string
  androidStreamingModeration: string
  timezoneOffset: number
  /**
   * This app can show a message inside the running reply (`chat.user_message`),
   * so the backend may put one sent mid-reply there.
   */
  showsJoinedMessages: true
}

export function getPromptRequestContext(
  nativeEventSourceFetch = getNativeEventSourceFetch()
): PromptRequestContext {
  const platform = getPlatformString()
  return {
    deviceID: getDeviceID(),
    appVersion: APP_VERSION,
    platform,
    androidStreamingModeration:
      platform === "android" && !!nativeEventSourceFetch
        ? ANDROID_STREAMING_MODERATION_OBFUSCATED_V1
        : "",
    timezoneOffset: getUserTimezoneOffset(),
    showsJoinedMessages: true,
  }
}

export interface PromptV2Content {
  type: PromptContentType
  content: string
  originalFilename?: string
  safety?: ContentSafety
}

export interface MessageMention {
  type: "agent" | "user"
  id: string
  name?: string
  token?: string
}

export interface RespondingAgent {
  id: string
  name: string
}

export interface MentionChain {
  originAgentID?: string
  originPairID?: string
  triggeredByAgentID?: string
  triggeredByAgentName?: string
  path?: string[]
  blockedAgentIDs?: string[]
  hop: number
  maxHops: number
  stoppedByHopCap?: boolean
}

export interface PromptContextMention {
  // "workflow" is one of the user's saved workflows, picked to run now: the
  // pick is the go-ahead, so the turn starts it (backend chatv2-workflow-run).
  type:
    | "app"
    | "mcp_server"
    | "github_repo"
    | "artifact"
    | "memory"
    | "workflow"
    | "agent"
    | "user"
    | "space"
  id: string
  token: string
}

// Tool call information for streaming
/**
 * Per-message token consumption + billed cost, from the terminal `chat.usage`
 * SSE event (backend types/sse TokenUsage). Token counts are EXACT
 * provider-reported totals accumulated across every agent turn of the message;
 * When `costAvailable` is true, `costCredits` is the all-in message balance
 * debit in the same unit as user.balance (1e9 credits = $1 — see
 * billingFormat.ts). `embeddingCharacters` is a separate exact character
 * quantity and is never included in token totals. `estimatedInputBreakdown`
 * is a chars/4 estimate of the first call's input composition.
 */
export interface TokenUsage {
  pairID?: string
  model: string
  agentTurns: number
  inputTokens: number
  cachedInputTokens?: number
  outputTokens: number
  reasoningTokens?: number
  embeddingCharacters?: number
  costCredits: number
  /**
   * Fraction of one week's plan usage this message took (0.01 is 1%). Set only
   * on a weekly plan, where it is shown instead of `costCredits`.
   */
  planShare?: number
  /** With `planShare`: the part a credit balance paid. */
  walletCredits?: number
  coveredCostCredits?: number
  billed: boolean
  costAvailable: boolean
  coveredByDitto?: boolean
  byok?: boolean
  /** The user stopped this turn; its saved output is the partial answer. */
  stopped?: boolean
  execution?: ExecutionProvenance
  timings?: TurnTimings
  routedToolGroups?: RoutedToolGroup[]
  revokedTools?: string[]
  excludedToolGroups?: string[]
  blockedSideEffects?: BlockedSideEffect[]
  memoryComputation?: MemoryComputationSummary
  /**
   * Set when a model call in the turn was long enough to pay the model's
   * long-prompt rate: from `thresholdTokens` of input, input costs
   * `inputRateMultiplier` times the usual rate.
   */
  longPrompt?: {
    thresholdTokens: number
    inputRateMultiplier: number
  }
  estimatedInputBreakdown?: {
    systemPromptTokens: number
    toolSchemaTokens: number
    historyTokens: number
  }
}

export interface RoutedToolGroup {
  server: string
  active: number
  total: number
  expanded?: boolean
  reason?: string
}

export interface BlockedSideEffect {
  toolName: string
  reason: string
}

export interface MemoryComputationSummary {
  memoriesAnalyzed: number
  summary: string
  operation?: string
  details?: string[]
  durationMs: number
  verified: boolean
}

export interface TurnStageTiming {
  name: string
  ms: number
  calls?: number
}

export interface TurnTimings {
  wallMs: number
  queueWaitMs?: number
  preModelMs?: number
  firstTokenMs?: number
  firstVisibleTextMs?: number
  firstProgressMs?: number
  firstRoundTtftMs?: number
  ttftTotalMs?: number
  modelMs?: number
  reasoningMs?: number
  decodeMs?: number
  toolMs?: number
  postStreamMs?: number
  tokensPerSec?: number
  stages?: TurnStageTiming[]
}

/**
 * How a turn's model was chosen when the user is on Auto. `level` is their
 * setting, `tier` the rung the turn got, `reason` why. Absent when the user
 * picked the model.
 */
export interface ModelRouting {
  /** The model Auto sent the turn to. On the notice and in saved provenance. */
  model?: string
  /** The reasoning effort Auto asked for. On the notice and in saved provenance. */
  effort?: string
  /** Every model the user's level could have given the turn, fastest first. Only on the notice. */
  candidates?: string[]
  mode: string
  level: string
  tier: string
  reason: string
  decisionMs: number
}

export interface ExecutionProvenance {
  orchestration?: {
    mode: string
    mainModel: string
    costNanoUsd: number
    limitNanoUsd: number
    steps: Array<{
      role: string
      model: string
      costNanoUsd: number
      elapsedMs: number
      usagePending?: boolean
    }>
  }
  /** Set when the model was chosen for the user (Auto). */
  routing?: ModelRouting
  requestID?: string
  requestedModel: string
  finalModel?: string
  finalProvider?: string
  receiptID?: string
  receiptCost?: number
  totalAttempts: number
  attempts: ExecutionAttempt[]
}

export interface ExecutionAttempt {
  ordinal: number
  routeKind: string
  requestedModel: string
  canonicalModel: string
  providerModel?: string
  provider: string
  apiSurface?: string
  reasoningEffort?: string
  toolCapable?: boolean
  toolUsed?: boolean
  startedAt?: string
  endedAt?: string
  durationMs?: number
  outcome: string
  errorCategory?: string
  errorCode?: string
  errorStatus?: number
  errorSummary?: string
  fallbackReason?: string
  preFirstToken?: boolean
  finalBilled?: boolean
  byok?: boolean
}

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

/**
 * The (graph, thread) a stream runs in. Thread ids repeat across graphs
 * ("main" exists in every Ditto), so the backend keys streams by both;
 * `kgID` "" is the user's main memory.
 */
export interface PromptStreamScope {
  sessionId: string
  kgID: string
}

function promptStreamScopeQuery(scope?: PromptStreamScope): string {
  if (!scope) return ""
  const params = new URLSearchParams({ session_id: scope.sessionId })
  if (scope.kgID) params.set("kg", scope.kgID)
  return `?${params}`
}

/**
 * Stop the active prompt stream. Without a scope the backend stops EVERY
 * stream the user has in any graph (legacy semantics), so a Stop pressed in
 * one Ditto must pass its own scope (ditto-app#2243).
 */
export async function cancelPrompt(scope?: PromptStreamScope) {
  try {
    await fetchDittoAPIOrThrow(
      (userId) =>
        `/api/v2/users/${userId}/prompt/stop${promptStreamScopeQuery(scope)}`,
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

/** Without a scope the backend answers for ANY of the user's streams. */
export async function getStreamStatus(
  userID: string,
  scope?: PromptStreamScope
) {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${userID}/prompt/status${promptStreamScopeQuery(scope)}`,
    StreamStatusSchema
  )
}

// New simplified V2 caller that builds and sends `input` array (types.Content shape)
export async function prompt(opts: {
  /** Immutable principal for an account-scoped async prompt. */
  user?: User
  input: PromptV2Content[]
  textCallback?: TextCallback | null
  pendingTextCallback?: TextCallback | null
  approvedTextCallback?: TextCallback | null
  revealTextCallback?: TextCallback | null
  inputModerationCallback?: (payload: Record<string, unknown>) => void
  /**
   * The raw `model.routing` notice: sent before the reply starts on every
   * Auto turn (older backends: only when Auto chose the strongest model).
   */
  onModelRouting?: (routing: unknown) => void
  /** Realtime Pixel emote classified by Jev (`chat.emote`). */
  onChatEmote?: (emote: unknown) => void
  /** Realtime single-line rolling agent progress update (`chat.progress`). */
  onChatProgress?: (progress: unknown) => void
  onPairID?: (pairID: string) => void
  onImagePartial?: (toolCallId: string, index: number, b64: string) => void
  onImageCompleted?: (toolCallId: string, url: string, title: string) => void
  onToolCalls?: (toolCalls: ToolCallInfo[]) => void
  onToolCallProgress?: (toolCallData: any) => void
  onToolCallCompleted?: (id: string, name: string) => void
  onToolResult?: (toolResult: ToolCallResponse) => void
  onArtifactPresented?: (data: ArtifactPresentedEventData) => void
  onReasoningContent?: (content: string) => void
  onReasoningComplete?: () => void
  onOpen?: () => void
  onUsage?: (usage: TokenUsage) => void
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
  // Per-turn idempotency/echo id. Sent so the backend stamps this turn's WS
  // stream frames with it, letting the chat-socket bridge match and suppress
  // only THIS device's own turn (per-turn dedupe) instead of every stream frame
  // on the session.
  clientMessageID?: string
  // kgID is the active knowledge graph this turn saves into. Empty/omitted = the
  // user's main KG. A company graph requires write access (enforced server-side).
  kgID?: string
  /** Queue replay pins the captured contract; null explicitly preserves opt-out. */
  orchestration?: TrajectoryControl | null
  // Source tags the memory pair origin (e.g. "artifact_edit").
  source?: string
  // When true the backend skips automatic long-term memory retrieval for this
  // message. Explicit memory tools remain available to the model.
  skipMemories?: boolean
  // When true the backend skips legacy streaming tool-call/code-mode argument
  // deltas on the wire in favor of concise `chat.progress` summary frames.
  omitLegacyToolStream?: boolean
  // Connected chat apps whose user-owned memory graphs may supplement the
  // active workspace. "*" means every active app; omitted/empty means none.
  memorySourceProviders?: string[]
  // Connected integrations explicitly selected from the composer's @ picker.
  // The backend resolves these IDs against live, policy-filtered connections
  // before adding per-turn routing context.
  contextMentions?: PromptContextMention[]
  // Structured @agent / @user mentions validated server-side.
  mentions?: MessageMention[]
  // When provided, the backend persists this instead of the raw input.
  inputSummary?: PromptV2Content[]
  // When provided, the backend persists this instead of the raw LLM output.
  outputSummary?: PromptV2Content[]
  // Exact A2UI v0.9 event emitted by a fixed Ditto catalog component. The
  // backend validates it and supplies it to the agent as structured context.
  a2uiAction?: A2UIClientAction
  // Declares that this turn belongs to an adaptive Search card. The backend
  // must use this typed context to expose Gen UI tools/instructions; it is not
  // a hidden user prompt and must not be inferred from the session title.
  surfaceContext?: ConversationSurfaceContext
  // Where the user began this turn when that was not inside its thread (a
  // message typed on Home). The backend records it on the saved pair.
  conversationStart?: ConversationStart
  // Live Mode's Voice Agent sent this turn (@/lib/voiceAgentMessage). The
  // backend records it on the saved pair for the feed's label.
  voiceAgent?: boolean
  // Specific earlier message in this conversation that the user is explicitly
  // replying to (DITTO-3400). Resolved server-side within authorized scope.
  replyTo?: MessageReplyRef
}): Promise<string> {
  if (import.meta.env.VITE_SIMULATOR) {
    const { simulatePrompt } =
      await import("@/simulator/streams/simulatePrompt")
    return simulatePrompt(opts)
  }
  // Use array for efficient string building instead of concatenation
  const responseChunks: string[] = []
  const tok = await getToken(opts.user)
  if (tok.err) throw tok.err
  if (!tok.ok) throw new Error("Unable to get token")

  const nativeEventSourceFetch = getNativeEventSourceFetch()
  const requestContext = getPromptRequestContext(nativeEventSourceFetch)
  const { platform, timezoneOffset } = requestContext
  const useAndroidObfuscatedStreaming =
    requestContext.androidStreamingModeration ===
    ANDROID_STREAMING_MODERATION_OBFUSCATED_V1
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
    const localMusicLease = desktopMusicLease(getAPIBaseURL(), tok.ok.userID)
    if (localMusicLease) body.desktopToolsLease = localMusicLease
    const localObsidianLease = desktopObsidianLease(
      getAPIBaseURL(),
      tok.ok.userID
    )
    if (localObsidianLease) body.desktopObsidianLease = localObsidianLease
    // Public metadata of X accounts connected in this Ditto Desktop, so
    // list_connected_accounts can list them (x_local_connected_accounts).
    const localXAccounts = xLocalChatAccounts(tok.ok.userID)
    if (localXAccounts.length) body.localConnectedAccounts = [...localXAccounts]
    if (opts.clientMessageID) {
      body.clientMessageID = opts.clientMessageID
    }
    if (opts.kgID) {
      body.kgID = opts.kgID
    }
    if (opts.source) {
      body.source = opts.source
    }
    // Skip seed retrieval from the start for known PRs. The backend also
    // enforces this from the server-side thread mapping for older clients.
    const isPR = isKnownPersonalPRThread(tok.ok.userID, opts.sessionId)
    if (opts.skipMemories || isPR) {
      body.skipMemories = true
    }
    if (opts.omitLegacyToolStream) {
      body.omitLegacyToolStream = true
    }
    if (!isPR && opts.memorySourceProviders?.length) {
      body.memorySourceProviders = opts.memorySourceProviders
    }
    if (opts.contextMentions?.length) {
      body.contextMentions = opts.contextMentions
    }
    if (opts.mentions?.length) {
      body.mentions = opts.mentions
    }
    if (opts.inputSummary) {
      body.inputSummary = opts.inputSummary
    }
    if (opts.outputSummary) {
      body.outputSummary = opts.outputSummary
    }
    if (opts.a2uiAction) {
      body.a2uiAction = opts.a2uiAction
    }
    if (opts.replyTo) {
      body.replyTo = opts.replyTo
    }
    if (opts.surfaceContext) {
      body.surfaceContext = opts.surfaceContext
    }
    if (opts.conversationStart) {
      body.conversationStart = opts.conversationStart
    }
    if (opts.voiceAgent) {
      body.voiceAgent = true
    }

    // This explicit account/workspace opt-in applies to ordinary typed chat.
    // Document agents and other specialized surfaces keep their own contracts.
    if (
      !opts.source &&
      !opts.surfaceContext &&
      !opts.a2uiAction &&
      opts.input.every((part) => part.type === "text")
    ) {
      const orchestration =
        opts.orchestration === undefined
          ? readTrajectoryControl(tok.ok.userID, opts.kgID)
          : opts.orchestration
      if (orchestration) body.orchestration = orchestration
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tok.ok.token}`,
      "X-Device-ID": requestContext.deviceID,
      "X-App-Version": requestContext.appVersion,
      "X-Platform": platform,
    }
    if (useAndroidObfuscatedStreaming) {
      headers["X-Ditto-Android-Streaming-Moderation"] =
        requestContext.androidStreamingModeration
    }
    await fetchEventSource(routes.promptV2, {
      method: "POST",
      headers,
      fetch: nativeEventSourceFetch,
      openWhenHidden: true,
      body: JSON.stringify(body),
      onopen: async (response) => {
        if (response.status === 402) throw ErrorPaymentRequired
        // The backend refuses a concurrent prompt with 208 Already Reported —
        // a SUCCESS-class status, so `response.ok` is true and the refusal
        // used to read as an opened stream with zero events: the send
        // resolved as an empty answer (Search rendered "Ditto did not return
        // an answer" while the FIRST request streamed the real one).
        if (response.status === 208) {
          throw new Error(
            "Ditto is already answering. Stop the current response or wait for it to finish."
          )
        }
        if (!response.ok) throw await parsePromptErrorResponse(response)
        opts.onOpen?.()
      },
      onmessage: (message) => {
        try {
          const eventData = JSON.parse(message.data)

          // Handle all SSE events based on the event type
          switch (message.event) {
            case "chat.content": {
              // Backend sends: EventContent{Data: delta} -> {"data": "text content"}
              const content = String(eventData?.data || "")
              approvedTextDisplay.enqueue(content)
              if (!sawPendingAndroidContent) {
                responseChunks.push(content)
              }
              break
            }

            case "chat.content.pending": {
              const content = String(eventData?.data || "")
              sawPendingAndroidContent = true
              opts.pendingTextCallback?.(content)
              responseChunks.push(content)
              break
            }

            case "chat.content.approved": {
              const content = String(eventData?.data || "")
              if (opts.approvedTextCallback) {
                opts.approvedTextCallback(content)
              } else {
                approvedTextDisplay.enqueue(content)
              }
              break
            }

            case "chat.content.reveal_all": {
              const content = String(eventData?.data || "")
              approvedTextDisplay.cancel()
              opts.revealTextCallback?.(content)
              responseChunks.length = 0
              responseChunks.push(content)
              break
            }

            case "prompt.moderation": {
              const moderationPayload = moderationBlockedPayloadFrom(eventData)
              if (moderationPayload) {
                opts.inputModerationCallback?.(moderationPayload)
              }
              break
            }

            case "model.routing": {
              // Backend sends: EventContent{Data: ModelRouting} -> {"data": {...}}
              opts.onModelRouting?.(eventData?.data)
              break
            }

            case "chat.emote": {
              // Backend sends: EventContent{Data: ChatEmote} -> {"data": {...}}
              opts.onChatEmote?.(eventData?.data)
              break
            }

            case "chat.progress": {
              // Backend sends: EventContent{Data: ChatProgress} -> {"data": {...}}
              opts.onChatProgress?.(eventData?.data)
              break
            }

            case "reasoning.content": {
              // Backend sends: EventContent{Data: reasoningContent} -> {"data": "reasoning text"}
              const reasoningContent = String(eventData?.data || "")
              if (opts.onReasoningContent)
                opts.onReasoningContent(reasoningContent)
              break
            }

            case "reasoning.complete":
              // Backend sends: EventContent{} -> {}
              devLog("✅ [LLM] Reasoning complete")
              if (opts.onReasoningComplete) opts.onReasoningComplete()
              break

            case "tool.call.progress": {
              // Backend sends: EventContent{Data: {"id": "...", "name": "...", "arguments": "...", "type": "image_preview", "b64": "..."}}
              const toolCallProgressData = eventData?.data
              if (toolCallProgressData && opts.onToolCallProgress) {
                opts.onToolCallProgress(toolCallProgressData)
              }
              break
            }

            case "tool.call.completed": {
              // Backend sends: EventContent{Data: {"id": "...", "name": "..."}} -> {"data": {"id": "...", "name": "..."}}
              const toolCallCompletedData = eventData?.data
              if (toolCallCompletedData && opts.onToolCallCompleted) {
                const id = String(toolCallCompletedData.id || "")
                const name = String(toolCallCompletedData.name || "")
                if (id) {
                  devLog("✅ [LLM] Tool call completed", { id, name })
                  opts.onToolCallCompleted(id, name)
                }
              }
              break
            }

            case "tool.result": {
              // Backend sends: EventContent{Data: ToolCallResponse{ID, Output}} -> {"data": {"id": "...", "output": "..."}}
              const toolResultData = eventData?.data
              if (toolResultData && opts.onToolResult) {
                const id = firstString(toolResultData.id, toolResultData.ID)
                const output = stringifyToolOutput(
                  toolResultData.output ?? toolResultData.Output
                )
                // An empty output is still a completion — dropping it leaves
                // the tool call spinning forever in the UI.
                if (id) {
                  devLog("✅ [LLM] Tool result received", { id })
                  const originToolName = firstString(
                    toolResultData.originToolName,
                    toolResultData.OriginToolName
                  )
                  opts.onToolResult({
                    id,
                    output,
                    ...(originToolName ? { originToolName } : {}),
                  })
                }
              }
              break
            }

            case "artifact.present": {
              // Backend sends: EventContent{Data: {artifact, uri, markdownLink, presented}}
              const artifactPresentData = eventData?.data
              if (artifactPresentData && opts.onArtifactPresented) {
                devLog("✅ [LLM] Artifact presented", {
                  uri: artifactPresentData.uri,
                })
                opts.onArtifactPresented(
                  artifactPresentData as ArtifactPresentedEventData
                )
              }
              break
            }

            case "pair.created": {
              // Backend sends: EventContent{ID: pairID} -> {"id": "pair-id"}
              const pairId: string = String(eventData?.id || "")
              if (pairId) {
                devLog("✅ [LLM] Pair created", { pairId })
                if (opts.onPairID) {
                  approvedTextDisplay
                    .flush()
                    .then(() => opts.onPairID?.(pairId))
                }
              }
              break
            }

            case "image.partial": {
              // Backend sends: EventContent{Data: {"id": "...", "index": 0, "b64": "..."}} -> {"data": {"id": "...", "index": 0, "b64": "..."}}
              const imgPartialId = String(eventData?.data?.id || "")
              const idx = Number(eventData?.data?.index ?? 0)
              const b64 = String(eventData?.data?.b64 || "")
              if (!Number.isNaN(idx) && b64)
                opts.onImagePartial?.(imgPartialId, idx, b64)
              break
            }

            case "image.completed": {
              // Legacy image event sends {id, url, alt}; tolerate artifact-backed
              // shapes from newer streams and fallback paths.
              const { toolCallId, url, title } = getImageCompletionData(
                eventData?.data
              )
              if (url && toolCallId) {
                devLog("✅ [LLM] Image completed", { toolCallId, title })
                opts.onImageCompleted?.(toolCallId, url, title)
              }
              break
            }

            case "seed.memories": {
              // Backend sends: EventContent{Data: {"memories": [{pairID, parent?}]}} -> {"data": {"memories": [...]}}
              const seedMemoriesData = eventData?.data
              if (seedMemoriesData && opts.onSeedMemories) {
                devLog("✅ [LLM] Seed memories received", {
                  count: seedMemoriesData.memories?.length || 0,
                })
                opts.onSeedMemories(seedMemoriesData)
              }
              break
            }

            case "tool.calls": {
              // Backend sends: EventContent{Data: [ToolCallInfo]} -> {"data": [{"id": "...", "name": "...", "args": "{\"...\":...}"}]}
              const toolCalls: ToolCallInfo[] = eventData?.data ?? []
              if (toolCalls.length > 0) opts.onToolCalls?.(toolCalls)
              break
            }

            case "chat.usage": {
              // Backend sends: EventContent{Data: TokenUsage} -> {"data": {...}}
              const usage = eventData?.data as TokenUsage | undefined
              if (usage && typeof usage.inputTokens === "number") {
                devLog("✅ [LLM] Token usage received", usage)
                opts.onUsage?.(usage)
              }
              break
            }

            case "chat.compaction":
              break

            case "chat.done":
              break

            case "error": {
              // Backend sends EventContent{Message, Code, Ref, Action, Retryable}.
              // A classified failure (code present) carries its code and ref on
              // the error so toUserFacingError can pick copy and actions without
              // reading the message.
              const moderationPayload = moderationBlockedPayloadFrom(eventData)
              if (moderationPayload) {
                approvedTextDisplay.cancel()
                throw new ModerationBlockedError(moderationPayload)
              }
              const msg: string = String(eventData?.message || message.data)
              approvedTextDisplay.cancel()
              if (typeof eventData?.code === "string" && eventData.code) {
                throw new DittoHTTPError(0, msg, {
                  payload: {
                    code: eventData.code,
                    ref: eventData.ref,
                    action: eventData.action,
                    retryable: eventData.retryable,
                  },
                  referenceId:
                    typeof eventData.ref === "string"
                      ? eventData.ref
                      : undefined,
                })
              }
              throw new Error(msg)
            }

            default:
              console.warn("Unknown event: ", message.event)
              break
          }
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
