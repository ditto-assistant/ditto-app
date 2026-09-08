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
 * newest pair it folded (its anchor); when that pair is older than the loaded
 * window the marker lands at the top, which is still correct — everything
 * above it is summarized.
 */
export function buildChatTimeline(
  messages: Memory[],
  failedMessages: ChatSocketEvent[],
  compactions: ThreadCompactionEntry[] = []
): ChatTimelineEntry[] {
  const entries = [
    ...messages.map((message, index) => ({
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

  return entries
    .sort(
      (a, b) =>
        a.timestamp - b.timestamp ||
        a.kindOrder - b.kindOrder ||
        a.stableOrder - b.stableOrder
    )
    .map(({ entry }) => entry)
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
