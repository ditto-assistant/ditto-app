/** Distinguish a scrollbar press from a click on an empty part of a feed. */
export function isScrollbarPointerDown(
  event: MouseEvent,
  scroller: HTMLElement
): boolean {
  if (
    event.button !== 0 ||
    event.target !== scroller ||
    scroller.scrollHeight <= scroller.clientHeight
  )
    return false
  const pointerType = (event as PointerEvent).pointerType
  if (pointerType && pointerType !== "mouse") return false
  const rect = scroller.getBoundingClientRect()
  if (
    !rect.width ||
    !rect.height ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
    return false
  const style = getComputedStyle(scroller)
  if (style.scrollbarWidth === "none") return false
  // Overlay scrollbars reserve no layout width, but still occupy the edge.
  const width = Math.max(12, scroller.offsetWidth - scroller.clientWidth)
  const distance =
    style.direction === "rtl"
      ? event.clientX - rect.left
      : rect.right - event.clientX
  return distance >= 0 && distance <= width
}
