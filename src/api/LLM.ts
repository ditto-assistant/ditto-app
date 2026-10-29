import { z } from "zod"
import type { User } from "firebase/auth"
import type { A2UIClientAction } from "@/components/chat-message/genUIProtocol"
import { getToken } from "@/api/auth"
import type { ConversationSurfaceContext } from "@/api/sessions"
import { routes } from "@/firebaseConfig"
import { artifactEditPromptMarker } from "@/lib/artifactStructuredEdit"
import {
  type ConversationStart,
  conversationStartMetadata,
} from "@/lib/conversationStart"
import { APP_VERSION, getDeviceID } from "@/lib/deviceId"
import { fetchEventSource } from "@/lib/fetch-event-source"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getNativeEventSourceFetch } from "@/lib/nativeStreamingFetch"
import { getPlatformString } from "@/lib/platform"
import { getUserTimezoneOffset } from "@/lib/time"
import { devLog } from "@/lib/utils"
import {
  addSimulatorConversation,
  simulatorSeedMemories,
} from "@/simulator/mockChatState"
import { simulatorScenario } from "@/simulator/simulatorScenario"
import {
  isWorkflowFromChatPrompt,
  runWorkflowFromChatTurn,
} from "@/simulator/scenarios/workflowFromChat"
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
import type { ContentSafety, ContentV2, ToolCallResponse } from "@/types/memory"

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
  }
}

export interface PromptV2Content {
  type: PromptContentType
  content: string
  originalFilename?: string
  safety?: ContentSafety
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
  coveredCostCredits?: number
  billed: boolean
  costAvailable: boolean
  coveredByDitto?: boolean
  byok?: boolean
  /** The user stopped this turn; its saved output is the partial answer. */
  stopped?: boolean
  execution?: ExecutionProvenance
  estimatedInputBreakdown?: {
    systemPromptTokens: number
    toolSchemaTokens: number
    historyTokens: number
  }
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
 * Gen UI fixtures for the simulator.
 *
 * The simulator could not emit a gen_ui card at all, so every Gen UI surface —
 * the chat cards, the drawer, the Search panel — was unreachable in the one
 * environment that runs without a backend. That is why schema and routing
 * regressions kept reaching production before anyone could see them.
 *
 * Keyed off the prompt text so a person (or a harness) can ask for a specific
 * shape on demand rather than hoping the model produces one.
 */
const simulatorGenUICard = (
  uiId: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
  kind: "gen_ui",
  version: "1",
  uiId,
  placement: "attention",
  presentation: "review",
  state: "approval",
  eyebrow: "SIMULATOR",
  title: "Review the launch checklist",
  summary: "Two items still need a decision before Thursday.",
  sections: [
    {
      type: "checklist",
      title: "Blocking",
      body: "",
      items: [
        {
          id: "copy",
          label: "Final copy review",
          value: "2 pages",
          description: "Marketing signed off on the hero, not the FAQ.",
          status: "ready",
        },
        {
          id: "perf",
          label: "Perf budget",
          value: "1.4s",
          description: "Above the 1s target on the 5k-line document.",
          status: "working",
        },
      ],
    },
  ],
  actions: [
    {
      id: "approve",
      label: "Approve",
      kind: "respond",
      response: "Approve the launch checklist.",
      style: "primary",
    },
    {
      id: "hold",
      label: "Hold",
      kind: "respond",
      response: "Hold the launch until perf is under budget.",
      style: "secondary",
    },
  ],
  inputs: [],
  ...overrides,
})

const simulatorGenUIForPrompt = (
  inputText: string
): Record<string, unknown> | null => {
  const text = inputText.toLowerCase()
  // Mirrors what the real model emits for "ask me about X": the choices are
  // an `options` SECTION, with no inputs and one action. This shape used to
  // render as dead rows with nothing to click.
  if (text.includes("hobbies") || text.includes("gen ui options")) {
    return simulatorGenUICard("sim-gen-ui-options", {
      presentation: "choice",
      eyebrow: "Getting to know Omar",
      title: "What hobbies do you enjoy in your free time?",
      summary: "",
      sections: [
        {
          type: "options",
          title: "Pick any that apply",
          body: "",
          items: [
            "Reading",
            "Music",
            "Sports or fitness",
            "Cooking",
            "Travel",
            "Gaming",
            "Arts and crafts",
            "Outdoors or nature",
          ].map((label) => ({
            id: label.toLowerCase().replace(/[^a-z]+/g, "-"),
            label,
            // The real card repeated the label here; the renderer must not
            // print the row twice because of it.
            value: label,
            description: "",
            status: "ready",
          })),
        },
      ],
      actions: [
        {
          id: "share-hobbies",
          label: "Share hobbies",
          kind: "respond",
          response: "Here are the hobbies I enjoy.",
          style: "primary",
        },
      ],
    })
  }
  if (text.includes("gen ui form") || text.includes("ask me")) {
    // Every control the card vocabulary has, in groups, because the failure
    // this fixture exists to catch is a form that renders as six textareas:
    // the structured kinds are only worth having if they are visible in the
    // one environment that runs without a backend.
    return simulatorGenUICard("sim-gen-ui-form", {
      presentation: "choice",
      title: "Tell me about the release",
      summary: "A few details and I will draft the notes.",
      inputs: [
        {
          id: "name",
          label: "Release name",
          kind: "text",
          placeholder: "Q3 launch",
          help: "Shown at the top of the notes",
          required: true,
          value: "",
          options: [],
          group: "Release",
          allowOther: false,
        },
        {
          id: "scope",
          label: "Scope",
          kind: "radio",
          placeholder: "",
          help: "",
          required: true,
          value: "",
          options: [
            { value: "patch", label: "Patch", description: "Fixes only" },
            { value: "minor", label: "Minor", description: "New features" },
            { value: "major", label: "Major", description: "Breaking changes" },
          ],
          group: "Release",
          allowOther: false,
        },
        {
          id: "owner",
          label: "Release owner",
          kind: "combobox",
          placeholder: "Search the team",
          help: "",
          required: false,
          value: "",
          options: [
            "Alex Chen",
            "Bailey Ruiz",
            "Casey Okafor",
            "Devin Park",
            "Emery Nakamura",
            "Frankie Osei",
            "Gray Lindqvist",
            "Harper Diallo",
            "Indra Whitfield",
          ].map((label) => ({
            value: label.toLowerCase().replace(/[^a-z]+/g, "-"),
            label,
            description: "",
          })),
          group: "Release",
          allowOther: true,
        },
        {
          id: "ship_date",
          label: "Target date",
          kind: "date",
          placeholder: "",
          help: "",
          required: false,
          value: "",
          options: [],
          group: "Timing",
          allowOther: false,
        },
        {
          id: "rollout_days",
          label: "Rollout window (days)",
          kind: "number",
          placeholder: "3",
          help: "",
          required: false,
          value: "",
          options: [],
          group: "Timing",
          allowOther: false,
          min: 1,
          max: 30,
        },
        {
          id: "surfaces",
          label: "Surfaces affected",
          kind: "multiselect",
          placeholder: "",
          help: "Pick every one that changes",
          required: false,
          value: "",
          options: [
            { value: "web", label: "Web", description: "" },
            { value: "ios", label: "iOS", description: "" },
            { value: "android", label: "Android", description: "" },
            { value: "api", label: "API", description: "" },
          ],
          group: "Scope of change",
          allowOther: true,
        },
        {
          id: "needs_migration",
          label: "Needs a migration",
          kind: "boolean",
          placeholder: "",
          help: "",
          required: false,
          value: "",
          options: [],
          group: "Scope of change",
          allowOther: false,
        },
        {
          id: "notes",
          label: "Anything else to call out",
          kind: "textarea",
          placeholder: "Optional",
          help: "",
          required: false,
          value: "",
          options: [],
          group: "",
          allowOther: false,
        },
      ],
    })
  }
  if (text.includes("gen ui done") || text.includes("resolved card")) {
    return simulatorGenUICard("sim-gen-ui-done", {
      state: "complete",
      title: "Launch checklist approved",
      summary: "Nothing left to decide here.",
      actions: [],
      inputs: [],
    })
  }
  if (text.includes("gen ui info")) {
    return simulatorGenUICard("sim-gen-ui-info", {
      presentation: "status",
      state: "working",
      title: "Indexing your workspace",
      summary: "No decision needed; this is progress only.",
      actions: [],
      inputs: [],
    })
  }
  if (text.includes("gen ui") || text.includes("card")) {
    return simulatorGenUICard("sim-gen-ui-card")
  }
  return null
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
  onCompaction?: (snapshot: unknown) => void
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
  // Source tags the memory pair origin (e.g. "artifact_edit").
  source?: string
  // When true the backend skips automatic long-term memory retrieval for this
  // message. Explicit memory tools remain available to the model.
  skipMemories?: boolean
  // Connected chat apps whose user-owned memory graphs may supplement the
  // active workspace. "*" means every active app; omitted/empty means none.
  memorySourceProviders?: string[]
  // Connected integrations explicitly selected from the composer's @ picker.
  // The backend resolves these IDs against live, policy-filtered connections
  // before adding per-turn routing context.
  contextMentions?: PromptContextMention[]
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
}): Promise<string> {
  if (import.meta.env.VITE_SIMULATOR) {
    // The simulator's stand-in for the backend recording where a turn started,
    // so a divider drawn at send time is still there after the feed refetches.
    const recordSimulatorTurn: typeof addSimulatorConversation = (...args) => {
      const memory = addSimulatorConversation(...args)
      if (opts.conversationStart) {
        memory.metadata = conversationStartMetadata(opts.conversationStart)
      }
      return memory
    }
    opts.onOpen?.()
    const inputText = opts.input
      .map((part) => (typeof part.content === "string" ? part.content : ""))
      .join("\n")
    // A card response (an a2ui submit) answers fast, like the other
    // fixtures. The default stream below is ~150 setTimeout ticks for
    // scroll QA; in a hidden or automated tab Chrome throttles timers to as
    // little as one per minute, which turns that stream into a submit that
    // appears hung for minutes. Card QA needs the receipt, not the scroll.
    if (opts.a2uiAction) {
      await new Promise((resolve) => setTimeout(resolve, 120))
      const text = `Got it, noted: ${inputText.slice(0, 120)}`
      opts.textCallback?.(text)
      const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
      opts.onPairID?.(memory.id)
      return text
    }

    // This scenario tests the actual send -> empty composer -> followup
    // lifecycle. Keep its reply bounded instead of the long scroll fixture.
    if (simulatorScenario() === "prompt-autocomplete") {
      const text =
        "The plan has three decisions: freeze the scope today, ask Maya to confirm the checklist, and have Sam verify the release build. The remaining question is who owns the final review."
      for (const chunk of text.match(/[\s\S]{1,32}/g) ?? [text]) {
        await new Promise((resolve) => setTimeout(resolve, 35))
        opts.textCallback?.(chunk)
      }
      const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
      opts.onPairID?.(memory.id)
      return text
    }

    // Private "silent Ditto" turns inside connector threads: a short grounded
    // reply streamed in a few chunks, instead of the 14-paragraph scroll-QA
    // stream, so the private rail reads like a real answer about the chat.
    if (opts.sessionId?.startsWith("external:")) {
      const text =
        "Here's my private read on this chat: launch prep is on track. The " +
        "status page shipped, the signup-email DKIM issue is fixed and " +
        "verified, and the launch review moved to 3pm today. Nothing is on " +
        "the blocker list, and none of this is posted to the chat."
      const chunks = text.match(/.{1,28}(?:\s|$)/g) ?? [text]
      for (const chunk of chunks) {
        await new Promise((resolve) => setTimeout(resolve, 45))
        opts.textCallback?.(chunk)
      }
      const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
      opts.onPairID?.(memory.id)
      return text
    }

    // "Save as workflow" QA (?scenario=workflow-from-chat): a long multi-step
    // turn; its workflow suggestion follows a few seconds after it, on the
    // user stream, as the backend's judge job sends it.
    if (isWorkflowFromChatPrompt(opts.sessionId, inputText)) {
      return runWorkflowFromChatTurn(opts, inputText, addSimulatorConversation)
    }

    const genUICard = simulatorGenUIForPrompt(inputText)
    if (genUICard) {
      await new Promise((resolve) => setTimeout(resolve, 400))
      opts.onToolResult?.({
        id: `sim-gen-ui-${Date.now()}`,
        output: JSON.stringify(genUICard),
      })
      const text = "Here is the card."
      opts.textCallback?.(text)
      const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
      opts.onPairID?.(memory.id)
      return text
    }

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

    // Out-of-usage is otherwise unreachable in the simulator: this branch never
    // touches the network, so there is no 402 to intercept and no way to see
    // the dialog the real backend triggers.
    if (inputText.toLowerCase().includes("usage limit dialog")) {
      throw new DittoHTTPError(402, "payment required")
    }

    if (inputText.toLowerCase().includes("usage footer race")) {
      const pairId = `sim-usage-footer-${Date.now()}`
      const text =
        "Hey Nick, good to hear from you again. Want another story tonight?"
      const usage: TokenUsage = {
        pairID: pairId,
        model: "simulator/usage-footer-race",
        agentTurns: 1,
        inputTokens: 17,
        outputTokens: 14,
        costCredits: 23,
        billed: true,
        costAvailable: true,
      }

      // End the first chunk at "goo", emit terminal usage, then complete the
      // word with the late "d..." delta. This deterministically exercises the
      // same ordering race as Android's delayed moderation-safe reveal queue.
      opts.textCallback?.(text.slice(0, 14))
      opts.onUsage?.(usage)
      await new Promise((resolve) => setTimeout(resolve, 90))
      opts.textCallback?.(text.slice(14))

      const memory = recordSimulatorTurn(
        opts.sessionId,
        opts.input,
        text,
        pairId
      )
      memory.output = [
        { type: "text", content: text },
        { type: "token_usage", content: JSON.stringify(usage) },
      ]
      opts.onPairID?.(memory.id)
      return text
    }

    if (inputText.toLowerCase().includes("tool argument streaming")) {
      const pairId = `sim-tool-argument-stream-${Date.now()}`
      const toolCallId = "sim-tool-argument-stream"
      const toolName = "search_web"
      const argumentDeltas = ['{"query":"', "t", "o", "o", "l", '"}']
      let argumentsText = ""

      for (const argumentDelta of argumentDeltas) {
        await new Promise((resolve) => setTimeout(resolve, 180))
        argumentsText += argumentDelta
        opts.onToolCallProgress?.({
          id: toolCallId,
          name: toolName,
          arguments: argumentDelta,
        })
      }
      await new Promise((resolve) => setTimeout(resolve, 180))

      opts.onToolCallCompleted?.(toolCallId, toolName)
      opts.onToolResult?.({
        id: toolCallId,
        output: JSON.stringify({ result: "stream verified" }),
      })
      const text = "Simulator verified tool argument streaming."
      opts.textCallback?.(text)

      const memory = recordSimulatorTurn(
        opts.sessionId,
        opts.input,
        text,
        pairId
      )
      memory.output = [
        {
          type: "tool_call",
          content: "",
          toolCall: {
            id: toolCallId,
            name: toolName,
            args: argumentsText,
          },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: toolCallId,
            output: JSON.stringify({ result: "stream verified" }),
          },
        },
        { type: "text", content: text },
      ]
      opts.onPairID?.(memory.id)
      return text
    }

    // A reply that works through many steps before answering, for QA of the
    // bounded Details box (its height cap and following the newest step).
    if (inputText.toLowerCase().includes("many tool steps")) {
      const pairId = `sim-many-tool-steps-${Date.now()}`
      const output: ContentV2[] = []
      for (let step = 1; step <= 14; step++) {
        const id = `sim-step-${step}`
        const name = step % 2 ? "search_web" : "run_code"
        const args = JSON.stringify({ query: `step ${step}` })
        await new Promise((resolve) => setTimeout(resolve, 220))
        opts.onToolCallProgress?.({ id, name, arguments: args })
        opts.onToolCallCompleted?.(id, name)
        const result = JSON.stringify({ result: `Result for step ${step}` })
        opts.onToolResult?.({ id, output: result })
        output.push(
          { type: "tool_call", content: "", toolCall: { id, name, args } },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: { id, output: result },
          }
        )
      }
      const text = "Here is the answer after fourteen steps of work."
      opts.textCallback?.(text)
      const memory = recordSimulatorTurn(
        opts.sessionId,
        opts.input,
        text,
        pairId
      )
      memory.output = [...output, { type: "text", content: text }]
      opts.onPairID?.(memory.id)
      return text
    }

    const simulatorStreamConfig =
      typeof window === "undefined"
        ? undefined
        : window.__dittoSimulatorStreamConfig
    // Longer, slower chunks so QA can toggle the Files sidebar mid-stream and
    // watch scroll via `window.__dittoReadChatScroll` / `__dittoSampleScroll`.
    const SIMULATOR_STREAM_PARAGRAPHS = simulatorStreamConfig?.paragraphs ?? 14
    const SIMULATOR_STREAM_CHUNK_MS = simulatorStreamConfig?.chunkMs ?? 90
    const text = Array.from(
      { length: SIMULATOR_STREAM_PARAGRAPHS },
      (_, index) =>
        `Simulator streamed response paragraph ${index + 1}: this text is intentionally long so the assistant message grows over several seconds. Use DevTools (__dittoSampleScroll(200)) while opening and closing the right Files sidebar to confirm scroll position is not reset to the top. Reflow from sidebar width changes should preserve relative position when you are not pinned to the bottom.`
    ).join("\n\n")
    // Auto's decision arrives before the first token, as the backend's
    // `model.routing` notice does, so the reply shows the choice being made.
    const routing: ModelRouting = {
      mode: "auto",
      model: "openai/gpt-5.6-luna",
      effort: "low",
      level: "balanced",
      tier: "fast",
      reason: "simple",
      decisionMs: 140,
    }
    opts.onModelRouting?.({
      ...routing,
      candidates: [
        "openai/gpt-5.6-luna",
        "anthropic/claude-sonnet-5",
        "anthropic/claude-opus-5",
      ],
    })
    // Then the memories Ditto recalled, as the backend's `seed.memories`.
    opts.onSeedMemories?.({ memories: simulatorSeedMemories })
    const chunks = text.match(/.{1,32}(?:\s|$)/g) ?? [text]
    for (const chunk of chunks) {
      await new Promise((resolve) =>
        setTimeout(resolve, SIMULATOR_STREAM_CHUNK_MS)
      )
      opts.textCallback?.(chunk)
    }
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
    // The saved pair keeps what it recalled, as the backend's does.
    memory.seedMemories = simulatorSeedMemories
    // As the backend does, the reply's usage (live `chat.usage`, and the saved
    // pair) keeps Auto's choice in its routing, so the finished reply reads the
    // same header back.
    memory.tokenUsage = {
      pairID: memory.id,
      model: routing.model!,
      agentTurns: 1,
      inputTokens: 0,
      outputTokens: 0,
      costCredits: 0,
      billed: false,
      costAvailable: false,
      execution: {
        routing,
        requestedModel: "ditto/auto",
        finalModel: routing.model,
        totalAttempts: 1,
        attempts: [],
      },
    }
    opts.onUsage?.(memory.tokenUsage)
    opts.onPairID?.(memory.id)
    return text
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
    if (opts.clientMessageID) {
      body.clientMessageID = opts.clientMessageID
    }
    if (opts.kgID) {
      body.kgID = opts.kgID
    }
    if (opts.source) {
      body.source = opts.source
    }
    if (opts.skipMemories) {
      body.skipMemories = true
    }
    if (opts.memorySourceProviders?.length) {
      body.memorySourceProviders = opts.memorySourceProviders
    }
    if (opts.contextMentions?.length) {
      body.contextMentions = opts.contextMentions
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
    if (opts.surfaceContext) {
      body.surfaceContext = opts.surfaceContext
    }
    if (opts.conversationStart) {
      body.conversationStart = opts.conversationStart
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tok.ok.token}`,
      "X-Device-ID": requestContext.deviceID,
      "X-App-Version": requestContext.appVersion,
      "X-Platform": platform,
      "X-Email": tok.ok.email ?? "",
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
              opts.onCompaction?.(eventData?.data)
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
