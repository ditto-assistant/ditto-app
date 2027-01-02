import {
  type ClickMark,
  DOUBLE_CLICK_MS,
  isSecondClick,
  markClick,
} from "./doubleClick"

const CONTROLS =
  "button, a[href], summary, [role='button'], [role='link'], [role='menuitem'], [role='option'], [role='tab']"

/** Menus and pickers, which open as the mouse goes down, before any click. */
const OPENS_ON_PRESS = "[aria-haspopup], [aria-expanded]"

/** About how far browsers let the mouse move within one double-click. */
const SAME_SPOT_PX = 5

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
 * button where that matters also needs a guard from `doubleClick.ts`. A button drawn
 * again under the same name, such as Next in a pager, still takes every click.
 *
 * Call once for the page. Returns a function that removes it.
 */
export function guardDoubleClicks(): () => void {
  let first:
    | (ClickMark & { control: HTMLElement; name: string; x: number; y: number })
    | null = null
  const isElsewhere = (event: MouseEvent) => {
    if (!first || event.composedPath().includes(first.control)) return false
    const control = controlAt(event)
    return !control || controlName(control) !== first.name
  }
  const strays = (event: MouseEvent) =>
    !!first &&
    event.detail > first.detail &&
    isSecondClick(first, event) &&
    isElsewhere(event)
  const onPointerDown = (event: PointerEvent) => {
    // The browser hasn't counted this press yet, so go by time and place. Only
    // for the mouse: menus open on the click of a tap, which may not count up.
    if (
      first &&
      first.detail > 0 &&
      event.pointerType === "mouse" &&
      event.timeStamp - first.at < DOUBLE_CLICK_MS &&
      Math.hypot(event.clientX - first.x, event.clientY - first.y) <=
        SAME_SPOT_PX &&
      controlAt(event)?.matches(OPENS_ON_PRESS) &&
      isElsewhere(event)
    )
      event.stopImmediatePropagation()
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
      ? {
          ...markClick(event),
          control,
          name: controlName(control),
          x: event.clientX,
          y: event.clientY,
        }
      : null
  }
  document.addEventListener("pointerdown", onPointerDown, { capture: true })
  document.addEventListener("mousedown", onMouseDown, { capture: true })
  document.addEventListener("click", onClick, { capture: true })
  return () => {
    document.removeEventListener("pointerdown", onPointerDown, {
      capture: true,
    })
    document.removeEventListener("mousedown", onMouseDown, { capture: true })
    document.removeEventListener("click", onClick, { capture: true })
  }
}
