import { createSignal } from "solid-js"

export type V2CardSurfaceView = "chat" | "cards"

const [cardSurfaceView, setCardSurfaceView] =
  createSignal<V2CardSurfaceView>("chat")
const [cardAttentionCount, setCardAttentionCountSignal] = createSignal(0)
const [cardReceipts, setCardReceipts] = createSignal<V2CardReceipt[]>([])

export type V2CardReceipt = {
  id: string
  title: string
  detail: string
  href?: string
}

export const v2CardSurfaceView = cardSurfaceView
export const v2CardAttentionCount = cardAttentionCount
export const v2CardReceiptList = cardReceipts

export function setV2CardAttentionCount(count: number): void {
  const nextCount = Math.max(0, Math.floor(count))
  setCardAttentionCountSignal(nextCount)
  if (nextCount === 0) setCardSurfaceView("chat")
}

export function showV2Cards(): void {
  setCardSurfaceView("cards")
}

export function showV2Chat(): void {
  setCardSurfaceView("chat")
}

export function toggleV2CardSurface(): void {
  if (cardAttentionCount() === 0) return
  setCardSurfaceView((current) => (current === "cards" ? "chat" : "cards"))
}

export function addV2CardReceipt(receipt: V2CardReceipt): void {
  setCardReceipts((current) => [
    receipt,
    ...current.filter((item) => item.id !== receipt.id),
  ])
}

// Receipts live in module scope, which outlives any one conversation and any
// one session — the SPA keeps this module across thread switches, graph
// switches, and even logout followed by a different login. Without an explicit
// scope they would surface one conversation's action titles inside an
// unrelated chat, and in the worst case a previous account's.
let cardSurfaceScope = ""

/**
 * Bind the card surface to a conversation scope, clearing it whenever that
 * scope changes. Pass a key derived from user + graph + thread; the first call
 * for a given key is a no-op, so a re-render never drops live receipts.
 */
export function setV2CardSurfaceScope(scope: string): void {
  if (scope === cardSurfaceScope) return
  cardSurfaceScope = scope
  setCardReceipts([])
  setCardAttentionCountSignal(0)
  setCardSurfaceView("chat")
}
