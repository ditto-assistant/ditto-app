import type { Memory } from "@/types/memory"
import { getMemoryText } from "@/lib/memory-utils"

/** One message in the open chat whose text matches the search. */
export interface ChatSearchHit {
  /** The pair's id: the row's `data-message-id` in the feed. */
  messageId: string
  role: "user" | "assistant"
  timestamp: Date
  /** Text around the first match, for the result row. */
  before: string
  match: string
  after: string
}

/** Below this many characters a query matches too much to be useful. */
export const MIN_CHAT_SEARCH_LENGTH = 2
const CONTEXT_CHARS = 48

const normalize = (text: string): string => text.toLocaleLowerCase()

/**
 * What the reader sees of a message's markdown: link and image text without
 * their targets, and no emphasis, code or heading marks. Searching the raw
 * source would match URLs and show `[text](ditto://…)` in results.
 */
export function readableText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>)\s+/gm, "")
    .replace(/(\*\*|__|`+)/g, "")
}

function snippet(
  text: string,
  index: number,
  length: number
): Pick<ChatSearchHit, "before" | "match" | "after"> {
  const flat = (value: string) => value.replace(/\s+/g, " ")
  const start = Math.max(0, index - CONTEXT_CHARS)
  const end = Math.min(text.length, index + length + CONTEXT_CHARS)
  return {
    before: (start > 0 ? "…" : "") + flat(text.slice(start, index)).trimStart(),
    match: flat(text.slice(index, index + length)),
    after:
      flat(text.slice(index + length, end)).trimEnd() +
      (end < text.length ? "…" : ""),
  }
}

/**
 * Searches the loaded messages of one chat (DITTO-1996) on the client: the
 * conversation feed is decrypted for the reader, so this is the only place
 * an encrypted graph's text can be matched. Newest first, one hit per side
 * of a pair.
 */
export function searchChatMessages(
  messages: readonly Memory[],
  query: string
): ChatSearchHit[] {
  const needle = normalize(query.trim())
  if (needle.length < MIN_CHAT_SEARCH_LENGTH) return []
  const hits: ChatSearchHit[] = []
  const newestFirst = [...messages].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  )
  for (const message of newestFirst) {
    const { prompt, response } = getMemoryText(message)
    for (const [role, source] of [
      ["assistant", response],
      ["user", prompt],
    ] as const) {
      const text = readableText(source)
      const index = normalize(text).indexOf(needle)
      if (index < 0) continue
      hits.push({
        messageId: message.id,
        role,
        timestamp: new Date(message.timestamp),
        ...snippet(text, index, needle.length),
      })
    }
  }
  return hits
}
