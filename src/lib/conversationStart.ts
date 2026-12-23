/**
 * Where a turn began, when that was not inside the thread it landed in.
 *
 * A message typed on Home is sent into an existing chat (or Main), so that
 * thread now holds a conversation its reader did not scroll into. The turn
 * carries this mark to the backend, which records it on the saved pair's
 * `metadata`; the feed draws a "new conversation" divider above any pair that
 * has it. The backend persists only values it knows, so this list and
 * `chatv2_conversation_start.go` must agree.
 */
export const CONVERSATION_START_HOME = "home"
export type ConversationStart = typeof CONVERSATION_START_HOME

export const conversationStartMetadata = (
  start: ConversationStart
): Record<string, unknown> => ({ conversationStart: start })

/** The mark a pair carries, or undefined for an ordinary turn. */
export function conversationStartOf(pair: {
  metadata?: Record<string, unknown>
}): ConversationStart | undefined {
  return pair.metadata?.conversationStart === CONVERSATION_START_HOME
    ? CONVERSATION_START_HOME
    : undefined
}
