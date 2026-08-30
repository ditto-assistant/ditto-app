import { createSignal } from "solid-js"

export type V2CardSurfaceView = "chat" | "cards"
export type V2CardReturnSurface =
  | "new-chat"
  | "chat"
  | "friends"
  | "files"
  | "settings"
  | "agent-tasks"
  | "memories"
  | "search"
export type V2CardReturnTarget = {
  threadId: string | null
  surface: V2CardReturnSurface
}

const [cardSurfaceView, setCardSurfaceView] =
  createSignal<V2CardSurfaceView>("chat")
const [cardAttentionCount, setCardAttentionCountSignal] = createSignal(0)
const [cardReceipts, setCardReceipts] = createSignal<V2CardReceipt[]>([])
const [selectedCardID, setSelectedCardIDSignal] = createSignal("")
const [cardReturnTarget, setCardReturnTargetSignal] =
  createSignal<V2CardReturnTarget | null>(null)
const [searchCardRequest, setSearchCardRequest] = createSignal(0)

export type V2CardReceipt = {
  id: string
  title: string
  detail: string
  href?: string
}

export const v2CardSurfaceView = cardSurfaceView
export const v2CardAttentionCount = cardAttentionCount
export const v2CardReceiptList = cardReceipts
export const v2SelectedCardID = selectedCardID
export const v2CardReturnTarget = cardReturnTarget
export const v2SearchCardRequest = searchCardRequest

let cardSurfaceScope = ""
let cardReceiptScope = ""
let consumedSearchCardRequest = 0

const storageKey = (scope: string): string =>
  `ditto:v2-card-surface:${encodeURIComponent(scope)}`

const persistCardSurface = (): void => {
  if (!cardSurfaceScope || typeof sessionStorage === "undefined") return
  try {
    sessionStorage.setItem(
      storageKey(cardSurfaceScope),
      JSON.stringify({
        view: cardSurfaceView(),
        selectedCardID: selectedCardID(),
        returnTarget: cardReturnTarget(),
      })
    )
  } catch {
    // Private browsing or a full storage quota must not block card chat.
  }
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
        target.surface === "memories" ||
        target.surface === "search")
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

/**
 * Search is an action that starts a stable Gen UI card, not a standalone
 * browsing surface. The mounted ChatFeed consumes this request and creates the
 * backend session so every normal composer turn stays scoped to one card ID.
 */
export function requestV2SearchCard(returnTarget?: V2CardReturnTarget): void {
  showV2Cards(returnTarget)
  setSearchCardRequest((current) => current + 1)
}

/** Consume each Search press once, even if ChatFeed is remounted. */
export function consumeV2SearchCardRequest(request: number): boolean {
  if (request <= consumedSearchCardRequest) return false
  consumedSearchCardRequest = request
  return true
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

const RECEIPT_TTL_MS = 8000
const receiptTimers = new Map<string, ReturnType<typeof setTimeout>>()

export function removeV2CardReceipt(id: string): void {
  const timer = receiptTimers.get(id)
  if (timer) clearTimeout(timer)
  receiptTimers.delete(id)
  setCardReceipts((current) => current.filter((item) => item.id !== id))
}

/**
 * Receipts are transient confirmations, not pinned chrome: one used to sit
 * above the composer forever ("Sent to Ditto" that never went away). Each now
 * expires on its own; re-adding the same id restarts its clock.
 */
export function addV2CardReceipt(
  receipt: V2CardReceipt,
  options: { ttlMs?: number } = {}
): void {
  setCardReceipts((current) => [
    receipt,
    ...current.filter((item) => item.id !== receipt.id),
  ])
  const existing = receiptTimers.get(receipt.id)
  if (existing) clearTimeout(existing)
  const ttl = options.ttlMs ?? RECEIPT_TTL_MS
  receiptTimers.set(
    receipt.id,
    setTimeout(() => removeV2CardReceipt(receipt.id), ttl)
  )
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
  setCardReceipts([])
  setCardAttentionCountSignal(0)
  setSelectedCardIDSignal("")
  setCardReturnTargetSignal(null)
  setCardSurfaceView("chat")
  hydrateCardSurface(scope)
}

/** Keep action receipts conversation-scoped while card sessions switch. */
export function setV2CardReceiptScope(scope: string): void {
  if (scope === cardReceiptScope) return
  cardReceiptScope = scope
  setCardReceipts([])
}
