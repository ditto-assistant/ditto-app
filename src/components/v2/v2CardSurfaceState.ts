import { createSignal, flush } from "solid-js"
import { toast } from "@/lib/toast"
import { onV2NotificationScopeReset } from "./v2Notifications"

export type V2CardSurfaceView = "chat" | "cards"
export type V2CardReturnSurface =
  | "new-chat"
  | "chat"
  | "friends"
  | "files"
  | "settings"
  | "agent-tasks"
  | "memories"
export type V2CardReturnTarget = {
  threadId: string | null
  surface: V2CardReturnSurface
}

const [cardSurfaceView, setCardSurfaceView] =
  createSignal<V2CardSurfaceView>("chat")
const [cardAttentionCount, setCardAttentionCountSignal] = createSignal(0)
const [selectedCardID, setSelectedCardIDSignal] = createSignal("")
const [cardReturnTarget, setCardReturnTargetSignal] =
  createSignal<V2CardReturnTarget | null>(null)

export type V2CardReceipt = {
  id: string
  title: string
  detail: string
  href?: string
}

export const v2CardSurfaceView = cardSurfaceView
export const v2CardAttentionCount = cardAttentionCount
export const v2SelectedCardID = selectedCardID
export const v2CardReturnTarget = cardReturnTarget

let cardSurfaceScope = ""
let cardReceiptScope = ""

const storageKey = (scope: string): string =>
  `ditto:v2-card-surface:${encodeURIComponent(scope)}`

const persistCardSurface = (): void => {
  const scope = cardSurfaceScope
  if (!scope || typeof sessionStorage === "undefined") return
  // Persist committed state without flushing an enclosing navigation halfway.
  queueMicrotask(() => {
    if (scope !== cardSurfaceScope) return
    try {
      sessionStorage.setItem(
        storageKey(scope),
        JSON.stringify({
          view: cardSurfaceView(),
          selectedCardID: selectedCardID(),
          returnTarget: cardReturnTarget(),
        })
      )
    } catch {
      // Private browsing or a full storage quota must not block card chat.
    }
  })
}

const hydrateCardSurface = (scope: string): void => {
  if (!scope || typeof sessionStorage === "undefined") return
  try {
    const raw = sessionStorage.getItem(storageKey(scope))
    if (!raw) return
    const value = JSON.parse(raw) as {
      view?: unknown
      selectedCardID?: unknown
      returnTarget?: {
        threadId?: unknown
        surface?: unknown
      } | null
    }
    if (value.view === "cards") setCardSurfaceView("cards")
    if (typeof value.selectedCardID === "string") {
      setSelectedCardIDSignal(value.selectedCardID)
    }
    const target = value.returnTarget
    if (
      target &&
      (typeof target.threadId === "string" || target.threadId === null) &&
      (target.surface === "new-chat" ||
        target.surface === "chat" ||
        target.surface === "friends" ||
        target.surface === "files" ||
        target.surface === "settings" ||
        target.surface === "agent-tasks" ||
        target.surface === "memories")
    ) {
      setCardReturnTargetSignal({
        threadId: target.threadId,
        surface: target.surface,
      })
    }
  } catch {
    // Ignore malformed or unavailable session storage and use clean defaults.
  }
}

export function setV2CardAttentionCount(count: number): void {
  const nextCount = Math.max(0, Math.floor(count))
  setCardAttentionCountSignal(nextCount)
}

export function showV2Cards(returnTarget?: V2CardReturnTarget): void {
  if (cardSurfaceView() !== "cards" && returnTarget) {
    setCardReturnTargetSignal(returnTarget)
  }
  setCardSurfaceView("cards")
  persistCardSurface()
}

export function showV2AttentionCards(returnTarget?: V2CardReturnTarget): void {
  setSelectedCardIDSignal("")
  showV2Cards(returnTarget)
}

export function showV2Chat(): V2CardReturnTarget | null {
  setCardSurfaceView("chat")
  persistCardSurface()
  return cardReturnTarget()
}

export function toggleV2CardSurface(): void {
  setCardSurfaceView((current) => (current === "cards" ? "chat" : "cards"))
  persistCardSurface()
}

export function selectV2Card(cardID: string): void {
  setSelectedCardIDSignal(cardID)
  persistCardSurface()
}

export function clearV2CardSelection(): void {
  setSelectedCardIDSignal("")
  persistCardSurface()
}

const receiptIDs = new Set<string>()
onV2NotificationScopeReset(() => receiptIDs.clear())

function clearCardReceipts(): void {
  for (const id of receiptIDs) toast.dismiss(id)
  receiptIDs.clear()
}

/**
 * Card results share the app's receipt queue. Nothing is inserted into the
 * conversation, and the drawer starts expiry only once the result is visible.
 */
export function addV2CardReceipt(
  receipt: V2CardReceipt,
  options: { ttlMs?: number } = {}
): void {
  const id = `card-receipt:${encodeURIComponent(cardReceiptScope || cardSurfaceScope)}:${receipt.id}`
  const detail = receipt.detail.trim()
  const href = receipt.href
  const title = !href && detail ? `${receipt.title} · ${detail}` : receipt.title
  receiptIDs.add(id)
  toast.success(title, {
    id,
    description: href ? detail || undefined : undefined,
    retention: "transient",
    duration: options.ttlMs ?? (href ? 8000 : 3000),
    dismissible: false,
    action: href
      ? {
          label: "Open",
          onClick: () => {
            receiptIDs.delete(id)
            window.location.assign(href)
          },
        }
      : undefined,
    onAutoClose: () => receiptIDs.delete(id),
    onDismiss: () => receiptIDs.delete(id),
  })
}

/**
 * Bind persistent card selection to its account + graph owner. Only IDs and
 * the current view are stored in sessionStorage; messages remain backend-owned
 * and rehydrate through the normal session conversation query.
 */
export function setV2CardSurfaceScope(scope: string): void {
  if (scope === cardSurfaceScope) return
  cardSurfaceScope = scope
  cardReceiptScope = ""
  clearCardReceipts()
  setCardAttentionCountSignal(0)
  setSelectedCardIDSignal("")
  setCardReturnTargetSignal(null)
  setCardSurfaceView("chat")
  hydrateCardSurface(scope)
  flush()
}

/** Keep action receipts conversation-scoped while card sessions switch. */
export function setV2CardReceiptScope(scope: string): void {
  if (scope === cardReceiptScope) return
  cardReceiptScope = scope
  clearCardReceipts()
}
