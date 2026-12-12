/**
 * LLMs routinely wrap their reply in a ```json fence or add a sentence of
 * preamble despite being told not to. Pull the JSON object out of whatever the
 * user pasted so an export from any platform still uploads cleanly, instead of
 * failing on a stray code fence or "Here's your export:" line.
 */
export function extractPastedJSON(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  // Prefer the contents of a fenced code block if one is present.
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
  const body = (fenced ? fenced[1] : trimmed).trim()
  // Otherwise fall back to the outermost { ... } span, dropping any prose
  // before or after it.
  const start = body.indexOf("{")
  const end = body.lastIndexOf("}")
  if (start !== -1 && end > start) {
    return body.slice(start, end + 1)
  }
  return body
}
