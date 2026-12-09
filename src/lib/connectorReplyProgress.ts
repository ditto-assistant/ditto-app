/**
 * Whether someone is working on a reply in a connector thread, from what the
 * thread already knows.
 *
 * The connected-chat view renders its own rows, so the main feed's pending
 * reply row never reaches it (FB-116). Three things can be in flight there,
 * and the view shows one line for whichever is truest:
 *
 * 1. The platform says the other side is typing (Telegram's typing notices,
 *    `connectorTyping.ts`). That is a live signal and always wins.
 * 2. Ditto is answering in this thread (a private "Only you and Ditto" turn
 *    whose row has not been drawn yet, or a stream started on another device).
 * 3. The user just wrote to a bot (OpenClaw, Hermes, a Slack or Discord app)
 *    and the bot has not answered. Most platforms never tell us a bot is
 *    working, so the view says it is waiting rather than inventing a typing
 *    notice, and gives up after a few minutes so a bot that never answers does
 *    not leave the line up forever.
 *
 * The rules are pure so they are testable without a socket or a clock.
 */

/** The fields of a connector message these rules read. */
export interface ReplyProgressMessage {
  senderId: string
  senderName: string
  sentAt: string
  isFromSelf: boolean
}

/** How long after the user's message the "waiting for a bot" line may stay. */
export const BOT_REPLY_WAIT_MS = 3 * 60 * 1000

export type ConnectorReplyProgress =
  | { kind: "typing"; label: string }
  | { kind: "ditto" }
  | { kind: "bot"; name: string; until: number }

export interface ConnectorReplyProgressInput {
  /** The platform's typing sentence for this thread, "" when nobody types. */
  typingLabel: string
  /** A Ditto turn is in flight for this thread. */
  dittoReplying: boolean
  /** A private Ditto turn already draws its own pending row in the thread. */
  dittoRowVisible: boolean
  /** The thread's messages, oldest first. */
  messages: readonly ReplyProgressMessage[]
  /** Sender ids the platform reports as bots. */
  botIds: ReadonlySet<string>
  now: number
}

function sentAtMs(message: ReplyProgressMessage): number {
  const at = Date.parse(message.sentAt)
  // An unparseable timestamp sorts as the oldest, never as NaN: a NaN would
  // lose every comparison and hide the newer message after it.
  return Number.isFinite(at) ? at : 0
}

/** The thread's newest message by timestamp, whatever the array order. */
function latestMessage(
  messages: readonly ReplyProgressMessage[]
): ReplyProgressMessage | undefined {
  let latest: ReplyProgressMessage | undefined
  for (const message of messages) {
    if (!latest || sentAtMs(message) >= sentAtMs(latest)) latest = message
  }
  return latest
}

/**
 * When the user's wait for a reply runs out: their newest message's time plus
 * the wait window, or 0 when there is nothing to wait for. A wait needs the
 * user to have written last AND someone else to have spoken before, because
 * only a thread with another sender can have a bot in it. The surface uses
 * this both to decide when to look up which senders are bots and to arm the
 * timer that ends the wait, so neither outlives the window.
 */
export function replyWaitDeadline(
  messages: readonly ReplyProgressMessage[]
): number {
  const latest = latestMessage(messages)
  if (!latest?.isFromSelf) return 0
  if (!messages.some((message) => !message.isFromSelf && message.senderId)) {
    return 0
  }
  return sentAtMs(latest) + BOT_REPLY_WAIT_MS
}

/**
 * The bot the user is waiting on, if the thread reads that way: the newest
 * message is the user's, it is recent, and everyone else who has spoken in
 * the thread is a bot. A person on the other side is not "working" on a reply
 * just because they have not answered yet, so a thread with any human in it
 * never shows this line. The bot is named only when it is the one bot in the
 * thread; with several, nothing says which one the user addressed.
 */
export function awaitedBotReply(
  messages: readonly ReplyProgressMessage[],
  botIds: ReadonlySet<string>,
  now: number
): { name: string; until: number } | null {
  if (botIds.size === 0) return null
  const until = replyWaitDeadline(messages)
  if (until <= now) return null
  const senders = new Map<string, string>()
  for (const message of messages) {
    if (message.isFromSelf || !message.senderId) continue
    if (!botIds.has(message.senderId)) return null
    senders.set(message.senderId, message.senderName.trim())
  }
  if (senders.size === 0) return null
  const name = senders.size === 1 ? [...senders.values()][0] : ""
  return { name, until }
}

/** The one line to show under the thread, or null for none. */
export function connectorReplyProgress(
  input: ConnectorReplyProgressInput
): ConnectorReplyProgress | null {
  if (input.typingLabel) return { kind: "typing", label: input.typingLabel }
  if (input.dittoReplying && !input.dittoRowVisible) return { kind: "ditto" }
  const bot = awaitedBotReply(input.messages, input.botIds, input.now)
  return bot ? { kind: "bot", ...bot } : null
}
