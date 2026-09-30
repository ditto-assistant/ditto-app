import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  compactionEntryKey,
  compactionEntryTimestamp,
  type ThreadCompactionEntry,
} from "@/api/threadCompaction"
import type { Memory } from "@/types/memory"

export type ChatTimelineEntry =
  | {
      key: string
      kind: "memory"
      message: Memory
    }
  | {
      key: string
      kind: "failed"
      message: ChatSocketEvent
    }
  | {
      key: string
      kind: "compaction"
      entry: ThreadCompactionEntry
    }

const FAILED_MESSAGE_TOAST_MAX_AGE_MS = 2 * 60 * 1000

const timestampOrInfinity = (value: Date | string | undefined) => {
  const timestamp =
    value instanceof Date ? value.getTime() : Date.parse(value ?? "")
  return Number.isFinite(timestamp) ? timestamp : Number.POSITIVE_INFINITY
}

const failedMessageTimestamp = (message: ChatSocketEvent) =>
  timestampOrInfinity(message.createdAt)

const failedMessageKey = (message: ChatSocketEvent, index: number) =>
  `failed:${
    message.messageID ||
    message.id ||
    message.clientMessageID ||
    `${message.sequence}:${message.createdAt || message.updatedAt}:${index}`
  }`

/**
 * Merge completed conversation pairs, durable failures and compaction markers
 * into one oldest-first timeline. Failed rows use createdAt deliberately:
 * updatedAt changes when a row is retried or otherwise touched and must never
 * make an old prompt look newly sent. A compaction marker sorts just after the
 * newest pair it folded (its anchor). Only the nearest boundary before the
 * loaded window belongs at the top; older passes remain in summary history
 * and regain their timeline positions when older messages are loaded.
 */
export function buildChatTimeline(
  messages: Memory[],
  failedMessages: ChatSocketEvent[],
  compactions: ThreadCompactionEntry[] = []
): ChatTimelineEntry[] {
  // A failed command turn has two representations: the live `remote-<turnID>`
  // row that streamed (and ended with the error text), and the durable failed
  // queue row with Retry. Show the actionable one only, or the prompt appears
  // twice and the visible error row offers no way to recover.
  const failedLiveRowIDs = new Set(
    failedMessages.flatMap((message) => {
      const turnID = message.messageID || message.id
      return turnID ? [`remote-${turnID}`] : []
    })
  )
  const visibleMessages = failedLiveRowIDs.size
    ? messages.filter((message) => !failedLiveRowIDs.has(message.id))
    : messages
  const entries = [
    ...visibleMessages.map((message, index) => ({
      entry: {
        key: `memory:${message.id}`,
        kind: "memory" as const,
        message,
      },
      timestamp: timestampOrInfinity(message.timestamp),
      kindOrder: 0,
      stableOrder: index,
    })),
    ...failedMessages.map((message, index) => ({
      entry: {
        key: failedMessageKey(message, index),
        kind: "failed" as const,
        message,
      },
      timestamp: failedMessageTimestamp(message),
      kindOrder: 1,
      stableOrder: message.sequence || index,
    })),
    ...compactions.map((entry, index) => ({
      entry: {
        key: compactionEntryKey(entry),
        kind: "compaction" as const,
        entry,
      },
      timestamp: compactionEntryTimestamp(entry),
      kindOrder: 2,
      stableOrder: entry.id || index,
    })),
  ]

  const timeline = entries
    .sort(
      (a, b) =>
        a.timestamp - b.timestamp ||
        a.kindOrder - b.kindOrder ||
        a.stableOrder - b.stableOrder
    )
    .map(({ entry }) => entry)

  // The history endpoint returns all passes, independently of message paging.
  // Keep one leading boundary, not a pile of markers for unloaded messages.
  // Failed prompts are real timeline rows too. With no rows, retain one summary.
  const firstMessage = timeline.findIndex(
    (entry) => entry.kind !== "compaction"
  )
  const boundary = firstMessage < 0 ? timeline.length - 1 : firstMessage - 1
  return timeline.slice(Math.max(0, boundary))
}

/**
 * Thread references ("#12") for the loaded timeline, keyed by message id. Saved
 * pairs carry `turn` from the conversations feed. Rows appended after the
 * newest numbered one (a prompt sent this session keeps its optimistic row
 * until the feed is refetched) continue the count, since nothing can sort
 * between them. Unnumbered rows anywhere else stay unnumbered rather than
 * guessed.
 */
export function timelineTurnNumbers(
  timeline: ChatTimelineEntry[]
): Map<string, number> {
  const turns = new Map<string, number>()
  const memories = timeline.flatMap((entry) =>
    entry.kind === "memory" ? [entry.message] : []
  )
  let newestNumbered = -1
  memories.forEach((message, index) => {
    if (!message.turn || message.turn <= 0) return
    turns.set(message.id, message.turn)
    newestNumbered = index
  })
  if (newestNumbered < 0) return turns
  let next = memories[newestNumbered].turn!
  for (const message of memories.slice(newestNumbered + 1)) {
    turns.set(message.id, ++next)
  }
  return turns
}

/**
 * Historical message replay should restore the inline failure card silently.
 * A toast is only useful for a failure that just happened while the user is
 * present. failedAt is the durable failure-transition time; createdAt may be
 * weeks old when the user explicitly retries an older prompt.
 */
export function shouldToastFailedMessage(
  event: ChatSocketEvent,
  uid: string,
  now = Date.now()
) {
  if (
    event.type !== "message" ||
    event.status !== "failed" ||
    (event.authorUID && event.authorUID !== uid)
  ) {
    return false
  }
  const failedAt = timestampOrInfinity(event.failedAt)
  return (
    Number.isFinite(failedAt) &&
    Math.abs(now - failedAt) <= FAILED_MESSAGE_TOAST_MAX_AGE_MS
  )
}
