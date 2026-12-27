/**
 * Where each connected-chat reader was last looking.
 *
 * The connector surface is recreated on a thread switch and remounted by
 * navigation and layout changes, and its cold-open behaviour is "jump to the
 * newest message". That is right the first time and wrong every time after:
 * a reader three screens up in a group's history came back to the bottom and
 * had to page up again.
 *
 * Deliberately in memory only. The anchor is a provider message id, which is
 * conversation content — it does not belong in storage that outlives the tab.
 * Restoration is also guarded on the row actually being present in the
 * transcript on screen, so a stale or foreign anchor simply does not apply.
 */

/**
 * The key one reader's place is remembered under.
 *
 * A session id alone is not enough: two accounts on one device can both have
 * the same Telegram group connected, and an account switch must not hand one
 * user the other's reading position. The account-scoped state version rolls
 * with sign-out/sign-in, so a re-login starts clean as well.
 */
export function connectorReaderKey(scope: {
  accountVersion: number
  uid: string
  sessionID: string
}): string {
  if (!scope.uid || !scope.sessionID) return ""
  return `${scope.accountVersion}\u0000${scope.uid}\u0000${scope.sessionID}`
}

export interface ConnectorScrollAnchor {
  /** The first row that was visible, by provider message id. */
  messageId: string
  /** How far that row's top sat above the viewport top, in px. */
  offset: number
}

const anchors = new Map<string, ConnectorScrollAnchor>()

/** Records the reader's position, or forgets it when they return to the bottom. */
export function rememberConnectorScrollAnchor(
  readerKey: string,
  anchor: ConnectorScrollAnchor | null
): void {
  if (!readerKey) return
  if (!anchor) {
    anchors.delete(readerKey)
    return
  }
  anchors.set(readerKey, anchor)
}

export function connectorScrollAnchor(
  readerKey: string
): ConnectorScrollAnchor | undefined {
  return readerKey ? anchors.get(readerKey) : undefined
}

export function forgetConnectorScrollAnchors(): void {
  anchors.clear()
}

/**
 * Reads the topmost row still visible in the scroller, with its offset.
 *
 * A private exchange is only used when no conversation message follows it, and
 * then the last one is. Reopening a chat loads the newest private page alone,
 * so an older private row would be missing and send the reader to the bottom.
 *
 * Returns null when the reader is at the bottom: "the newest message" is not
 * an anchor worth restoring, it is the default, and storing it would defeat
 * the follow-the-stream behaviour on the next open.
 */
export function captureConnectorScrollAnchor(
  scroller: HTMLElement,
  bottomThresholdPx: number
): ConnectorScrollAnchor | null {
  const distanceFromBottom =
    scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
  if (distanceFromBottom <= bottomThresholdPx) return null
  const viewportTop = scroller.getBoundingClientRect().top
  const rows = scroller.querySelectorAll<HTMLElement>("[data-message-id]")
  let privateAnchor: ConnectorScrollAnchor | null = null
  for (const row of rows) {
    const rect = row.getBoundingClientRect()
    if (rect.bottom <= viewportTop + 1) continue
    const messageId = row.getAttribute("data-message-id")
    if (!messageId) continue
    const anchor = { messageId, offset: Math.round(viewportTop - rect.top) }
    if (!row.closest('[data-testid="connector-private-pair"]')) return anchor
    privateAnchor = anchor
  }
  return privateAnchor
}

/** Capture provider and private-row fallback anchors in one geometry pass. */
export function captureConnectorPagingAnchor(
  scroller: HTMLElement,
  bottomThresholdPx: number
): {
  row: ConnectorScrollAnchor | null
  fallback: { node: HTMLElement; top: number } | null
} {
  const viewportTop = scroller.getBoundingClientRect().top
  const atBottom =
    scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <=
    bottomThresholdPx
  let row: ConnectorScrollAnchor | null = null
  let fallback: { node: HTMLElement; top: number } | null = null
  for (const node of scroller.querySelectorAll<HTMLElement>(
    '[data-message-id], [data-testid="connector-private-pair"]'
  )) {
    const rect = node.getBoundingClientRect()
    if (rect.bottom <= viewportTop + 1) continue
    if (!fallback && rect.height > 0) fallback = { node, top: rect.top }
    const messageId = node.getAttribute("data-message-id")
    if (!row && !atBottom && messageId)
      row = { messageId, offset: Math.round(viewportTop - rect.top) }
    if (fallback && (row || atBottom)) break
  }
  return { row, fallback }
}

/** How far off the target the restore may land and still count as done. */
const RESTORE_TOLERANCE_PX = 4

/**
 * Puts the reader back where they were. Returns whether it actually landed.
 *
 * "Actually" is the operative word. An unlaid-out container answers every
 * geometry question with zero, so a naive implementation computes a delta of 0,
 * moves nothing, and reports success — which is exactly how a remount ended up
 * pinned to the bottom with the restore marked done. This refuses to act
 * before the scroller is measurable, and re-measures afterwards rather than
 * assuming the write took effect: a caller retrying over a frame budget needs
 * to be told the truth.
 *
 * A missing row is not an error either: the transcript may not have paged back
 * that far, and the caller falls back to the bottom rather than guessing.
 */
export function restoreConnectorScrollAnchor(
  scroller: HTMLElement,
  anchor: ConnectorScrollAnchor
): boolean {
  // Not laid out yet, or nothing to scroll: every rect below would be zero.
  if (scroller.clientHeight <= 0) return false
  if (scroller.scrollHeight - scroller.clientHeight <= 0) return false
  const row = scroller.querySelector<HTMLElement>(
    `[data-message-id="${CSS.escape(anchor.messageId)}"]`
  )
  if (!row) return false
  const rowRect = row.getBoundingClientRect()
  if (rowRect.height <= 0) return false
  const viewportTop = scroller.getBoundingClientRect().top
  const target = Math.max(
    0,
    Math.min(
      scroller.scrollHeight - scroller.clientHeight,
      scroller.scrollTop + (rowRect.top - viewportTop + anchor.offset)
    )
  )
  scroller.scrollTop = target
  return Math.abs(scroller.scrollTop - target) <= RESTORE_TOLERANCE_PX
}
