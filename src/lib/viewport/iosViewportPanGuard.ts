/**
 * iOS Safari keeps the layout viewport full height when the keyboard opens and
 * lets a drag pan the smaller visual viewport across it. `overflow: hidden` and
 * `overscroll-behavior` do not stop that pan, so a swipe on the composer, the
 * header or a feed already at its edge slid the whole shell up and opened an
 * empty band above the keyboard (iOS 18.2 Safari capture, 2026-11-01).
 *
 * While the keyboard is open, cancel any touchmove that no scrollable element
 * under the finger can consume in that direction. Drags a scroller can use
 * pass through untouched, so scrolling the feed or a long draft still works.
 */

const KEYBOARD_THRESHOLD_PX = 120

type Axis = "up" | "down"

const isScrollable = (el: Element): boolean => {
  if (el.scrollHeight <= el.clientHeight + 1) return false
  if (el instanceof HTMLTextAreaElement) return true
  const overflowY = getComputedStyle(el).overflowY
  return overflowY === "auto" || overflowY === "scroll"
}

/**
 * Whether `el` can move its content for a finger moving `direction`.
 * A finger moving down reveals content above (toward scrollTop's minimum).
 * `column-reverse` scrollers run from 0 at the bottom to negative at the top.
 */
export const canScrollFor = (el: Element, direction: Axis): boolean => {
  const max = el.scrollHeight - el.clientHeight
  if (max <= 1) return false
  const top = el.scrollTop
  const reversed = getComputedStyle(el).flexDirection === "column-reverse"
  const atTop = reversed ? top <= -max + 1 : top <= 1
  const atBottom = reversed ? top >= -1 : top >= max - 1
  return direction === "down" ? !atTop : !atBottom
}

export const touchCanScroll = (
  target: EventTarget | null,
  direction: Axis
): boolean => {
  for (
    let el = target instanceof Element ? target : null;
    el && el !== document.documentElement;
    el = el.parentElement
  ) {
    if (isScrollable(el) && canScrollFor(el, direction)) return true
  }
  return false
}

/**
 * Controls whose own drag is the gesture (a slider thumb, a picker). Text
 * fields stay guarded: a drag on a short composer is the very pan this exists
 * to stop, and moving a caret or selection handle needs no page pan.
 */
export const isNativeDragControl = (target: EventTarget | null): boolean =>
  target instanceof Element && !!target.closest('input[type="range"], select')

const NON_TEXT_INPUTS = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
])

/** A field that brings up the keyboard has focus. */
const editableFocused = (): boolean => {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return false
  if (active.isContentEditable || active instanceof HTMLTextAreaElement)
    return true
  return active instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(active.type)
}

// A pinch zoom shrinks the visual viewport too, so the height gap alone is
// not a keyboard: without a focused field the reader is panning a zoom.
const keyboardOpen = (): boolean => {
  const vv = window.visualViewport
  return (
    !!vv &&
    editableFocused() &&
    window.innerHeight - vv.height > KEYBOARD_THRESHOLD_PX
  )
}

/** Install the guard; returns its cleanup. Call only for iOS Safari. */
export function installIOSViewportPanGuard(): () => void {
  let lastY: number | null = null
  const onStart = (event: TouchEvent) => {
    lastY = event.touches.length === 1 ? event.touches[0].clientY : null
  }
  const onMove = (event: TouchEvent) => {
    if (event.touches.length !== 1) return
    const y = event.touches[0].clientY
    // Seed lastY when installed mid-touch (TLA+ counterexample:
    // Init -> installMidTouch -> moveOnePxDown).
    if (lastY === null) {
      lastY = y
      return
    }
    const dy = y - lastY
    // Check threshold before updating lastY so sub-pixel 120Hz moves
    // accumulate (TLA+ counterexample: Init -> touchStartOneFinger ->
    // moveHalfPxDown -> moveHalfPxDown).
    if (Math.abs(dy) < 1) return
    lastY = y
    if (!event.cancelable || !keyboardOpen()) return
    if (isNativeDragControl(event.target)) return
    if (!touchCanScroll(event.target, dy > 0 ? "down" : "up"))
      event.preventDefault()
  }
  // Lifting one finger of two leaves a one-finger drag to guard.
  const onEnd = (event: TouchEvent) => {
    lastY = event.touches.length === 1 ? event.touches[0].clientY : null
  }
  document.addEventListener("touchstart", onStart, { passive: true })
  document.addEventListener("touchmove", onMove, { passive: false })
  document.addEventListener("touchend", onEnd, { passive: true })
  document.addEventListener("touchcancel", onEnd, { passive: true })
  return () => {
    document.removeEventListener("touchstart", onStart)
    document.removeEventListener("touchmove", onMove)
    document.removeEventListener("touchend", onEnd)
    document.removeEventListener("touchcancel", onEnd)
  }
}
