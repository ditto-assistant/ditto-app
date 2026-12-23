/**
 * Inference-endpoint provenance carried on memory pairs recorded by the
 * gateway. The backend writes a compact JSON document into the pair's
 * `sourceContext` (see backend pkg/services/inference/memory.go); everything
 * the chat view needs to render a turn as what it actually was — a real chat
 * turn, a harness title prompt, an auto-mode classifier, a structured-output
 * call — and to open the exact system prompt that was sent.
 */
export type InferenceKind =
  | "chat"
  | "tool_round"
  | "aside"
  | "compaction"
  | "title"
  | "auto_review"
  | "structured_output"
  | "probe"

export interface InferenceContext {
  kind: InferenceKind
  requestedModel: string
  model: string
  provider: string
  api: "openai" | "anthropic" | string
  traceId: string
  sessionId: string
  /**
   * Inline attachments (images, PDFs) the harness sent on this turn that the
   * endpoint did not save — all of them when "Save attachments" is off for the
   * endpoint, otherwise the ones whose upload failed. 0 when none were omitted.
   */
  omittedAttachments: number
  /**
   * Earlier tool results the gateway replaced by digests on this request
   * (context compaction), 0 when none.
   */
  compactedToolResults: number
}

const KINDS = new Set<InferenceKind>([
  "chat",
  "tool_round",
  "aside",
  "compaction",
  "title",
  "auto_review",
  "structured_output",
  "probe",
])

/** Parses the gateway's sourceContext document; null for any other source. */
export function parseInferenceContext(
  sourceContext?: string | null,
  input: unknown[] = []
): InferenceContext | null {
  if (!sourceContext || !sourceContext.trimStart().startsWith("{")) return null
  try {
    const raw = JSON.parse(sourceContext) as Record<string, unknown>
    if (raw.v !== 1 || typeof raw.kind !== "string") return null
    const kind = (
      KINDS.has(raw.kind as InferenceKind) ? raw.kind : "chat"
    ) as InferenceKind
    const str = (k: string) => (typeof raw[k] === "string" ? raw[k] : "")
    return {
      kind:
        str("api") === "anthropic" &&
        (kind === "chat" || kind === "tool_round") &&
        /^\[SUGGESTION MODE:|^describe your most recent action in 3-5 words using present tense/i.test(
          input
            .map((part) => record(part).content || "")
            .join("\n")
            .trim()
        )
          ? "aside"
          : kind,
      requestedModel: str("requestedModel"),
      model: str("model"),
      provider: str("provider"),
      api: str("api"),
      traceId: str("traceId"),
      sessionId: str("sessionId"),
      omittedAttachments:
        typeof raw.omittedAttachments === "number" && raw.omittedAttachments > 0
          ? Math.floor(raw.omittedAttachments)
          : 0,
      compactedToolResults:
        typeof raw.compactedToolResults === "number" &&
        raw.compactedToolResults > 0
          ? Math.floor(raw.compactedToolResults)
          : 0,
    }
  } catch {
    return null
  }
}

/** Kinds whose assistant output is a machine-readable payload, not prose. */
export function isStructuredKind(kind: InferenceKind): boolean {
  return kind === "structured_output" || kind === "title"
}

/** Pretty-prints a JSON payload; returns null when the text is not JSON. */
export function prettyJSON(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2)
  } catch {
    return null
  }
}

/** Human label for a kind (translated by the caller via msg()). */
export function kindLabel(kind: InferenceKind): string {
  switch (kind) {
    case "title":
      return "Structured output · title"
    case "structured_output":
      return "Structured output"
    case "auto_review":
      return "Auto-mode review"
    case "aside":
      return "Harness aside"
    case "compaction":
      return "Context compaction"
    case "tool_round":
      return "Tool round"
    case "probe":
      return "Probe"
    default:
      return "Chat turn"
  }
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const partIdentity = (value: unknown): string => {
  const part = record(value)
  const call = record(part.toolCall)
  const result = record(part.toolCallResponse)
  if (call.id) return `call:${call.id}`
  if (result.id) return `result:${result.id}`
  if (part.type === "text") return `text:${part.content}`
  return JSON.stringify(value)
}

/** Presentation only: retain old records and their inspectors, but prefer the
 * latest cumulative activity when stable tool IDs prove it supersedes a row.
 * Results can arrive between existing calls; attachment upload URLs can change.
 */
export function projectInferenceTurns(
  messages: {
    id: string
    sourceContext?: string | null
    input?: unknown[]
    output?: unknown[]
  }[]
): Map<string, { hidePrompt: boolean; skipOutput: number }> {
  const result = new Map<string, { hidePrompt: boolean; skipOutput: number }>()
  const sessions = new Map<
    string,
    { id: string; prompt: string; text: string; output: unknown[] }
  >()
  for (const message of messages) {
    const context = parseInferenceContext(message.sourceContext, message.input)
    if (!context?.sessionId || !["chat", "tool_round"].includes(context.kind))
      continue
    const input = message.input || []
    const prompt = JSON.stringify(input)
    const text = input
      .map((part) => {
        const value = record(part)
        return value.type === "text"
          ? value.content
          : typeof part === "string"
            ? part
            : ""
      })
      .join("\n")
      .trim()
    const output = message.output || []
    const previous = sessions.get(context.sessionId)
    const priorCalls = new Set(
      previous?.output.map(partIdentity).filter((id) => id.startsWith("call:"))
    )
    const sharedCalls = output.some((part) =>
      priorCalls.has(partIdentity(part))
    )
    const continuation =
      context.kind === "tool_round" &&
      previous &&
      (previous.prompt === prompt ||
        (text !== "" && previous.text === text && sharedCalls))
    const skipOutput = 0
    if (continuation) {
      if (
        previous.output.length <= output.length &&
        previous.output.every(
          (part, i) => JSON.stringify(part) === JSON.stringify(output[i])
        )
      ) {
        const prior = result.get(previous.id)
        if (prior) prior.skipOutput = previous.output.length
      } else if (sharedCalls) {
        // Ordered containment tolerates newly arrived results without hiding
        // unique earlier text or unrelated calls. Keep updated result bodies.
        const keys = output.map(partIdentity)
        let cursor = 0
        const supersedes = previous.output.every((part) => {
          const index = keys.indexOf(partIdentity(part), cursor)
          if (index < 0) return false
          cursor = index + 1
          return true
        })
        if (supersedes) {
          const prior = result.get(previous.id)
          if (prior) prior.skipOutput = previous.output.length
        }
      }
    }
    result.set(message.id, { hidePrompt: !!continuation, skipOutput })
    sessions.set(context.sessionId, { id: message.id, prompt, text, output })
  }
  return result
}

/**
 * projectInferenceTurns for a timeline that mixes bounded-feed turns
 * (DITTO-2802) with full ones. A feed turn's tool parts are not on the
 * client, so comparing its parts would be wrong; the server already ran the
 * same comparison and sent `inference.hidePrompt` / `supersedesOutputOf`. The
 * superseded pair may arrive on a later page, so this runs over the whole
 * timeline whenever it changes.
 */
export type FeedInferencePresentation = {
  hidePrompt: boolean
  skipOutput: number
  /** Another turn's output contains this one's: show none of it. */
  superseded?: boolean
}

export function projectFeedInferenceTurns(
  messages: {
    id: string
    sourceContext?: string | null
    input?: unknown[]
    output?: unknown[]
    feed?: {
      inference?: { hidePrompt?: boolean; supersedesOutputOf?: string }
    }
  }[]
): Map<string, FeedInferencePresentation> {
  const result: Map<string, FeedInferencePresentation> = projectInferenceTurns(
    messages.filter((message) => !message.feed)
  )
  const byId = new Map(messages.map((message) => [message.id, message]))
  for (const message of messages) {
    if (!message.feed) continue
    const inference = message.feed.inference
    const own = result.get(message.id)
    result.set(message.id, {
      ...own,
      hidePrompt: !!inference?.hidePrompt,
      skipOutput: own?.skipOutput ?? 0,
    })
    const superseded = inference?.supersedesOutputOf
    const older = superseded ? byId.get(superseded) : undefined
    if (!older) continue
    const prior = result.get(older.id) ?? { hidePrompt: false, skipOutput: 0 }
    // `superseded` holds even when the feed sent none of its output.
    result.set(older.id, {
      ...prior,
      skipOutput: older.output?.length ?? 0,
      superseded: true,
    })
  }
  return result
}
