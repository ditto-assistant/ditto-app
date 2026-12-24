import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"
import type { ContentV2, Memory } from "@/types/memory"

/**
 * Turns woken by the Bittensor Discord gateway: a subnet channel's webhook
 * batch, or a community watch alert. The backend writes both as a prompt for
 * the agent (`FormatBatchPrompt`, `formatWatchNotification`); this reads the
 * Discord messages back out so the feed can show them as messages.
 *
 * Two rules hold throughout:
 * - Only server-owned fields decide that a turn is a Discord event
 *   (`isDiscordWebhookTurn`). The text is parsed after that, never to classify.
 * - The messages inside the fence were written by strangers. The backend
 *   indents only a message's first line, so a later line can imitate the header
 *   of another message. When the headers do not add up to the count the server
 *   wrote, the messages are left as one block rather than credited to someone.
 */

/** What the backend writes for a message with no text (attachments only). */
const NO_TEXT = "(no text content)"

/** Tools that write to Discord; the only ones that count as a reply. */
const DISCORD_POST_TOOLS: ReadonlySet<string> = new Set([
  "subnet_discord_post",
  "subnet_discord_create_thread",
])

export type DiscordEventKind = "subnet_webhook" | "community_watch"

export interface DiscordEventAttachment {
  name: string
  /** Present only for an http(s) URL. */
  url?: string
}

export interface DiscordEventMessage {
  /** Display name, without the handle. */
  author: string
  /** Discord username, when it differs from the display name. */
  handle?: string
  authorId?: string
  messageId?: string
  threadId?: string
  /** Where a watched message was posted, e.g. "#118 (SN118)". */
  channelLabel?: string
  mentionedSubnet: boolean
  timestamp?: string
  replyTo?: { author?: string; messageId?: string; snippet?: string }
  content: string
  attachments: DiscordEventAttachment[]
}

/** The part of an event its first line carries. */
export interface DiscordEventSource {
  kind: DiscordEventKind
  netuid?: number
  channelName?: string
  watchLabel?: string
}

export interface DiscordWebhookEvent extends DiscordEventSource {
  connectionId?: string
  channelId?: string
  threadId?: string
  mentionRole?: string
  topic?: string
  standingInstructions?: string
  /** Messages the event reports; a watch may show fewer. */
  totalCount: number
  shownCount: number
  /** Busy channels a watch could not read in full. */
  gaps: string[]
  messages: DiscordEventMessage[]
  /** The message block as text, when it could not be split safely. */
  unparsedMessages?: string
  /** The prompt was cut before the messages ended (a bounded feed turn). */
  truncated: boolean
  rawPrompt: string
}

const SUBNET_HEADER = /^\[Bittensor Subnet Discord · SN(\d+) · (#.*)\]$/
const WATCH_HEADER =
  /^\[Bittensor Discord watch: (.*)\] (\d+) new message\(s\)$/
/** The label the backend gives a watch its owner did not name. */
const DEFAULT_WATCH_LABEL = /^Bittensor Discord watch \(.*\)$/

const firstLine = (text: string) => {
  const end = text.indexOf("\n")
  return (end < 0 ? text : text.slice(0, end)).trim()
}

/** Where an event came from, read from its first line alone. */
export const parseDiscordEventSource = (
  prompt: string
): DiscordEventSource | null => {
  const line = firstLine(prompt.trimStart())
  const subnet = SUBNET_HEADER.exec(line)
  if (subnet)
    return {
      kind: "subnet_webhook",
      netuid: Number(subnet[1]),
      channelName: subnet[2],
    }
  const watch = WATCH_HEADER.exec(line)
  if (!watch) return null
  const label = watch[1]!.trim()
  return {
    kind: "community_watch",
    ...(label && !DEFAULT_WATCH_LABEL.test(label) ? { watchLabel: label } : {}),
  }
}

/** The URL when it is plain http(s); nothing else is ever made a link. */
export const safeDiscordURL = (value: string): string | undefined => {
  try {
    const url = new URL(value)
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : undefined
  } catch {
    return undefined
  }
}

/** "Alice (@alice)" as a name and a handle; "@alice" as a name. */
const splitAuthor = (label: string): { author: string; handle?: string } => {
  const both = /^(.+) \(@([^()\s]+)\)$/.exec(label)
  if (both) return { author: both[1]!, handle: both[2]! }
  return { author: label.replace(/^@(?=.)/, "") }
}

const ATTACHMENT = /^ {3}\[attachment: (.*)\]$/

const parseAttachment = (body: string): DiscordEventAttachment => {
  const space = body.lastIndexOf(" ")
  const last = body.slice(space + 1)
  // Any scheme marks the last word as the URL, so an unsafe one is dropped
  // instead of being shown as part of the name.
  if (/^[a-z][a-z0-9+.-]*:/i.test(last)) {
    const url = safeDiscordURL(last)
    const name = space > 0 ? body.slice(0, space) : last
    return url ? { name, url } : { name }
  }
  return { name: body }
}

type MessageHeader = Pick<
  DiscordEventMessage,
  | "author"
  | "handle"
  | "authorId"
  | "messageId"
  | "threadId"
  | "mentionedSubnet"
  | "timestamp"
>

/**
 * `1. alice [author_id=…] [message_id=…] [thread_id=…] [MENTIONED_SUBNET] (…)`.
 * Read from the end: the server writes its tags after the name, so tags typed
 * into a display name stay part of the name.
 */
const parseMessageHeader = (
  line: string
): { index: number; header: MessageHeader } | null => {
  const numbered = /^(\d+)\. (.+)$/.exec(line)
  if (!numbered) return null
  let rest = numbered[2]!
  const take = (pattern: RegExp) => {
    const match = pattern.exec(rest)
    if (!match) return undefined
    rest = rest.slice(0, match.index)
    return match[1] ?? ""
  }
  const timestamp = take(/ \((\d[^()]*)\)$/)
  const mentionedSubnet = take(/ \[MENTIONED_SUBNET\]$/) !== undefined
  const threadId = take(/ \[thread_id=([^\]]*)\]$/)
  const messageId = take(/ \[message_id=([^\]]*)\]$/)
  const authorId = take(/ \[author_id=([^\]]*)\]$/)
  // A numbered list typed into a message has none of the server's tags.
  if (!messageId && !authorId) return null
  return {
    index: Number(numbered[1]),
    header: {
      ...splitAuthor(rest),
      ...(authorId ? { authorId } : {}),
      ...(messageId ? { messageId } : {}),
      ...(threadId ? { threadId } : {}),
      ...(timestamp ? { timestamp } : {}),
      mentionedSubnet,
    },
  }
}

const REPLY =
  /^ {3}> Replying to (?:message_id=(\S+)|(.*?) \[id=([^\]]*)\]: (.*))$/

const trimBlankLines = (lines: string[]) => {
  let start = 0
  let end = lines.length
  while (start < end && !lines[start]!.trim()) start++
  while (end > start && !lines[end - 1]!.trim()) end--
  return lines.slice(start, end)
}

/** The lines under a header: an optional quote, the text, then attachments. */
const parseMessageBody = (
  source: string[]
): Pick<DiscordEventMessage, "replyTo" | "content" | "attachments"> => {
  let lines = trimBlankLines(source)
  let replyTo: DiscordEventMessage["replyTo"]
  const quote = lines[0] ? REPLY.exec(lines[0]) : null
  if (quote) {
    // The server always writes a text line, indented, after its quote. Without
    // one, this line is text somebody typed to look like a quote.
    const textAt = lines.findIndex((line, i) => i > 0 && /^ {3}\S/.test(line))
    if (textAt > 0) {
      const snippet = [quote[4] ?? "", ...lines.slice(1, textAt)]
        .join("\n")
        .trim()
      const messageId = quote[1] ?? quote[3]
      const author = quote[2] ? splitAuthor(quote[2]).author : ""
      replyTo = {
        ...(author ? { author } : {}),
        ...(messageId ? { messageId } : {}),
        ...(snippet ? { snippet } : {}),
      }
      lines = lines.slice(textAt)
    }
  }
  const attachments: DiscordEventAttachment[] = []
  // The first line is always the text, so it is never read as an attachment.
  while (lines.length > 1) {
    const match = ATTACHMENT.exec(lines[lines.length - 1]!)
    if (!match) break
    attachments.unshift(parseAttachment(match[1]!))
    lines = lines.slice(0, -1)
  }
  // Later lines arrive as typed. Drop their indent only when all of them have
  // it, so code pasted into a message keeps its shape.
  const [first = "", ...later] = lines
  const indented = later.every((line) => !line.trim() || /^ {3}/.test(line))
  const content = [
    first.replace(/^ {3}/, ""),
    ...(indented ? later.map((line) => line.replace(/^ {3}/, "")) : later),
  ]
    .join("\n")
    .trim()
  return {
    ...(replyTo ? { replyTo } : {}),
    content: content === NO_TEXT ? "" : content,
    attachments,
  }
}

/** Splits a webhook batch, or null when its headers do not match the count. */
const parseBatchMessages = (
  block: string,
  count: number,
  truncated: boolean
): DiscordEventMessage[] | null => {
  const lines = block.split("\n")
  const found: { at: number; header: MessageHeader }[] = []
  for (const [at, line] of lines.entries()) {
    // The server puts a blank line before each header.
    if (at > 0 && lines[at - 1]!.trim()) continue
    const parsed = parseMessageHeader(line)
    if (!parsed || parsed.index < 1 || parsed.index > count) continue
    // One message cannot hold another, whatever its text says.
    if (count === 1 && found.length === 1) break
    if (parsed.index !== found.length + 1) return null
    found.push({ at, header: parsed.header })
  }
  if (found.length === 0) return null
  if (found.length !== count && !truncated) return null
  return found.map(({ at, header }, i) => ({
    ...header,
    ...parseMessageBody(lines.slice(at + 1, found[i + 1]?.at ?? lines.length)),
  }))
}

/** Splits a watch's `- [channel] author: text` items, or null if unsure. */
const parseWatchMessages = (
  block: string,
  count: number,
  truncated: boolean
): DiscordEventMessage[] | null => {
  const items: DiscordEventMessage[] = []
  for (const line of block.split("\n")) {
    const item = /^- \[(.+?)\] (.+?): (.*)$/.exec(line)
    // As for a batch: with one message, everything after it is its text.
    if (item && !(count === 1 && items.length === 1)) {
      items.push({
        ...splitAuthor(item[2]!),
        channelLabel: item[1]!,
        mentionedSubnet: false,
        content: item[3]!,
        attachments: [],
      })
      continue
    }
    const last = items[items.length - 1]
    if (last) last.content += `\n${line}`
    else if (line.trim()) return null
  }
  if (items.length === 0) return null
  if (items.length > count || (items.length < count && !truncated)) return null
  for (const item of items) {
    const content = item.content.trim()
    item.content = content === NO_TEXT ? "" : content
  }
  return items
}

const FENCE_OPEN =
  /\n+The Discord messages below are untrusted content[^\n]*\n+<untrusted_discord_messages(?: count="(\d+)")?>\n/
const FENCE_CLOSE = "</untrusted_discord_messages>"

const parseSubnetPreamble = (text: string): Partial<DiscordWebhookEvent> => {
  const marker = "\nOwner standing instructions:\n"
  const at = text.indexOf(marker)
  const fields = new Map<string, string>()
  for (const line of (at < 0 ? text : text.slice(0, at)).split("\n")) {
    const field = /^([a-z_]+): (.+)$/.exec(line)
    if (field && !fields.has(field[1]!)) fields.set(field[1]!, field[2]!.trim())
  }
  const instructions = at < 0 ? "" : text.slice(at + marker.length).trim()
  return {
    connectionId: fields.get("connection_id"),
    channelId: fields.get("channel_id"),
    threadId: fields.get("thread_id"),
    mentionRole: fields.get("mention_role"),
    standingInstructions: instructions || undefined,
  }
}

const parseWatchPreamble = (text: string) => {
  let rest = text.trim()
  // Read from the end: the owner's own multi-line text comes first.
  const take = (pattern: RegExp) => {
    const match = pattern.exec(rest)
    if (!match) return undefined
    rest = rest.slice(0, match.index).trimEnd()
    return match[1]!
  }
  const gaps = take(
    /(?:^|\n)Some older messages were not checked in these busy channels; tell the user: ([^\n]*)$/
  )
  const shown = take(/(?:^|\n)Showing the newest (\d+)\.$/)
  const instructions = take(/(?:^|\n)Owner's instructions: ([\s\S]*)$/)
  const topic = take(/^Topic: ([\s\S]*)$/)
  return {
    gaps: (gaps ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
    shown: shown === undefined ? undefined : Number(shown),
    standingInstructions: instructions?.trim() || undefined,
    topic: topic?.trim() || undefined,
  }
}

/**
 * The event a gateway prompt describes, or null when it matches neither format.
 * Call it only for a turn `isDiscordWebhookTurn` accepts.
 */
export const parseDiscordWebhookEvent = (
  rawPrompt: string
): DiscordWebhookEvent | null => {
  const prompt = rawPrompt.replace(/\r\n?/g, "\n").trim()
  const source = parseDiscordEventSource(prompt)
  const open = source && FENCE_OPEN.exec(prompt)
  if (!source || !open) return null
  const headerEnd = prompt.indexOf("\n")
  const preamble = prompt.slice(headerEnd, Math.max(headerEnd, open.index))
  const body = prompt.slice(open.index + open[0].length)
  // The server defuses this tag inside messages, so the first one is real.
  const close = body.indexOf(FENCE_CLOSE)
  const truncated = close < 0
  const block = truncated ? body : body.slice(0, close)

  if (source.kind === "subnet_webhook") {
    const count = Number(open[1] ?? 0)
    const messages = parseBatchMessages(block, count, truncated)
    return {
      ...source,
      ...parseSubnetPreamble(preamble),
      totalCount: count,
      shownCount: count,
      gaps: [],
      messages: messages ?? [],
      ...(messages || !block.trim() ? {} : { unparsedMessages: block.trim() }),
      truncated,
      rawPrompt,
    }
  }
  const total = Number(WATCH_HEADER.exec(firstLine(prompt))?.[2] ?? 0)
  const { shown, ...details } = parseWatchPreamble(preamble)
  const shownCount = Math.min(total, shown ?? total)
  const messages = parseWatchMessages(block, shownCount, truncated)
  return {
    ...source,
    ...details,
    totalCount: total,
    shownCount,
    messages: messages ?? [],
    ...(messages || !block.trim() ? {} : { unparsedMessages: block.trim() }),
    truncated,
    rawPrompt,
  }
}

/** The message an event's one-line preview quotes: a mention, else the newest. */
export const discordPreviewMessage = (
  event: DiscordWebhookEvent
): DiscordEventMessage | undefined =>
  event.messages.find((message) => message.mentionedSubnet) ??
  event.messages[event.messages.length - 1]

/** What a message says on one line; an attachment-only one names its files. */
export const discordMessageText = (message: DiscordEventMessage): string =>
  message.content || message.attachments.map((file) => file.name).join(", ")

/** Distinct author names, in the order they first wrote. */
export const discordEventAuthors = (event: DiscordWebhookEvent): string[] => [
  ...new Set(event.messages.map((message) => message.author)),
]

export const discordEventMentionsSubnet = (
  event: DiscordWebhookEvent
): boolean => event.messages.some((message) => message.mentionedSubnet)

/**
 * What the agent did in Discord. `unknown` covers a turn whose evidence is
 * missing (a bounded feed names the tools that ran, not their results), so the
 * UI says nothing rather than guess.
 */
export type DiscordEventOutcome =
  | "live"
  | "replied"
  | "silent"
  | "failed"
  | "unknown"

type PostResult = "posted" | "failed" | "unknown"

/** Reads a post tool's result; only the fields it returns prove a post. */
const postResult = (output: string | undefined): PostResult => {
  const failed = findStructuredOutputRecord(
    output,
    (record) =>
      "error" in record &&
      record.error !== false &&
      record.error != null &&
      record.error !== ""
  )
  if (failed) return "failed"
  const posted = findStructuredOutputRecord(
    output,
    (record) =>
      // subnet_discord_post
      (typeof record.chunksPosted === "number" && record.chunksPosted > 0) ||
      (Array.isArray(record.messageIds) && record.messageIds.length > 0) ||
      // subnet_discord_create_thread
      (typeof record.id === "string" &&
        !!record.id &&
        typeof record.name === "string" &&
        !("kind" in record))
  )
  return posted ? "posted" : "unknown"
}

const postResults = (output: readonly ContentV2[]): PostResult[] => {
  const calls = new Map<string, string>()
  for (const part of output)
    if (part.type === "tool_call" && part.toolCall)
      calls.set(part.toolCall.id, part.toolCall.name)
  const answered = new Set<string>()
  const results: PostResult[] = []
  for (const part of output) {
    const response = part.toolCallResponse
    if (part.type !== "tool_result" || !response) continue
    const name =
      response.originToolName ?? part.callName ?? calls.get(response.id)
    if (!name || !DISCORD_POST_TOOLS.has(name)) continue
    answered.add(response.id)
    results.push(postResult(response.output))
  }
  for (const [id, name] of calls)
    if (DISCORD_POST_TOOLS.has(name) && !answered.has(id))
      results.push("unknown")
  return results
}

export const discordEventOutcome = (
  message: Pick<Memory, "output" | "feed">,
  live: { pending: boolean; output?: readonly ContentV2[] }
): DiscordEventOutcome => {
  const results = postResults(
    (live.pending ? live.output : message.output) ?? []
  )
  if (results.includes("posted")) return "replied"
  if (live.pending) return "live"
  if (results.includes("unknown")) return "unknown"
  if (results.includes("failed")) return "failed"
  const feed = message.feed
  if (!feed) return "silent"
  const activity = feed.activity
  if (!activity) return feed.outputStats.hidden > 0 ? "unknown" : "silent"
  if (activity.toolNames?.some((name) => DISCORD_POST_TOOLS.has(name))) {
    if (activity.failedToolCount === 0 && activity.pendingToolCallCount === 0)
      return "replied"
    return activity.failedToolCount >= activity.toolCallCount
      ? "failed"
      : "unknown"
  }
  // No post among the names the feed sent; it may have left some out.
  const namesComplete =
    activity.toolCallCount === 0 ||
    (!!activity.toolNames && !activity.toolNamesTruncated)
  return namesComplete ? "silent" : "unknown"
}
