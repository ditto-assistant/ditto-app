import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"
import type { ContentV2, Memory } from "@/types/memory"
import type { DiscordEvent, DiscordEventMessage } from "@/types/messageContext"

/** Tools that write to Discord; the only ones that count as a reply. */
const DISCORD_POST_TOOLS: ReadonlySet<string> = new Set([
  "subnet_discord_post",
  "subnet_discord_create_thread",
])

/**
 * The Discord gateway event a turn was woken by. Server-owned fields only: the
 * prompt's text and the turn's metadata never make one.
 */
export const discordEventOf = (
  turn: Pick<Memory, "messageOrigin" | "messageContext">
): DiscordEvent | undefined =>
  turn.messageOrigin === "mcp" ? turn.messageContext?.discordEvent : undefined

/** The URL when it is plain http(s); nothing else is ever made a link. */
export const safeDiscordURL = (value: string | undefined) => {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : undefined
  } catch {
    return undefined
  }
}

/** The message a one-line preview quotes: a mention, else the newest. */
export const discordPreviewMessage = (
  event: DiscordEvent
): DiscordEventMessage | undefined =>
  event.messages.find((message) => message.mentionedSubnet) ??
  event.messages[event.messages.length - 1]

/** What a message says on one line; an attachment-only one names its files. */
export const discordMessageText = (message: DiscordEventMessage): string =>
  message.content ||
  (message.attachments ?? []).map((file) => file.name).join(", ")

export const discordEventMentionsAgent = (event: DiscordEvent): boolean =>
  event.messages.some((message) => message.mentionedSubnet)

/**
 * What the agent did in Discord. `partial` is a post that worked followed by
 * one that did not. `unknown` covers a turn whose evidence is missing (a
 * bounded feed names the tools that ran, not their results), so the UI says
 * nothing rather than guess.
 */
export type DiscordEventOutcome =
  | "live"
  | "replied"
  | "partial"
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
  const lastPost = results.lastIndexOf("posted")
  // A failure before a post was retried; one after it left something unsent.
  if (lastPost >= 0) {
    if (results.includes("failed", lastPost)) return "partial"
    // A post with no recorded result may not have been sent.
    return results.includes("unknown", lastPost) ? "unknown" : "replied"
  }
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
