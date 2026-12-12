/** Return the offset after one complete document, ignoring quoted delimiters. */
function documentEnd(body: string, start: number): number {
  let depth = 0
  let quoted = false
  for (let i = start; i < body.length; i++) {
    const char = body[i]
    if (quoted && char === "\\") {
      i++
    } else if (char === '"') {
      quoted = !quoted
    } else if (!quoted) {
      if (char === "{" || char === "[") depth++
      if (char !== "}" && char !== "]") continue
      if (--depth !== 0) continue
      return char === (body[start] === "[" ? "]" : "}") ? i + 1 : -1
    }
  }
  return -1
}

/**
 * Settings prefers a fenced export and leaves malformed input to Passport.
 * Chat accepts only a complete document matching the recognized source. Scan
 * disjoint spans so repeated JSON examples cannot trigger a quadratic rescan.
 */
export function extractPastedJSON(
  raw: string,
  requireComplete = false,
  accepts?: (candidate: string) => boolean
): string {
  const body = raw.trim()
  const opening = /\{(?=\s*["}])|\[(?=\s*[{\]])/g
  const closeFence = /\s*```/y
  let first = ""
  let memories = ""
  while (opening.lastIndex < body.length) {
    const previous = opening.lastIndex
    const match = opening.exec(body)
    if (!match) break
    const start = match.index
    const end = documentEnd(body, start)
    if (end < 0) break
    opening.lastIndex = end
    const candidate = body.slice(start, end)
    if (accepts) {
      if (!accepts(candidate)) continue
      // A Claude Code transcript may have several JSONL records. Only
      // combine records after identifying the first as part of a transcript.
      if (body[start] === "{" && /"sessionId"\s*:/.test(candidate)) {
        const record = /[ \t]*\r?\n\s*(?=\{)/y
        record.lastIndex = end
        let last = end
        while (record.exec(body)) {
          last = documentEnd(body, record.lastIndex)
          if (last < 0) return ""
          record.lastIndex = last
        }
        return body.slice(start, last)
      }
      return candidate
    }
    closeFence.lastIndex = end
    if (
      /```(?:json)?\s*$/i.test(body.slice(previous, start)) &&
      closeFence.test(body)
    )
      return candidate
    if (!memories && /"memories"\s*:\s*\[/.test(candidate)) memories = candidate
    first ||= candidate
  }
  return memories || first || (requireComplete ? "" : body)
}
