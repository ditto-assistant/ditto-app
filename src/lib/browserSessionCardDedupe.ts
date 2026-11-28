/**
 * One live session, one card (FB-112).
 *
 * Every browser/computer tool result that carries a live session draws a
 * "Remote computer ready" card. When the agent opens the same session again
 * (a second takeover, or a stream refresh after the user said they could not
 * see the desktop) that produced a second card for the same session, often in
 * a later reply. The backend keys a desktop session by its computer, so the id
 * repeats; only the newest card for an id is shown and earlier ones hide.
 *
 * "Newest" is document order inside one chat feed: the feed's inner wrapper is
 * oldest-first even though the scroller is `column-reverse`. Cards outside a
 * feed (artifacts, traces) are never hidden, and cards in different feeds are
 * never compared.
 *
 * This only toggles `hidden` on mounted card roots, so no reactive state is
 * written while a render is settling.
 */

export const BROWSER_SESSION_FEED_SELECTOR = ".messages-scroll-view"

interface CardEntry {
  el: HTMLElement
  sessionId: () => string
}

const entries = new Set<CardEntry>()
let microtaskQueued = false
let frameQueued = false

const isFollowing = (a: HTMLElement, b: HTMLElement) =>
  (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

const setSuperseded = (el: HTMLElement, superseded: boolean) => {
  el.hidden = superseded
  if (superseded) el.setAttribute("data-superseded", "true")
  else el.removeAttribute("data-superseded")
}

/** Shows the newest card per (feed, session id) and hides the rest. */
export function reconcileBrowserSessionCards(): void {
  const newest = new Map<Element, Map<string, CardEntry>>()
  const scoped: Array<{ entry: CardEntry; feed: Element; id: string }> = []
  for (const entry of entries) {
    const id = entry.sessionId()
    const feed = entry.el.isConnected
      ? entry.el.closest(BROWSER_SESSION_FEED_SELECTOR)
      : null
    if (!id || !feed) {
      setSuperseded(entry.el, false)
      continue
    }
    scoped.push({ entry, feed, id })
    let byID = newest.get(feed)
    if (!byID) {
      byID = new Map()
      newest.set(feed, byID)
    }
    const current = byID.get(id)
    if (!current || isFollowing(current.el, entry.el)) byID.set(id, entry)
  }
  for (const { entry, feed, id } of scoped) {
    setSuperseded(entry.el, newest.get(feed)?.get(id) !== entry)
  }
}

function schedule() {
  if (!microtaskQueued) {
    microtaskQueued = true
    queueMicrotask(() => {
      microtaskQueued = false
      reconcileBrowserSessionCards()
    })
  }
  // A card can mount before its row is attached to the feed; check again
  // once the frame has been laid out.
  if (!frameQueued && typeof requestAnimationFrame === "function") {
    frameQueued = true
    requestAnimationFrame(() => {
      frameQueued = false
      reconcileBrowserSessionCards()
    })
  }
}

/**
 * Registers a mounted card root. Returns the cleanup that unregisters it and
 * lets an earlier card for the same session show again.
 */
export function registerBrowserSessionCard(
  el: HTMLElement,
  sessionId: () => string
): () => void {
  const entry: CardEntry = { el, sessionId }
  entries.add(entry)
  schedule()
  return () => {
    entries.delete(entry)
    setSuperseded(el, false)
    schedule()
  }
}
