/** Inspect a single document without scanning any rejected prefix twice. */
function documentBoundary(
  body: string,
  start: number,
  recover = false
): { end: number } | { restart: number } | null {
  let depth = 0
  let quoted = false
  for (let i = start; i < body.length; i++) {
    const char = body[i]
    // A literal newline cannot occur inside a JSON string.
    if (recover && (char === "\n" || char === "\r")) quoted = false
    if (quoted && char === "\\") {
      // Let recovery see a literal line break after a stray backslash.
      if (!recover || (body[i + 1] !== "\n" && body[i + 1] !== "\r")) i++
    } else if (char === '"') {
      quoted = !quoted
    } else if (!quoted) {
      if (char === "{" || char === "[") {
        // A new document after broken prose cannot be a nested value
        // unless preceded by a colon, comma or opening array bracket.
        // Never recover an object inside a truncated export array.
        if (recover && i > start) {
          let previous = i - 1
          while (previous > start && /\s/.test(body[previous])) previous--
          if (!"[,:".includes(body[previous])) return { restart: i }
        }
        depth++
      }
      if (char !== "}" && char !== "]") continue
      if (--depth !== 0) continue
      if (char === (body[start] === "[" ? "]" : "}")) return { end: i + 1 }
      return recover ? { restart: i + 1 } : null
    }
  }
  return null
}

// Source detection and extraction must agree on document boundaries.
// A partial candidate can quarantine an export, but can never be uploaded.
export function* pastedJSONCandidates(body: string, recover: boolean) {
  const opening = /\{(?=\s*["}])|\[(?=\s*[{\]])/g
  while (opening.lastIndex < body.length) {
    const previous = opening.lastIndex
    const match = opening.exec(body)
    if (!match) break
    const start = match.index
    const boundary = documentBoundary(body, start, recover)
    const end =
      boundary === null
        ? body.length
        : "end" in boundary
          ? boundary.end
          : boundary.restart
    yield {
      previous,
      start,
      end,
      complete: boundary !== null && "end" in boundary,
    }
    opening.lastIndex = end
  }
}

/**
 * Settings prefers a fenced export and leaves malformed input to Passport.
 * Chat accepts only a complete document matching the recognized source. Scan
 * disjoint spans so repeated JSON examples cannot trigger a quadratic rescan.
 */
export function extractPastedJSON(
  raw: string,
  requireComplete = false,
  accepts?: (candidate: string, continuation?: boolean) => boolean
): string {
  const body = raw.trim()
  const closeFence = /\s*```/y
  let first = ""
  let memories = ""
  for (const { previous, start, end, complete } of pastedJSONCandidates(
    body,
    !!accepts
  )) {
    if (!complete) continue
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
          const next = documentBoundary(body, record.lastIndex)
          if (!next || !("end" in next)) return ""
          const continuation = body.slice(record.lastIndex, next.end)
          if (!accepts(continuation, true)) break
          last = next.end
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
