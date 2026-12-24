import { type Accessor, createEffect, createMemo, untrack } from "solid-js"
import { toast } from "@/lib/toast"
import { useMoveConversation } from "@/hooks/useMoveConversation"
import { msg, useT } from "@/i18n"
import { getMemoryText, isClientPlaceholderPairId } from "@/lib/memory-utils"
import {
  cancelQueuedConversationMove,
  conversationMoveScope,
  queueConversationMove,
  queuedConversationMove,
  queuedMoveReady,
  queuedMoveTarget,
} from "@/lib/queuedConversationMove"
import type { Memory } from "@/types/memory"

/**
 * The feed's half of "Move to new chat": moving a conversation that was
 * placed in the wrong chat into one of its own, from the divider above it or
 * from the composer's "Added to …" notice, and carrying out a request that had
 * to wait. Its first message names the new chat.
 *
 * A request waits while a reply is being written in the chat, while the
 * conversation's first pair is not saved yet, and while another move is in
 * flight. It is made from the chat it was asked in and belongs to that chat.
 */
export function useHeldConversationMove(feed: {
  /** The open chat's loaded messages. */
  messages: Accessor<readonly Memory[]>
  /** Whether a reply is being written in the open chat. */
  streaming: Accessor<boolean>
  uid: Accessor<string | undefined>
  kgID: Accessor<string | undefined>
  /** The open chat's thread, or null/undefined for Main. */
  threadId: Accessor<string | null | undefined>
  refetch: () => void
}) {
  const t = useT()
  const moveConversation = useMoveConversation()
  const moveScope = () =>
    conversationMoveScope(feed.uid(), feed.kgID(), feed.threadId())
  const moveInFlight = () =>
    !!moveConversation.movingPairId() || moveConversation.movingBack()
  // The conversation a held request refers to in this chat, if any.
  const queuedMove = createMemo(() => {
    const queued = queuedConversationMove()
    if (!queued || queued.scope !== moveScope()) return undefined
    return queuedMoveTarget(feed.messages(), queued.pairId, queued.at)
  })
  const moveConversationFrom = (pairId: string): void => {
    // Already on its way out.
    if (moveConversation.movingPairId() === pairId) return
    const first = feed.messages().find((message) => message.id === pairId)
    const began = first ? new Date(first.timestamp).getTime() : Number.NaN
    if (queuedMoveReady(first, feed.streaming()) && !moveInFlight()) {
      void moveConversation.move(pairId, getMemoryText(first).prompt)
      return
    }
    // The reply is still being written, or another move is still in flight,
    // so the conversation cannot move yet. Hold the request and carry it out
    // when it can. A second press on the same conversation takes it back; a
    // press on another conversation in this chat replaces it.
    // The held request may name the conversation by its placeholder id while
    // the feed now shows its saved one, so either id counts as the same press.
    const held = queuedConversationMove()
    if (
      held?.scope === moveScope() &&
      (held.pairId === pairId || queuedMove()?.id === pairId)
    ) {
      cancelQueuedConversationMove()
      return
    }
    queueConversationMove(
      moveScope(),
      feed.threadId() ?? null,
      pairId,
      Number.isFinite(began) ? began : Date.now()
    )
  }
  createEffect(
    () => ({
      target: queuedMove(),
      streaming: feed.streaming(),
      inFlight: moveInFlight(),
    }),
    ({ target, streaming, inFlight }) => {
      if (!queuedMoveReady(target, streaming)) return
      // Another move is still in flight and this one would be refused. Wait for
      // it (these reads are tracked) instead of dropping the request. The move
      // in flight leaves the reader in this chat while this request is held.
      if (inFlight) return
      untrack(() => {
        const queued = queuedConversationMove()
        cancelQueuedConversationMove()
        void moveConversation.move(target.id, getMemoryText(target).prompt, {
          afterReply: true,
          sourceThreadId: queued?.threadId ?? null,
        })
      })
    }
  )
  // The reply has finished but the conversation cannot be found among the
  // saved messages: its first row still carries its placeholder id, or it is
  // not loaded. Ask for the saved feed once, and if it still does not turn
  // up, say so rather than leave a promise to move that will not be kept.
  // The wait is measured from when the reply finished for this request, not
  // from the last feed update: a refetch reruns the effect below, and a timer
  // restarted on every rerun would never fire.
  let waiting: {
    request: unknown
    refetched: boolean
    giveUpAt: number
  } | null = null
  createEffect(
    () => ({
      queued: queuedConversationMove(),
      scope: moveScope(),
      target: queuedMove(),
      streaming: feed.streaming(),
    }),
    ({ queued, scope, target, streaming }) => {
      if (!queued || queued.scope !== scope) {
        waiting = null
        return
      }
      if (streaming) return
      if (target && !isClientPlaceholderPairId(target.id)) return
      if (waiting?.request !== queued) {
        waiting = {
          request: queued,
          refetched: false,
          giveUpAt: Date.now() + 12_000,
        }
      }
      const current = waiting
      const refetch = current.refetched
        ? undefined
        : setTimeout(() => {
            current.refetched = true
            feed.refetch()
          }, 1500)
      const giveUp = setTimeout(
        () => {
          waiting = null
          cancelQueuedConversationMove()
          toast.info(
            t(
              msg(
                "Couldn't move that conversation yet. Try again from its divider."
              )
            )
          )
        },
        Math.max(0, current.giveUpAt - Date.now())
      )
      return () => {
        clearTimeout(refetch)
        clearTimeout(giveUp)
      }
    }
  )
  // A held request belongs to the chat it was made in. Leaving that chat drops
  // it, so nothing moves later behind the reader's back. The app can change
  // the chat too (a message sent from Home opens the chat it went to), so the
  // reader is told the move they asked for did not happen.
  createEffect(moveScope, (scope, previous) => {
    const queued = queuedConversationMove()
    if (queued && previous === queued.scope && scope !== queued.scope) {
      cancelQueuedConversationMove()
      toast.info(
        t(
          msg(
            "That conversation wasn't moved because the chat changed. You can still move it from its divider."
          )
        )
      )
    }
  })

  return { moveConversation, queuedMove, moveConversationFrom }
}
