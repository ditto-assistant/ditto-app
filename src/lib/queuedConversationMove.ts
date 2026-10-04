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
export interface QueuedConversationMove {
  /** The chat the conversation is in (see `conversationMoveScope`). */
  scope: string
  /**
   * That chat's thread, or null for Main. The move is made from this chat, not
   * from whichever one is open when it is carried out.
   */
  threadId: string | null
  /**
   * The pair the conversation starts with, or null for the conversation that
   * was just sent from Home, whose pair id the composer does not have yet.
   */
  pairId: string | null
  /**
   * When that conversation began, in ms. A request is usually made against a
   * placeholder row whose id is replaced by the saved one before the move can
   * happen; this is what finds the same conversation again afterwards.
   */
  at: number
}

const [queued, setQueued] = createSignal<QueuedConversationMove | null>(null)

/** The move waiting to happen, if any. */
export const queuedConversationMove = queued

/**
 * One key per chat, per workspace, per signed-in user; Main is the chat with
 * no thread id. The user is part of it because the request outlives the feed
 * that made it: after an account switch the same workspace and thread name a
 * different person's chat.
 */
export const conversationMoveScope = (
  uid: string | undefined,
  kgID: string | undefined,
  threadId: string | null | undefined
): string => `${uid ?? ""}:${kgID ?? ""}:${threadId || "main"}`

export function queueConversationMove(
  scope: string,
  threadId: string | null,
  pairId: string | null = null,
  at: number = Date.now()
): void {
  setQueued({ scope, threadId, pairId, at })
}

export function cancelQueuedConversationMove(): void {
  setQueued(null)
}

/**
 * Withdraw the held request only if it is this one. The composer takes back
 * the move asked for from its own message when that message fails; a request
 * made since for another conversation in the same chat is not its to cancel.
 */
export function cancelQueuedConversationMoveIf(
  matches: (queued: QueuedConversationMove) => boolean
): void {
  const current = queued()
  if (current && matches(current)) setQueued(null)
}

/** Whether a move is held for the chat `scope` names. */
export const conversationMoveHeldIn = (scope: string): boolean =>
  queued()?.scope === scope

/**
 * How far from the request's time a conversation may have begun and still be
 * taken for the one asked for, when the request cannot name its pair.
 *
 * The row it was asked against is a placeholder stamped when the message was
 * sent. When the reply finishes the placeholder is replaced by the saved pair,
 * and the swap stamps the row with the time the reply finished
 * (`finalizeOptimisticMessageNow`), so the gap is as long as the reply took;
 * a refetch then brings the server's own time, off by the device's clock skew.
 * Ten minutes covers a long reply with tools and any ordinary skew. Beyond
 * that the request is dropped and the reader is told, rather than moving a
 * conversation from much earlier that nobody asked about.
 */
export const QUEUED_MOVE_WINDOW_MS = 10 * 60_000

// A feed restored from the persisted cache holds timestamps as strings.
const timeOf = (memory: Memory): number => {
  const time = new Date(memory.timestamp).getTime()
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY
}

/**
 * The pair a queued move refers to among a chat's loaded messages: the one it
 * names when that pair is loaded, and otherwise the pair that began a
 * conversation nearest the time the request was for.
 *
 * The fallback covers a request made without an id, and one made against a
 * placeholder id that has since been replaced by the saved one. It goes by
 * time, not "the newest": another conversation may have started in the chat
 * since, and that one was not asked for. It is bounded by
 * `QUEUED_MOVE_WINDOW_MS`, and a saved pair that is named but not loaded has
 * no fallback at all: that conversation may have been moved, deleted or
 * scrolled out of the feed, and the nearest other one is not it.
 */
export function queuedMoveTarget(
  messages: readonly Memory[],
  pairId: string | null,
  at: number
): Memory | undefined {
  if (pairId) {
    const named = messages.find((message) => message.id === pairId)
    if (named) return named
    if (!isClientPlaceholderPairId(pairId)) return undefined
  }
  let nearest: Memory | undefined
  let distance = QUEUED_MOVE_WINDOW_MS
  for (const message of messages) {
    if (conversationStartOf(message) === undefined) continue
    const gap = Math.abs(timeOf(message) - at)
    // A placeholder and its saved pair can share a time while both are
    // briefly loaded. The saved pair wins the tie whatever their order, since
    // only a saved pair can be moved.
    const savedBeatsPlaceholder =
      gap === distance &&
      nearest !== undefined &&
      isClientPlaceholderPairId(nearest.id) &&
      !isClientPlaceholderPairId(message.id)
    if (
      gap < distance ||
      (nearest === undefined && gap <= distance) ||
      savedBeatsPlaceholder
    ) {
      nearest = message
      distance = gap
    }
  }
  return nearest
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
