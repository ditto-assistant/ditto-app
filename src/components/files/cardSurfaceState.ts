import { createSignal, flush } from "solid-js"
import { toast } from "@/lib/toast"
import { onNotificationScopeReset } from "../notifications/notificationList"

export type CardSurfaceView = "chat" | "cards"
export type CardReturnSurface =
  | "new-chat"
  | "chat"
  | "friends"
  | "files"
  | "settings"
  | "agent-tasks"
  | "memories"
export type CardReturnTarget = {
  threadId: string | null
  surface: CardReturnSurface
}

const [cardSurfaceViewSignal, setCardSurfaceView] =
  createSignal<CardSurfaceView>("chat")
const [cardAttentionCountSignal, setCardAttentionCountSignal] = createSignal(0)
const [selectedCardIDSignal, setSelectedCardIDSignal] = createSignal("")
const [cardReturnTargetSignal, setCardReturnTargetSignal] =
  createSignal<CardReturnTarget | null>(null)

export type CardReceipt = {
  id: string
  title: string
  detail: string
  href?: string
}

export const cardSurfaceView = cardSurfaceViewSignal
export const cardAttentionCount = cardAttentionCountSignal
export const selectedCardID = selectedCardIDSignal
export const cardReturnTarget = cardReturnTargetSignal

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
          view: cardSurfaceViewSignal(),
          selectedCardID: selectedCardIDSignal(),
          returnTarget: cardReturnTargetSignal(),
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

export function setCardAttentionCount(count: number): void {
  const nextCount = Math.max(0, Math.floor(count))
  setCardAttentionCountSignal(nextCount)
}

export function showCards(returnTarget?: CardReturnTarget): void {
  if (cardSurfaceViewSignal() !== "cards" && returnTarget) {
    setCardReturnTargetSignal(returnTarget)
  }
  setCardSurfaceView("cards")
  persistCardSurface()
}

export function showAttentionCards(returnTarget?: CardReturnTarget): void {
  setSelectedCardIDSignal("")
  showCards(returnTarget)
}

export function showChat(): CardReturnTarget | null {
  setCardSurfaceView("chat")
  persistCardSurface()
  return cardReturnTargetSignal()
}

export function toggleCardSurface(): void {
  setCardSurfaceView((current) => (current === "cards" ? "chat" : "cards"))
  persistCardSurface()
}

export function selectCard(cardID: string): void {
  setSelectedCardIDSignal(cardID)
  persistCardSurface()
}

export function clearCardSelection(): void {
  setSelectedCardIDSignal("")
  persistCardSurface()
}

const receiptIDs = new Set<string>()
onNotificationScopeReset(() => receiptIDs.clear())

function clearCardReceipts(): void {
  for (const id of receiptIDs) toast.dismiss(id)
  receiptIDs.clear()
}

/**
 * Card results share the app's receipt queue. Nothing is inserted into the
 * conversation, and the drawer starts expiry only once the result is visible.
 */
export function addCardReceipt(
  receipt: CardReceipt,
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
export function setCardSurfaceScope(scope: string): void {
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
export function setCardReceiptScope(scope: string): void {
  if (scope === cardReceiptScope) return
  cardReceiptScope = scope
  clearCardReceipts()
}
