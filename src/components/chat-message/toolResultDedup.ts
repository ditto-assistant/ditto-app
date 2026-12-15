export interface DeduplicatedToolResult {
  reusedCallId?: string
  reusedTool?: string
  originalChars?: number
  note?: string
}

const LEDGER_REUSE_PREFIX = "already ran "
const LEDGER_REUSE_FRAGMENT = "reuse that result"
const DEDUP_BACKREF_KEYS = new Set([
  "deduplicated",
  "reusedCallId",
  "reusedTool",
  "originalChars",
  "note",
])

/**
 * Detects same-turn deduplicated read-tool results — both the structured JSON
 * back-reference (`{ deduplicated: true, ... }`) emitted when identical lengthy
 * read payloads repeat and the compact plain-text idempotency reuse note.
 */
export function parseDeduplicatedToolResult(
  raw: unknown
): DeduplicatedToolResult | undefined {
  if (raw == null) return undefined

  let obj: Record<string, unknown> | undefined
  if (typeof raw === "string") {
    const trimmed = raw.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith("{")) {
      try {
        const parsed: unknown = JSON.parse(trimmed)
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          obj = parsed as Record<string, unknown>
        }
      } catch {
        obj = undefined
      }
    }
    if (!obj) {
      const lower = trimmed.toLowerCase()
      if (
        lower.startsWith(LEDGER_REUSE_PREFIX) &&
        lower.includes(LEDGER_REUSE_FRAGMENT)
      ) {
        return { note: trimmed }
      }
      return undefined
    }
  } else if (typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>
  }

  if (!obj) return undefined

  // Unwrap single-key `{"result": ...}` tool envelopes (object or JSON string)
  // so absorbed, standalone, and activity-inspector paths behave identically.
  if (
    "result" in obj &&
    Object.keys(obj).length === 1 &&
    obj.result !== undefined
  ) {
    return parseDeduplicatedToolResult(obj.result)
  }

  if (obj.deduplicated !== true) return undefined

  // Only match pure back-reference envelopes; payloads carrying substantive
  // result fields alongside a domain `deduplicated` flag (e.g. `{ job, deduplicated }`)
  // must stay on the normal result-rendering path.
  const keys = Object.keys(obj)
  if (keys.some((key) => !DEDUP_BACKREF_KEYS.has(key))) {
    return undefined
  }

  const reusedCallId =
    typeof obj.reusedCallId === "string" && obj.reusedCallId.trim()
      ? obj.reusedCallId.trim()
      : undefined
  const reusedTool =
    typeof obj.reusedTool === "string" && obj.reusedTool.trim()
      ? obj.reusedTool.trim()
      : undefined
  const originalChars =
    typeof obj.originalChars === "number" &&
    Number.isFinite(obj.originalChars) &&
    obj.originalChars > 0
      ? Math.floor(obj.originalChars)
      : undefined
  const note =
    typeof obj.note === "string" && obj.note.trim()
      ? obj.note.trim()
      : undefined

  if (!reusedCallId && !reusedTool && !originalChars && !note) {
    return undefined
  }

  return {
    reusedCallId,
    reusedTool,
    originalChars,
    note,
  }
}

export function formatDeduplicatedResultDetail(
  dedup: DeduplicatedToolResult
): string {
  const parts: string[] = []
  if (dedup.reusedTool) {
    parts.push(`Matched earlier ${dedup.reusedTool} output`)
  }
  if (dedup.originalChars) {
    const amount =
      dedup.originalChars >= 1000
        ? `${(dedup.originalChars / 1000).toFixed(1)}k chars`
        : `${dedup.originalChars} chars`
    parts.push(`${amount} saved`)
  }
  if (parts.length > 0) return parts.join(" · ")
  return dedup.note ?? ""
}
