import { getScrollParent } from "@/lib/preserveScroll"
import { scrollGuardedTo } from "@/lib/scroll-reset-guard"

/**
 * Keeps the step list where it is on screen while someone works in it.
 *
 * The first letter of a first step turns a blank page into a workflow, and
 * what a workflow has (its outline, its inputs) appears above the steps: some
 * at once, the rest when the server has read them. Each arrival would push
 * the box being typed in down the page. This scrolls by the same distance,
 * before the browser paints, and back again when they go.
 *
 * Only what is above the list counts. A step added, removed or growing inside
 * it moves things the usual way.
 */
export function holdStepsInPlace(
  form: HTMLElement,
  steps: () => HTMLElement | undefined
): () => void {
  if (typeof ResizeObserver === "undefined") return () => {}
  let working = false
  let last: number | undefined
  // Where the list was on screen as a letter was typed. When what appears
  // above pushes the box out of view, the browser scrolls to it before the
  // observer runs, so the distance alone would correct twice.
  let typedAt: number | undefined
  let frame = 0

  // Where the list starts within the form: the same however far the page is
  // scrolled. Undefined while the list is folded away.
  const offset = () => {
    const list = steps()
    if (!list?.isConnected || list.getClientRects().length === 0) return
    return list.getBoundingClientRect().top - form.getBoundingClientRect().top
  }

  const onFocusIn = (event: FocusEvent) => {
    working = !!steps()?.contains(event.target as Node)
    // The browser's own scroll anchoring would add its correction to ours.
    form.style.overflowAnchor = working ? "none" : ""
    last = offset()
  }

  const onBeforeInput = () => {
    if (!working) return
    typedAt = steps()?.getBoundingClientRect().top
    cancelAnimationFrame(frame)
    // Good for the frame the letter is drawn in: its observer runs after the
    // first of these callbacks and before the second.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        typedAt = undefined
      })
    })
  }

  const observer = new ResizeObserver(() => {
    const before = last
    last = offset()
    if (!working || before === undefined || last === undefined) return
    if (Math.abs(last - before) < 1) return
    const scroller = getScrollParent(form)
    if (!scroller) return
    // Scrolled up, away from the list, to read what is above it: moving the
    // page would take that away instead.
    const formTop = form.getBoundingClientRect().top
    const wasAt = typedAt ?? formTop + before
    if (wasAt > scroller.getBoundingClientRect().bottom) return
    scrollGuardedTo(scroller, scroller.scrollTop + formTop + last - wasAt)
  })

  form.addEventListener("focusin", onFocusIn)
  form.addEventListener("beforeinput", onBeforeInput)
  observer.observe(form)
  return () => {
    cancelAnimationFrame(frame)
    form.removeEventListener("beforeinput", onBeforeInput)
    form.removeEventListener("focusin", onFocusIn)
    observer.disconnect()
  }
}
