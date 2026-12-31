import type {
  ConversationFile,
  ConversationSource,
} from "./conversationContextData"

const services = [
  ["T3", "t3.codes", "t3.chat"],
  ["X", "x.com", "twitter.com", "t.co"],
  ["YouTube", "youtube.com", "youtu.be"],
  ["GitHub", "github.com"],
  ["Spotify", "spotify.com"],
] as const

export function sourceGroup(source: ConversationSource) {
  const host = new URL(source.url).hostname.replace(/^www\./, "")
  return (
    services.find(([, ...domains]) =>
      domains.some((domain) => host === domain || host.endsWith("." + domain))
    )?.[0] ?? host
  )
}

export function fileGroup(file: ConversationFile) {
  const name = file.filename || file.title
  if (file.image) return "images"
  if (/\.(png|gif|jpe?g|webp|svg|avif|heic)$/i.test(name)) return "images"
  if (/\.(html?|htm)$/i.test(name)) return "pages"
  if (/\.(md|txt|pdf|docx?|rtf|odt|pptx?)$/i.test(name)) return "documents"
  if (/\.(csv|tsv|xlsx?|ods)$/i.test(name)) return "tables"
  if (/\.(mov|mp4|webm|wav|mp3|m4a)$/i.test(name)) return "media"
  return "other"
}

/**
 * The Media tab already shows the pictures stored under this chat, so Files
 * leaves them out. A picture that belongs to another chat is only listed here.
 */
export const isChatMedia = (file: ConversationFile, threadId: string) =>
  fileGroup(file) === "images" && (file.agentId ?? threadId) === threadId

export function groupCounts(items: string[]) {
  const counts = new Map<string, number>()
  for (const key of items) counts.set(key, (counts.get(key) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
}

// Plain URLs arrive with just the host as their title. Make two threads
// from the same workspace distinguishable without exposing query strings.
export function sourceLabel(source: ConversationSource) {
  const url = new URL(source.url)
  if (source.title !== url.hostname) return source.title
  const parts = url.pathname.split("/").filter(Boolean)
  const last = parts.at(-1)
  if (sourceGroup(source) === "T3" && parts[0] === "threads" && last)
    return "T3 · " + last.slice(-12)
  if (sourceGroup(source) === "X" && parts[1] === "status")
    return "@" + parts[0] + " · " + last
  if (sourceGroup(source) === "YouTube" && url.searchParams.has("v"))
    return "YouTube · " + url.searchParams.get("v")
  return parts.length ? parts.join(" / ") : url.hostname
}
