import { type ClickMark, isSecondClick, markClick } from "./doubleClick"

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
 * button where that matters also needs a guard from `doubleClick.ts`. A button drawn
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
