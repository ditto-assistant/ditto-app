import type { ChatSocketEvent } from "@/api/chatSocket"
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

const FAILED_MESSAGE_TOAST_MAX_AGE_MS = 2 * 60 * 1000

const timestampOrInfinity = (value: Date | string | undefined) => {
  const timestamp =
    value instanceof Date ? value.getTime() : Date.parse(value ?? "")
  return Number.isFinite(timestamp) ? timestamp : Number.POSITIVE_INFINITY
}

const failedMessageTimestamp = (message: ChatSocketEvent) =>
  timestampOrInfinity(message.createdAt || message.updatedAt)

const failedMessageKey = (message: ChatSocketEvent, index: number) =>
  `failed:${
    message.messageID ||
    message.id ||
    message.clientMessageID ||
    `${message.sequence}:${message.createdAt || message.updatedAt}:${index}`
  }`

/**
 * Merge completed conversation pairs and durable failures into one oldest-first
 * timeline. Failed rows use createdAt deliberately: updatedAt changes when a
 * row is retried or otherwise touched and must never make an old prompt look
 * newly sent.
 */
export function buildChatTimeline(
  messages: Memory[],
  failedMessages: ChatSocketEvent[]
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
 * present. updatedAt is the durable failure-transition time; createdAt may be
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
  const failedAt = timestampOrInfinity(event.updatedAt)
  return (
    Number.isFinite(failedAt) &&
    Math.abs(now - failedAt) <= FAILED_MESSAGE_TOAST_MAX_AGE_MS
  )
}
