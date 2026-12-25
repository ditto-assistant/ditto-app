/**
 * Lets the browser skip chat rows that are far off screen.
 *
 * Every loaded turn stays in the DOM, so in a long chat each keypress and each
 * streamed word made the browser restyle, lay out and pre-paint hundreds of
 * rows nobody can see. A row well outside the scroller gets
 * `content-visibility: auto`, which leaves its nodes in place (find in page,
 * selection, focus and assistive technology still reach them) and skips the
 * rendering work.
 *
 * Two choices keep this out of the scroll controller's way:
 * - A row is only marked after it has been laid out, at the exact height it
 *   had, so the feed's geometry does not change.
 * - A row near the viewport carries nothing. `content-visibility` also clips
 *   and contains a box, which would cut off menus and shadows in view.
 */

/** Rows closer than this to the scroller are always rendered normally. */
export const FAR_ROW_MARGIN_PX = 1500

const SCROLLER_SELECTOR = ".chat-scroll-view"
/** The live turn and the reserved latest turn must keep sizing themselves. */
const LIVE_ROW_SELECTOR = "[data-latest-turn], [data-streaming]"

const observers = new WeakMap<Element, IntersectionObserver>()

function supported() {
  return (
    typeof IntersectionObserver !== "undefined" &&
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("content-visibility", "auto") &&
    CSS.supports("contain-intrinsic-block-size", "auto 1px")
  )
}

function release(row: HTMLElement) {
  row.style.removeProperty("content-visibility")
  row.style.removeProperty("contain-intrinsic-block-size")
}

function update(entries: IntersectionObserverEntry[]) {
  const far: { row: HTMLElement; height: number }[] = []
  for (const entry of entries) {
    const row = entry.target as HTMLElement
    if (entry.isIntersecting || row.matches(LIVE_ROW_SELECTOR)) {
      release(row)
      continue
    }
    if (row.style.getPropertyValue("content-visibility")) continue
    // Not the entry's rectangle: that one is scaled by any ancestor transform.
    const height = Number.parseFloat(getComputedStyle(row).height)
    // A row in a closed group, or a feed that is hidden, has no height yet.
    if (height > 0) far.push({ row, height })
  }
  // Written after every read, so marking a page of rows costs one layout.
  for (const { row, height } of far) {
    row.style.setProperty("contain-intrinsic-block-size", `auto ${height}px`)
    row.style.setProperty("content-visibility", "auto")
  }
}

/** Watch one mounted row. Returns its cleanup. */
export function skipRowWhenFar(row: HTMLElement): () => void {
  const scroller = row.closest(SCROLLER_SELECTOR)
  if (!scroller || !supported()) return () => {}
  let observer = observers.get(scroller)
  if (!observer) {
    observer = new IntersectionObserver(update, {
      root: scroller,
      rootMargin: `${FAR_ROW_MARGIN_PX}px 0px`,
    })
    observers.set(scroller, observer)
  }
  const watching = observer
  watching.observe(row)
  return () => {
    watching.unobserve(row)
    release(row)
  }
}
