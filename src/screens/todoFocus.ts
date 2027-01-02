import { onCleanup } from "solid-js"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"
import { scrollGuardedTo } from "@/lib/scroll-reset-guard"

/**
 * Adding, moving, saving or deleting disables or removes the control that was
 * pressed, which drops focus to the page. This puts it on `target` instead,
 * unless the person has already moved on (DITTO-4311).
 */
export function useFocusHold() {
  let cancel: (() => void) | undefined
  let disposed = false
  onCleanup(() => {
    disposed = true
    cancel?.()
  })
  return (
    target: () => HTMLElement | null | undefined,
    options: { preventScroll?: boolean } = { preventScroll: true }
  ) => {
    cancel?.()
    if (!disposed) cancel = holdFocusWhileDropped(target, options)
  }
}

export const pressedControl = () =>
  document.activeElement instanceof HTMLElement ? document.activeElement : null

const surfaceOf = (el: Element | null | undefined) =>
  el?.closest<HTMLElement>("[data-main-surface]")

/** Whether all of `el` shows in the page's scrolling area. */
export function isInView(el: HTMLElement) {
  const { top, bottom } = el.getBoundingClientRect()
  const area = surfaceOf(el)?.getBoundingClientRect()
  return (
    top >= (area?.top ?? 0) && bottom <= (area?.bottom ?? window.innerHeight)
  )
}

/** Whether any of `el` shows in the page's scrolling area. */
export function isPartlyInView(el: HTMLElement) {
  const { top, bottom } = el.getBoundingClientRect()
  const area = surfaceOf(el)?.getBoundingClientRect()
  return bottom > (area?.top ?? 0) && top < (area?.bottom ?? window.innerHeight)
}

const ROWS = '[data-testid="todo-row"]'
const LINKS = ["todo-key", "todo-parent"] as const

/** Where a board was scrolled to, and the card link that was pressed on it. */
export type BoardSpot = {
  scrollTop: number
  /** `top` is the card's distance from the top of the scrolling area. */
  card?: { rowId: string; top: number; link: (typeof LINKS)[number] }
}

/** `openedId` is the opened card, for browsers that don't focus clicked links. */
export function boardSpot(
  board: HTMLElement | undefined,
  openedId: string | undefined
): BoardSpot {
  const surface = surfaceOf(board)
  const pressed = document.activeElement
  const row =
    (board?.contains(pressed) && pressed?.closest<HTMLElement>(ROWS)) ||
    (openedId ? document.getElementById(openedId) : null)
  return {
    scrollTop: surface?.scrollTop ?? 0,
    card: row
      ? {
          rowId: row.id,
          top:
            row.getBoundingClientRect().top -
            (surface?.getBoundingClientRect().top ?? 0),
          link:
            LINKS.find(
              (link) => link === pressed?.getAttribute("data-testid")
            ) ?? "todo-key",
        }
      : undefined,
  }
}

/**
 * Scrolls back to `spot` and returns what to focus there. The card goes back to
 * where it was on the screen, even if the cards above it have changed.
 */
export function returnToSpot(
  board: HTMLElement,
  spot: BoardSpot
): () => HTMLElement | null | undefined {
  const shownRow = () => {
    const row = spot.card && document.getElementById(spot.card.rowId)
    return row && !row.hidden ? row : undefined
  }
  const surface = surfaceOf(board)
  // Someone already using the board while it loaded stays where they are.
  if (surface && !board.contains(document.activeElement)) {
    const row = shownRow()
    const moved =
      row && spot.card
        ? row.getBoundingClientRect().top -
          surface.getBoundingClientRect().top -
          spot.card.top
        : undefined
    scrollGuardedTo(
      surface,
      moved === undefined ? spot.scrollTop : surface.scrollTop + moved
    )
  }
  return () =>
    shownRow()?.querySelector<HTMLElement>(
      `[data-testid="${spot.card?.link}"]`
    ) ??
    // The card is gone, such as deleted on its own page.
    [...board.querySelectorAll<HTMLElement>(`${ROWS} [role="checkbox"]`)].find(
      (checkbox) => checkbox.checkVisibility?.() !== false && isInView(checkbox)
    )
}
