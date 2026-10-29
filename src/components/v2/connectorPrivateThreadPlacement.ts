import type { ConnectorMessage } from "@/api/connectors"
import type { ConnectorPrivateThread } from "@/api/connectorPrivateThreads"

export interface PrivateThreadPlacement {
  before: ConnectorPrivateThread[]
  after: Map<string, ConnectorPrivateThread[]>
}

interface Position {
  time: bigint
  id: string
}

// Date.parse rounds to milliseconds, but Postgres anchors can differ within a
// millisecond. Preserve the fractional remainder so those cards do not move.
function timestampNanos(value: string): bigint | null {
  const millis = Date.parse(value)
  if (!Number.isFinite(millis)) return null
  const fraction = value.match(/\.(\d{1,9})(?:Z|[+-]\d{2}:\d{2})$/i)?.[1]
  const subMillis = fraction ? BigInt(fraction.padEnd(9, "0")) % 1_000_000n : 0n
  return BigInt(millis) * 1_000_000n + subMillis
}

const comparePosition = (left: Position, right: Position): number => {
  if (left.time !== right.time) return left.time < right.time ? -1 : 1
  return left.id === right.id ? 0 : left.id < right.id ? -1 : 1
}

/**
 * Place private cards at their saved provider position, not their last reply.
 * A removed anchor still has a timestamp/id; older pages may not be loaded yet.
 */
export function placeConnectorPrivateThreads(
  messages: ConnectorMessage[],
  threads: ConnectorPrivateThread[],
  hasOlderMessages: boolean
): PrivateThreadPlacement {
  const sortedMessages = messages
    .map((message) => ({
      message,
      position: { time: timestampNanos(message.sentAt), id: message.id },
    }))
    .filter(
      (entry): entry is typeof entry & { position: Position } =>
        entry.position.time !== null
    )
    .sort((a, b) => comparePosition(a.position, b.position))
  const before: ConnectorPrivateThread[] = []
  const after = new Map<string, ConnectorPrivateThread[]>()

  const sortedThreads = threads
    .map((thread) => ({
      thread,
      position: {
        time: timestampNanos(thread.anchorSentAt ?? thread.createdAt),
        id: thread.anchorMessageId ?? "",
      },
    }))
    .filter(
      (entry): entry is typeof entry & { position: Position } =>
        entry.position.time !== null
    )
    .sort(
      (a, b) =>
        comparePosition(a.position, b.position) ||
        a.thread.createdAt.localeCompare(b.thread.createdAt) ||
        a.thread.id.localeCompare(b.thread.id)
    )

  let preceding = -1
  for (const { thread, position } of sortedThreads) {
    while (
      preceding + 1 < sortedMessages.length &&
      comparePosition(sortedMessages[preceding + 1].position, position) <= 0
    ) {
      preceding++
    }
    if (preceding < 0) {
      // Do not misplace an unseen older anchor at the start of a partial page.
      if (!hasOlderMessages) before.push(thread)
      continue
    }
    const messageID = sortedMessages[preceding].message.id
    const cards = after.get(messageID) ?? []
    cards.push(thread)
    after.set(messageID, cards)
  }
  return { before, after }
}
