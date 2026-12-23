const WRAPPER_KEYS = [
  "output",
  "result",
  "data",
  "toolCallResponse",
  "response",
  "structuredContent",
  "content",
  "text",
] as const

const MAX_PARSE_DEPTH = 4

/**
 * Normalize structured tool output after it has crossed streaming, persistence,
 * and cross-device transport seams. Producers may return an object, JSON text,
 * double-encoded JSON, or a markdown JSON fence.
 */
export function parseStructuredRecord(
  value: unknown,
  depth = 0
): Record<string, unknown> | null {
  if (depth > MAX_PARSE_DEPTH || value == null) return null
  if (typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  if (typeof value !== "string") return null

  const trimmed = value.trim()
  if (!trimmed) return null
  // Plain tool text is common in long Router histories. Only an object, an
  // encoded string or a fenced block can resolve to a record, so skip the
  // JSON.parse (and its thrown exception) for everything else.
  if (trimmed[0] !== "{" && trimmed[0] !== '"' && !trimmed.includes("```"))
    return null
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)

  try {
    return parseStructuredRecord(JSON.parse(fenced?.[1] ?? trimmed), depth + 1)
  } catch {
    return null
  }
}

/**
 * Find the first structured record accepted by the caller, following only the
 * transport wrapper keys Ditto uses. Domain validation remains with the owning
 * adapter.
 */
export function findStructuredOutputRecord(
  value: unknown,
  accepts: (record: Record<string, unknown>) => boolean,
  depth = 0
): Record<string, unknown> | null {
  if (depth > MAX_PARSE_DEPTH) return null

  // MCP CallToolResult content is an array of typed blocks. Follow those
  // blocks without broadening parseStructuredRecord's record-only contract.
  if (Array.isArray(value)) {
    for (const item of value) {
      const nested = findStructuredOutputRecord(item, accepts, depth + 1)
      if (nested) return nested
    }
    return null
  }

  const record = parseStructuredRecord(value)
  if (!record) return null
  if (accepts(record)) return record

  for (const key of WRAPPER_KEYS) {
    if (!(key in record)) continue
    const nested = findStructuredOutputRecord(record[key], accepts, depth + 1)
    if (nested) return nested
  }

  return null
}
