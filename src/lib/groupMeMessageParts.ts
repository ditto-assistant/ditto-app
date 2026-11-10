import type { ConnectorMention } from "@/api/connectors"

export const GROUPME_MESSAGE_CHARACTERS = 4000
export const GROUPME_SEND_CHARACTERS = 40000

/** Match the provider sequence boundaries without changing the outgoing text. */
export function groupMeMessageParts(
  text: string,
  mentions: readonly ConnectorMention[] = []
): string[] | null {
  let characters = 0
  for (const _character of text) {
    if (++characters > GROUPME_SEND_CHARACTERS) return null
  }
  if (characters <= GROUPME_MESSAGE_CHARACTERS) return [text]
  if (typeof Intl.Segmenter !== "function") return null

  const spans: Array<{ start: number; end: number }> = []
  const occurrences = new Map<string, number>()
  for (const mention of mentions) {
    if (!mention.label) continue
    const start = text.indexOf(
      mention.label,
      occurrences.get(mention.label) ?? 0
    )
    if (start < 0) continue
    const end = start + mention.label.length
    spans.push({ start, end })
    occurrences.set(mention.label, end)
  }

  // Offsets use UTF-16, as do GroupMe mention loci. Character limits count
  // Unicode code points; grapheme boundaries keep emoji and accents intact.
  const boundaries = [{ offset: 0, characters: 0 }]
  let count = 0
  for (const { segment, index } of new Intl.Segmenter(undefined, {
    granularity: "grapheme",
  }).segment(text)) {
    count += Array.from(segment).length
    boundaries.push({ offset: index + segment.length, characters: count })
  }
  const byOffset = new Map(
    boundaries.map((boundary, index) => [boundary.offset, index])
  )
  const parts: string[] = []
  let start = 0
  while (start < boundaries.length - 1) {
    let end = start
    while (
      end + 1 < boundaries.length &&
      boundaries[end + 1].characters - boundaries[start].characters <=
        GROUPME_MESSAGE_CHARACTERS
    )
      end++
    for (;;) {
      const crossing = spans.find(
        (span) =>
          span.start < boundaries[end].offset &&
          span.end > boundaries[end].offset
      )
      if (!crossing) break
      const beforeMention = byOffset.get(crossing.start)
      if (beforeMention === undefined || beforeMention <= start) return null
      end = beforeMention
    }
    if (end === start) return null
    const part = text.slice(boundaries[start].offset, boundaries[end].offset)
    if (!part.trim()) return null
    parts.push(part)
    start = end
  }
  return parts
}
