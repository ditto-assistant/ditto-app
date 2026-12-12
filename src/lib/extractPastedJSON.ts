/**
 * Pull a complete JSON object or array out of a fenced reply or surrounding
 * prose. Brackets in headings and code fences inside exported chat strings
 * are not document boundaries. Leave validation to the Passport adapter.
 */
export function extractPastedJSON(
  raw: string,
  requireComplete = false
): string {
  const body = raw.trim()
  const start = body.search(/\{(?=\s*["}])|\[(?=\s*[{\]])/)
  if (start >= 0) {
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
        if (char !== (body[start] === "[" ? "]" : "}")) break
        // A Claude Code transcript can be several JSONL records.
        let next = i + 1
        while (next < body.length && /\s/.test(body[next])) next++
        if (char === "}" && body[next] === "{") {
          i = next - 1
          continue
        }
        return body.slice(start, i + 1)
      }
    }
  }
  // Settings submits malformed input to its normal parser for feedback.
  // Chat instead keeps recognized partial exports out of the composer.
  return requireComplete ? "" : body
}
