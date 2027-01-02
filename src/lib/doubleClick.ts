/** How soon after a click another one still counts as the same double-click. */
export const DOUBLE_CLICK_MS = 500

export interface ClickMark {
  readonly at: number
  readonly detail: number
}

/** Remember a click, to tell later whether the next one belongs to it. */
export const markClick = (event: MouseEvent): ClickMark => ({
  // When the button was pressed, not when this code runs: a slow handler must
  // not make the two clicks look further apart than they were.
  at: event.timeStamp,
  detail: event.detail,
})

/**
 * True when `event` is the second click of a double-click that began with
 * `first`. For buttons whose first click puts another action under the pointer.
 *
 * The browser's own count follows the person's double-click speed, but touch
 * taps don't always count up, so closeness in time is enough too. Keyboard and
 * screen reader presses (`detail` 0) are never double-clicks.
 */
export function isSecondClick(
  first: ClickMark | null | undefined,
  event: MouseEvent
): boolean {
  if (!first || first.detail === 0 || event.detail === 0) return false
  return (
    event.timeStamp - first.at < DOUBLE_CLICK_MS ||
    (event.detail > 1 && event.detail === first.detail + 1)
  )
}

/**
 * For a place on the page where one button takes over from another (Send, then
 * Stop, then Live mode). Drops the second click of a double-click when it would
 * press a different action than the first one did.
 */
export function guardSharedButtonPlace(
  place: HTMLElement,
  action: () => string
): void {
  let last: (ClickMark & { action: string }) | null = null
  place.addEventListener(
    "click",
    (event) => {
      if (!(event.target instanceof Element) || !event.target.closest("button"))
        return
      const current = action()
      if (last && last.action !== current && isSecondClick(last, event)) {
        // Keep `last`: pressing on means it, so a later click goes through.
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      last = { ...markClick(event), action: current }
    },
    { capture: true }
  )
}
