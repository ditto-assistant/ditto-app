import { createSignal } from "solid-js"
import { conversationStartOf } from "@/lib/conversationStart"
import { isClientPlaceholderPairId } from "@/lib/memory-utils"
import type { Memory } from "@/types/memory"

/**
 * A "Move to new chat" the user asked for before it could happen.
 *
 * A message sent from Home is placed into an existing chat or Main, and the
 * moment the user sees where it went is the moment they may want it in a chat
 * of its own. That is also while the reply is still being written, when the
 * conversation's first pair is not saved yet and cannot be moved. So the
 * request is held here and carried out as soon as the reply has finished.
 *
 * A module-level signal, like `usePendingAgentThread`: the request can come
 * from the composer's "Added to …" notice or from the divider in the feed, and
 * the feed is what carries it out; neither is an ancestor of the other. Held
 * in memory only: a reload forgets it, and the divider's action is still there.
 */
interface QueuedConversationMove {
  /** The chat the conversation is in (see `conversationMoveScope`). */
  scope: string
  /**
   * The pair the conversation starts with, or null for the conversation that
   * was just sent from Home, whose pair id the composer does not have yet.
   */
  pairId: string | null
}

const [queued, setQueued] = createSignal<QueuedConversationMove | null>(null)

/** The move waiting to happen, if any. */
export const queuedConversationMove = queued

/** One key per chat per workspace; Main is the chat with no thread id. */
export const conversationMoveScope = (
  kgID: string | undefined,
  threadId: string | null | undefined
): string => `${kgID ?? ""}:${threadId || "main"}`

export function queueConversationMove(
  scope: string,
  pairId: string | null = null
): void {
  setQueued({ scope, pairId })
}

export function cancelQueuedConversationMove(): void {
  setQueued(null)
}

// A feed restored from the persisted cache holds timestamps as strings.
const timeOf = (memory: Memory): number => {
  const time = new Date(memory.timestamp).getTime()
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY
}

/**
 * The pair a queued move refers to among a chat's loaded messages: the one it
 * names when that pair is loaded, and otherwise the newest pair that began a
 * conversation. The fallback covers both a request made without an id and one
 * made against a placeholder id that has since been replaced by the saved one.
 */
export function queuedMoveTarget(
  messages: readonly Memory[],
  pairId: string | null
): Memory | undefined {
  if (pairId) {
    const named = messages.find((message) => message.id === pairId)
    if (named) return named
  }
  let newest: Memory | undefined
  for (const message of messages) {
    if (conversationStartOf(message) === undefined) continue
    if (!newest || timeOf(message) >= timeOf(newest)) newest = message
  }
  return newest
}

/**
 * Whether a queued move can be carried out now: no reply is being written in
 * the chat and the conversation's first pair is a saved one. The backend
 * refuses a move before that, so asking earlier only produces an error.
 */
export function queuedMoveReady(
  target: Memory | undefined,
  streaming: boolean
): target is Memory {
  return !!target && !streaming && !isClientPlaceholderPairId(target.id)
}
