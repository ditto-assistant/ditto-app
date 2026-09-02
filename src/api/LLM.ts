import { z } from "zod"
import type { User } from "firebase/auth"
import {
  A2UI_PROTOCOL_VERSION,
  type A2UIClientAction,
  DITTO_GEN_UI_CATALOG_ID,
} from "@/components/chat-message/genUIProtocol"
import { getToken } from "@/api/auth"
import type { ConversationSurfaceContext } from "@/api/sessions"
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
  execution?: ExecutionProvenance
  estimatedInputBreakdown?: {
    systemPromptTokens: number
    toolSchemaTokens: number
    historyTokens: number
  }
}

export interface ExecutionProvenance {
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
        },
        {
          id: "scope",
          label: "Scope",
          kind: "select",
          placeholder: "",
          help: "",
          required: true,
          value: "",
          options: [
            { value: "patch", label: "Patch", description: "Fixes only" },
            { value: "minor", label: "Minor", description: "New features" },
          ],
        },
        {
          id: "notes",
          label: "Anything to call out",
          kind: "textarea",
          placeholder: "Optional",
          help: "",
          required: false,
          value: "",
          options: [],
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

/**
 * The Search panel's answer. Search forces gen_ui server-side, so the
 * simulator mirrors that: a turn carrying the Search surface context always
 * comes back as a card, never prose.
 */
/**
 * Wraps a simulator card in the A2UI envelope the backend actually sends.
 *
 * Without this the simulator's cards took the legacy top-level path, so the
 * materializer — the code every real card goes through — was never exercised
 * outside unit tests. That is how cards reached production having silently
 * dropped their input fields.
 */
const simulatorA2UIEnvelope = (
  card: Record<string, unknown>
): Record<string, unknown> => {
  const uiId = card.uiId as string
  const sections = (card.sections as unknown[]) ?? []
  const actions = (card.actions as unknown[]) ?? []
  const children = [
    "header",
    "summary",
    ...sections.map((_, index) => `section-${index}`),
    ...actions.map((_, index) => `action-${index}`),
  ]
  const components: Record<string, unknown>[] = [
    {
      id: "root",
      component: "DittoCard",
      children,
      placement: { path: "/placement" },
      presentation: { path: "/presentation" },
      state: { path: "/state" },
    },
    {
      id: "header",
      component: "DittoHeader",
      eyebrow: { path: "/eyebrow" },
      title: { path: "/title" },
      state: { path: "/state" },
    },
    { id: "summary", component: "DittoSummary", text: { path: "/summary" } },
    ...sections.map((_, index) => ({
      id: `section-${index}`,
      component: "DittoSection",
      value: { path: `/sections/${index}` },
    })),
    ...actions.map((_, index) => ({
      id: `action-${index}`,
      component: "DittoAction",
      actionId: { path: `/actions/${index}/id` },
      label: { path: `/actions/${index}/label` },
      style: { path: `/actions/${index}/style` },
      action: {
        event: {
          name: "respond",
          context: {
            actionId: { path: `/actions/${index}/id` },
            response: { path: `/actions/${index}/response` },
          },
        },
      },
    })),
  ]

  const dataModel: Record<string, unknown> = {
    placement: card.placement,
    presentation: card.presentation,
    state: card.state,
    eyebrow: card.eyebrow,
    title: card.title,
    summary: card.summary,
    sections,
    actions,
  }
  // Mirrors the backend: the key exists only when the card asks for fields.
  const inputs = (card.inputs as unknown[]) ?? []
  if (inputs.length > 0) dataModel.inputs = inputs

  return {
    ...card,
    a2ui: {
      mimeType: "application/a2ui+json",
      protocolVersion: A2UI_PROTOCOL_VERSION,
      catalogId: DITTO_GEN_UI_CATALOG_ID,
      messages: [
        {
          version: A2UI_PROTOCOL_VERSION,
          createSurface: {
            surfaceId: uiId,
            catalogId: DITTO_GEN_UI_CATALOG_ID,
          },
        },
        {
          version: A2UI_PROTOCOL_VERSION,
          updateComponents: { surfaceId: uiId, components },
        },
        {
          version: A2UI_PROTOCOL_VERSION,
          updateDataModel: { surfaceId: uiId, value: dataModel },
        },
      ],
    },
  }
}

/**
 * A vague search deserves a form, not a guess.
 *
 * "food near me" cannot be answered without a place, so the card asks for one
 * with real fields instead of restating the question in prose the person has
 * no way to answer.
 */
const VAGUE_SEARCH_PATTERNS = [
  "near me",
  "nearby",
  "around here",
  "what should i",
  "recommend",
]

const simulatorSearchClarifyCard = (
  query: string
): Record<string, unknown> => ({
  kind: "gen_ui",
  version: "1",
  uiId: `sim-search-clarify-${query.slice(0, 24)}`,
  placement: "inline",
  presentation: "choice",
  state: "attention",
  eyebrow: "NEEDS A DETAIL",
  title: `A couple of details for \u201C${query}\u201D`,
  summary: "Tell me where and what you are after and I will narrow it down.",
  sections: [
    {
      type: "options",
      title: "Cuisine",
      body: "Pick any that appeal.",
      items: [
        {
          id: "any",
          label: "Anything",
          value: "any",
          description: "No preference.",
          status: "ready",
        },
        {
          id: "italian",
          label: "Italian",
          value: "italian",
          description: "Pasta, pizza, trattorias.",
          status: "ready",
        },
        {
          id: "sushi",
          label: "Sushi",
          value: "sushi",
          description: "Nigiri, rolls, omakase.",
          status: "ready",
        },
      ],
    },
  ],
  actions: [
    {
      id: "submit",
      label: "Find places",
      kind: "respond",
      response: `Find ${query} with these details.`,
      style: "primary",
    },
  ],
  inputs: [
    {
      id: "location",
      label: "City or neighborhood",
      kind: "text",
      placeholder: "Florence, AL",
      help: "Street, neighborhood or city \u2014 whatever you know.",
      required: true,
      value: "",
      options: [],
    },
    {
      id: "party",
      label: "How many people",
      kind: "number",
      placeholder: "2",
      help: "",
      required: false,
      value: "",
      options: [],
    },
    {
      id: "notes",
      label: "Anything else",
      kind: "textarea",
      placeholder: "Outdoor seating, quiet, walkable\u2026",
      help: "",
      required: false,
      value: "",
      options: [],
    },
  ],
})

const simulatorSearchCard = (query: string): Record<string, unknown> => ({
  kind: "gen_ui",
  version: "1",
  uiId: `sim-search-${query.slice(0, 24)}`,
  placement: "inline",
  presentation: "status",
  state: "complete",
  eyebrow: "DITTO",
  title: `About “${query}”`,
  summary: "",
  sections: [
    {
      type: "text",
      title: "Answer",
      body: `“${query}” came up in four places over the last two weeks. The short version: the direction was agreed in #launch-room on Tuesday, the working doc lives in plans/launch-partner-checklist.md, and the Beta Testers group still has two open questions waiting on an answer. The most recent activity was yesterday afternoon.`,
      items: [],
    },
    {
      type: "facts",
      title: "Where this came from",
      body: "",
      items: [
        {
          id: "src-1",
          label: "#launch-room · Slack",
          // A URL value renders as an Open link — the simulator carries one so
          // that path is exercisable without a backend.
          value: "https://example.com/launch-room",
          description: "Decision thread — direction agreed, owners assigned.",
          status: "complete",
        },
        {
          id: "src-2",
          label: "Beta Testers · Telegram",
          value: "Apr 28",
          description: "Two open questions still unanswered.",
          status: "complete",
        },
        {
          id: "src-3",
          label: "plans/launch-partner-checklist.md",
          value: "Apr 27",
          description:
            "Working doc — latest revision covers the rollout order.",
          status: "complete",
        },
        {
          id: "src-4",
          label: "Memory · timeline decision",
          value: "Apr 25",
          description: "Saved from a chat with Ditto.",
          status: "complete",
        },
      ],
    },
  ],
  actions: [
    {
      id: "open",
      label: "Open the thread",
      kind: "respond",
      response: "Open the launch planning thread.",
      style: "primary",
    },
  ],
  inputs: [],
})

/** Vague queries get a form to fill in; anything else gets the answer card. */
const simulatorSearchCardFor = (query: string): Record<string, unknown> => {
  const lower = query.toLowerCase()
  return VAGUE_SEARCH_PATTERNS.some((pattern) => lower.includes(pattern))
    ? simulatorSearchClarifyCard(query)
    : simulatorSearchCard(query)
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
  // Source tags the memory pair origin (e.g. "artifact_edit").
  source?: string
  // When true the backend skips automatic long-term memory retrieval for this
  // message. Explicit memory tools remain available to the model.
  skipMemories?: boolean
  // Connected chat apps whose user-owned memory graphs may supplement the
  // active workspace. "*" means every active app; omitted/empty means none.
  memorySourceProviders?: string[]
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
}): Promise<string> {
  if (import.meta.env.VITE_SIMULATOR) {
    opts.onOpen?.()
    const inputText = opts.input
      .map((part) => (typeof part.content === "string" ? part.content : ""))
      .join("\n")
    // Search always answers as a card, mirroring the forced tool choice the
    // backend applies for this surface.
    if (opts.surfaceContext?.kind === "search_card") {
      // QA harnesses cannot see a network request here — this path never makes
      // one — so the input is logged for them to assert on. Simulator only.
      console.debug("[sim] search input", JSON.stringify(opts.input))
      // Walk the same tool calls a real search makes, so the live step list on
      // the Search panel is exercisable without a backend. Without this the
      // simulator answered instantly and the streaming UI could not be seen at
      // all, which is how it shipped as one unchanging spinner.
      // The real backend seeds memories for the turn and streams what it used,
      // before any tool runs. Mirror that so the panel's first row is
      // exercisable here too.
      opts.onSeedMemories?.({
        memories: [
          { pairID: "sim-seed-1", preview: "Launch planning thread" },
          { pairID: "sim-seed-2", preview: "Timeline decision" },
        ],
      })
      // Mirror the two-phase answers the backend's search policy produces:
      // the forced first gen_ui call lands as a brief status card, the model
      // keeps gathering, and the real answer replaces it. The panel must stay
      // "working" (steps + Stop visible) across that whole stretch.
      opts.onToolResult?.({
        id: "sim-search-status-card",
        output: JSON.stringify(
          simulatorA2UIEnvelope({
            kind: "gen_ui",
            version: "1",
            uiId: "sim-search-status",
            placement: "inline",
            presentation: "status",
            state: "working",
            eyebrow: "SEARCHING",
            title: `Working on \u201C${inputText.trim().slice(0, 40)}\u201D`,
            summary: "Gathering current options before answering.",
            // The card schema requires at least one section; real status
            // cards carry a progress section like this one.
            sections: [
              {
                type: "progress",
                title: "Search status",
                body: "",
                items: [
                  {
                    id: "gather",
                    label: "Finding current options",
                    value: "",
                    description: "Checking local results and direct links.",
                    status: "working",
                  },
                ],
              },
            ],
            actions: [],
            inputs: [],
          })
        ),
      })
      const simulatedSteps: Array<{ id: string; name: string }> = [
        { id: "sim-step-memories", name: "search_memories" },
        { id: "sim-step-subjects", name: "search_subjects" },
        { id: "sim-step-files", name: "list_artifacts" },
      ]
      for (const step of simulatedSteps) {
        opts.onToolCalls?.([{ ...step, args: "{}" }])
        await new Promise((resolve) => setTimeout(resolve, 700))
        opts.onToolCallCompleted?.(step.id, step.name)
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
      opts.onToolResult?.({
        id: "sim-search-card",
        output: JSON.stringify(
          simulatorA2UIEnvelope(simulatorSearchCardFor(inputText.trim()))
        ),
      })
      return ""
    }

    // A card response (an a2ui submit) answers fast, like the other
    // fixtures. The default stream below is ~150 setTimeout ticks for
    // scroll QA; in a hidden or automated tab Chrome throttles timers to as
    // little as one per minute, which turns that stream into a submit that
    // appears hung for minutes. Card QA needs the receipt, not the scroll.
    if (opts.a2uiAction) {
      await new Promise((resolve) => setTimeout(resolve, 120))
      const text = `Got it — noted: ${inputText.slice(0, 120)}`
      opts.textCallback?.(text)
      const memory = addSimulatorConversation(opts.sessionId, opts.input, text)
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
        "the blocker list — and none of this is posted to the chat."
      const chunks = text.match(/.{1,28}(?:\s|$)/g) ?? [text]
      for (const chunk of chunks) {
        await new Promise((resolve) => setTimeout(resolve, 45))
        opts.textCallback?.(chunk)
      }
      const memory = addSimulatorConversation(opts.sessionId, opts.input, text)
      opts.onPairID?.(memory.id)
      return text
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
      const memory = addSimulatorConversation(opts.sessionId, opts.input, text)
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
        "Hey Nick — good to hear from you again. Want another story tonight?"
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

      const memory = addSimulatorConversation(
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
                  opts.onToolResult({ id, output })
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

            case "chat.done":
              break

            case "error": {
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
