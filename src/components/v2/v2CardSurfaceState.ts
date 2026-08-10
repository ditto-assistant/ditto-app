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
