import type { Accessor, JSX } from "solid-js"

/**
 * The card contract, extracted from the retired swipe deck. Cards render in
 * ONE place now — the Gen UI modal over the chat feed — but the contract is
 * unchanged so the ChatFeed collector and every adapter keep working.
 */
export type V2AttentionCardControls = {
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

export type V2AttentionCard = {
  id: string
  kind: string
  conversationThreadID?: string
  metadata: Accessor<{
    eyebrow: string
    title: string
    status: string
    complete: boolean
  }>
  render: (controls: V2AttentionCardControls) => JSX.Element
}
