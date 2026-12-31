import { scrollGuardedTo } from "@/lib/scroll-reset-guard"

/** How far each scroller around an element was scrolled. */
export type ScrollPlace = { element: HTMLElement; top: number }[]

/** Where the reader is: `from` and each scrolled element around it. */
export function readScrollPlace(from: Element | null | undefined): ScrollPlace {
  const place: ScrollPlace = []
  for (let el = from; el; el = el.parentElement)
    if (el instanceof HTMLElement && el.scrollTop > 0)
      place.push({ element: el, top: el.scrollTop })
  return place
}

const READER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const

/**
 * Puts the reader back at `place` on a page that is still filling in: a
 * scroller can't go past its content, so each frame tries again until every one
 * is there. Stops when the reader scrolls or presses something, or after
 * `windowMs`. Returns a cancel.
 */
export function returnToScrollPlace(
  place: ScrollPlace,
  windowMs = 3000
): () => void {
  if (place.length === 0) return () => {}
  const deadline = performance.now() + windowMs
  let frame = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    for (const name of READER_EVENTS)
      document.removeEventListener(name, stop, true)
  }
  const step = () => {
    let there = true
    for (const { element, top } of place) {
      if (Math.abs(element.scrollTop - top) <= 1) continue
      scrollGuardedTo(element, top)
      if (Math.abs(element.scrollTop - top) > 1) there = false
    }
    if (there || performance.now() > deadline) stop()
    else frame = requestAnimationFrame(step)
  }
  for (const name of READER_EVENTS)
    document.addEventListener(name, stop, { capture: true, passive: true })
  frame = requestAnimationFrame(step)
  return stop
}
