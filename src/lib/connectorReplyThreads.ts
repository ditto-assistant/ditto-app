/**
 * Slack-style reply threads inside a connected chat.
 *
 * Most platforms show a reply in the conversation with a quote of its parent.
 * Slack keeps it out of the conversation: the parent says how many replies it
 * has, and the replies are read and written in a thread of their own.
 */
import type { ConnectorMessage } from "@/api/connectors"

/** Whether replies on this platform live in a thread beside the conversation. */
export const connectorUsesReplyThreads = (
  provider: string | undefined
): boolean => provider?.trim().toLowerCase() === "slack"

export interface ConnectorReplyThread {
  /** Provider id of the message the thread hangs from. */
  rootId: string
  /** The replies loaded so far, oldest first. */
  replies: ConnectorMessage[]
  /** The root is loaded too, so `replies` holds every stored reply. */
  complete: boolean
}

/** The message a thread hangs from, even when asked about one of its replies. */
export function connectorThreadRootId(
  message: Pick<ConnectorMessage, "messageId" | "replyToMessageId">
): string {
  return message.replyToMessageId || message.messageId
}

/**
 * Splits a loaded transcript (oldest first) into what the conversation shows
 * and its threads.
 *
 * Pages load newest first and a root is always older than its replies, so a
 * thread can be loaded without its root. Its newest reply then stays in the
 * conversation as the way into the thread, until the root loads.
 */
export function splitConnectorReplyThreads(
  messages: readonly ConnectorMessage[]
): {
  conversation: ConnectorMessage[]
  threads: Map<string, ConnectorReplyThread>
} {
  const loaded = new Set<string>()
  const threads = new Map<string, ConnectorReplyThread>()
  for (const message of messages) {
    if (message.messageId) loaded.add(message.messageId)
    const rootId = message.replyToMessageId
    if (!rootId) continue
    const thread = threads.get(rootId)
    if (thread) thread.replies.push(message)
    else threads.set(rootId, { rootId, replies: [message], complete: false })
  }
  for (const thread of threads.values())
    thread.complete = loaded.has(thread.rootId)
  const conversation = messages.filter((message) => {
    const thread = threads.get(message.replyToMessageId)
    return (
      !thread ||
      message.alsoInConversation ||
      (!thread.complete && thread.replies.at(-1) === message)
    )
  })
  return { conversation, threads }
}

/** One thread's loaded messages, oldest first: the root, then its replies. */
export function connectorThreadMessages(
  messages: readonly ConnectorMessage[],
  rootId: string
): ConnectorMessage[] {
  return messages.filter(
    (message) =>
      message.messageId === rootId || message.replyToMessageId === rootId
  )
}

// ---------------------------------------------------------------------------
// Replies the reader has not opened yet
// ---------------------------------------------------------------------------

/** When this device last showed each thread; `since` covers the rest. */
export interface SeenReplyThreads {
  since: number
  threads: Record<string, number>
}

const MAX_SEEN_THREADS = 100
const seenKey = (uid: string, sessionID: string) =>
  `ditto:connector-threads-seen:${JSON.stringify([uid, sessionID])}`

/** Replies from before the first visit are history, not news. */
export function readSeenReplyThreads(
  uid: string,
  sessionID: string,
  now = Date.now()
): SeenReplyThreads {
  try {
    const stored = JSON.parse(
      localStorage.getItem(seenKey(uid, sessionID)) ?? "null"
    ) as Partial<SeenReplyThreads> | null
    if (typeof stored?.since === "number")
      return { since: stored.since, threads: { ...stored.threads } }
  } catch {
    // Unreadable storage only costs the "new replies" hint.
  }
  const fresh = { since: now, threads: {} }
  writeSeenReplyThreads(uid, sessionID, fresh)
  return fresh
}

export function writeSeenReplyThreads(
  uid: string,
  sessionID: string,
  seen: SeenReplyThreads
): void {
  try {
    localStorage.setItem(seenKey(uid, sessionID), JSON.stringify(seen))
  } catch {
    // Same: a full or blocked store only costs the hint.
  }
}

const newestReplyAt = (
  thread: ConnectorReplyThread,
  fromOthers: boolean
): number =>
  thread.replies.reduce(
    (newest, reply) =>
      fromOthers && reply.isFromSelf
        ? newest
        : Math.max(newest, Date.parse(reply.sentAt) || 0),
    0
  )

/** Records that the reader has seen everything loaded in `thread`. */
export function withSeenReplyThread(
  seen: SeenReplyThreads,
  thread: ConnectorReplyThread
): SeenReplyThreads {
  const newest = newestReplyAt(thread, false)
  if (newest <= (seen.threads[thread.rootId] ?? seen.since)) return seen
  const entries = Object.entries({ ...seen.threads, [thread.rootId]: newest })
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_SEEN_THREADS)
  return { ...seen, threads: Object.fromEntries(entries) }
}

/** Threads holding someone else's reply the reader has not opened, newest first. */
export function unseenReplyThreads(
  threads: Iterable<ConnectorReplyThread>,
  seen: SeenReplyThreads
): ConnectorReplyThread[] {
  return [...threads]
    .map((thread) => ({ thread, at: newestReplyAt(thread, true) }))
    .filter(
      ({ thread, at }) => at > (seen.threads[thread.rootId] ?? seen.since)
    )
    .sort((a, b) => b.at - a.at)
    .map(({ thread }) => thread)
}
