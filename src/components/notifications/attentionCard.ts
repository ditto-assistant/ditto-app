import type { Accessor } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { Notification } from "@/components/notifications/notificationList"

/**
 * The card contract, extracted from the retired swipe deck. Cards render in
 * ONE place now — the Gen UI modal over the chat feed — but the contract is
 * unchanged so the ChatFeed collector and every adapter keep working.
 */
export type AttentionCardControls = {
  dismiss: () => void
  later: () => void
  /** Record a receipt without closing the card. */
  acknowledge: (receipt: {
    title: string
    detail: string
    href?: string
  }) => void
  resolve: (receipt?: { title: string; detail: string; href?: string }) => void
  background: (receipt: {
    title: string
    detail: string
    href?: string
  }) => void
}

export type AttentionCard = {
  id: string
  kind: string
  conversationThreadID?: string
  /** Stable card identity across message-id churn (gen_ui only). */
  uiId?: string
  /** How much room the card needs — drives the modal's size tier. */
  sizeHint?: "inline" | "long" | "huge"
  metadata: Accessor<{
    eyebrow: string
    title: string
    status: string
    complete: boolean
  }>
  render: (controls: AttentionCardControls) => JSX.Element
}

/**
 * The drawer row for an unanswered Gen UI card.
 *
 * The collector rebuilds every unanswered card on each load, and Gen UI rows
 * are not kept in local notification history, so a row built from `Date.now()`
 * looked brand new every time: its toast popped again over the page header
 * and its time read "now" (DITTO-3818). The row carries the card's own arrival
 * time, and only a card that arrived after the feed mounted (`fresh`, the same
 * rule the card modal uses) is announced with a toast. Cards rehydrated from
 * history go to the drawer quietly.
 */
export function genUICardNotification(input: {
  id: string
  title: string
  status: string
  uiId?: string
  /** The chat the card is in, and the message that holds it. */
  chat?: { graphId: string; sessionId: string; pairId: string }
  /** When the card's message arrived (ms), if known. */
  arrivedAt?: number
  fresh: boolean
  now?: number
}): Notification {
  const now = input.now ?? Date.now()
  const arrivedAt =
    input.arrivedAt !== undefined && Number.isFinite(input.arrivedAt)
      ? Math.min(input.arrivedAt, now)
      : now
  return {
    id: input.id,
    kind: "gen_ui",
    title: input.title,
    body: input.status,
    timestamp: arrivedAt,
    cardUI: input.uiId,
    ...(input.chat && {
      thread: {
        graphId: input.chat.graphId,
        sessionId: input.chat.sessionId,
      },
      cardPairId: input.chat.pairId,
    }),
    presentation: input.fresh ? undefined : "inbox",
  }
}
