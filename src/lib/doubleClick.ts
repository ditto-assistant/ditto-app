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

/** How far a finger or mouse may drift between the clicks of a double-click. */
const DOUBLE_CLICK_DRIFT_PX = 40

interface Press extends ClickMark {
  readonly x: number
  readonly y: number
}

const shiftingButtons = new WeakSet<EventTarget>()
let lastShift: Press | null = null

/** True for the rest of a double-click whose first click moved things. */
function isAfterShift(event: MouseEvent): boolean {
  return (
    !!lastShift &&
    isSecondClick(lastShift, event) &&
    Math.hypot(event.clientX - lastShift.x, event.clientY - lastShift.y) <=
      DOUBLE_CLICK_DRIFT_PX
  )
}

function watchShifts(event: MouseEvent): void {
  if (isAfterShift(event)) {
    // Keep `lastShift`: pressing on means it, so a later click goes through.
    event.preventDefault()
    event.stopImmediatePropagation()
    return
  }
  lastShift = event.composedPath().some((node) => shiftingButtons.has(node))
    ? { ...markClick(event), x: event.clientX, y: event.clientY }
    : null
}

/** The press of a dropped click must not take focus or select text either. */
function keepFocusAfterShift(event: MouseEvent): void {
  if (isAfterShift(event)) event.preventDefault()
}

/**
 * `ref` for a button whose press puts something else under the pointer, for
 * example by scrolling the page. Drops the rest of a double-click that began
 * on it, so the second click doesn't press whatever is there now.
 */
export function movesWhatIsUnderPointer(button: HTMLElement): void {
  shiftingButtons.add(button)
  // One listener for the page, and adding it again does nothing: the pressed
  // button may be gone by the second click, and the next may be anywhere.
  document.addEventListener("click", watchShifts, { capture: true })
  document.addEventListener("mousedown", keepFocusAfterShift, { capture: true })
}

/**
 * `ref` for a button that takes its item out of a list. The next item moves
 * under the pointer, so without this the second click of a double-click
 * removes that one too, or presses whatever else has moved there.
 */
export const removesListItem = movesWhatIsUnderPointer

const CONTROLS =
  "button, a[href], summary, [role='button'], [role='link'], [role='menuitem'], [role='option'], [role='tab']"

const controlAt = (event: MouseEvent) =>
  event.target instanceof Element
    ? event.target.closest<HTMLElement>(CONTROLS)
    : null

const controlName = (control: HTMLElement) =>
  (control.getAttribute("aria-label") ?? control.textContent ?? "").trim()

/**
 * The second click of a double-click only counts on the button that took the
 * first. Many buttons scroll the page, or make way for what they open, and the
 * second click would press whatever is there by then (DITTO-5409).
 *
 * Only clicks the browser itself counted as one run are dropped, so two quick
 * clicks in different places both work. Touch taps don't always count up: a
 * button where that matters also needs one of the guards above. A button drawn
 * again under the same name, such as Next in a pager, still takes every click.
 *
 * Call once for the page. Returns a function that removes it.
 */
export function guardDoubleClicks(): () => void {
  let first: (ClickMark & { control: HTMLElement; name: string }) | null = null
  const strays = (event: MouseEvent) => {
    if (!first || event.detail <= first.detail || !isSecondClick(first, event))
      return false
    if (event.composedPath().includes(first.control)) return false
    const control = controlAt(event)
    return !control || controlName(control) !== first.name
  }
  const onMouseDown = (event: MouseEvent) => {
    // It must not take focus or select text either.
    if (strays(event)) event.preventDefault()
  }
  const onClick = (event: MouseEvent) => {
    if (strays(event)) {
      // Keep `first`: pressing on means it, so a later click goes through.
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    const control = controlAt(event)
    first = control
      ? { ...markClick(event), control, name: controlName(control) }
      : null
  }
  document.addEventListener("mousedown", onMouseDown, { capture: true })
  document.addEventListener("click", onClick, { capture: true })
  return () => {
    document.removeEventListener("mousedown", onMouseDown, { capture: true })
    document.removeEventListener("click", onClick, { capture: true })
  }
}
