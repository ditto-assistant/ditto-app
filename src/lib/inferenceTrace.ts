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
  sourceContext?: string | null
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
      kind,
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
