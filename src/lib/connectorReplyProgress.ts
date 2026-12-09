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
  return Number.isFinite(at) ? at : 0
}

/**
 * The bot the user is waiting on, if the thread reads that way: the newest
 * message is the user's, it is recent, and everyone else who has spoken in
 * the thread is a bot. A person on the other side is not "working" on a reply
 * just because they have not answered yet, so a thread with any human in it
 * never shows this line.
 */
export function awaitedBotReply(
  messages: readonly ReplyProgressMessage[],
  botIds: ReadonlySet<string>,
  now: number
): { name: string; until: number } | null {
  if (botIds.size === 0) return null
  let latest: ReplyProgressMessage | undefined
  for (const message of messages) {
    if (!latest || sentAtMs(message) >= sentAtMs(latest)) latest = message
  }
  if (!latest?.isFromSelf) return null
  const until = sentAtMs(latest) + BOT_REPLY_WAIT_MS
  if (until <= now) return null
  let bot: ReplyProgressMessage | undefined
  for (const message of messages) {
    if (message.isFromSelf || !message.senderId) continue
    if (!botIds.has(message.senderId)) return null
    if (!bot || sentAtMs(message) >= sentAtMs(bot)) bot = message
  }
  if (!bot) return null
  return { name: bot.senderName.trim(), until }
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
