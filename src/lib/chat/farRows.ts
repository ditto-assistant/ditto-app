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
 *
 * A skipped row does not lay itself out, so its held height goes stale when
 * its content or the chat's width changes. Either one frees the row and
 * measures it again.
 */

/** Rows closer than this to the scroller are always rendered normally. */
export const FAR_ROW_MARGIN_PX = 1500

const SCROLLER_SELECTOR = ".chat-scroll-view"
/** The live turn and the reserved latest turn must keep sizing themselves. */
const LIVE_ROW_SELECTOR = "[data-latest-turn], [data-streaming]"

/** How long the chat's width must hold still before rows are skipped again. */
const RESIZE_QUIET_MS = 200

type Watch = {
  near: IntersectionObserver
  width: ResizeObserver
  rows: Set<HTMLElement>
  /** Rows skipped now, each with the observer that follows its content. */
  skipped: Map<HTMLElement, MutationObserver>
  timer?: ReturnType<typeof setTimeout>
}

const watches = new WeakMap<Element, Watch>()

function supported() {
  return (
    typeof IntersectionObserver !== "undefined" &&
    typeof ResizeObserver !== "undefined" &&
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("content-visibility", "auto") &&
    CSS.supports("contain-intrinsic-block-size", "auto 1px")
  )
}

function release(watch: Watch, row: HTMLElement) {
  watch.skipped.get(row)?.disconnect()
  if (!watch.skipped.delete(row)) return
  row.style.removeProperty("content-visibility")
  row.style.removeProperty("contain-intrinsic-block-size")
}

/** Observing again reports the row's place afresh, after its next layout. */
function measureAgain(watch: Watch, row: HTMLElement) {
  watch.near.unobserve(row)
  watch.near.observe(row)
}

function update(watch: Watch, entries: IntersectionObserverEntry[]) {
  const far: { row: HTMLElement; height: number }[] = []
  for (const entry of entries) {
    const row = entry.target as HTMLElement
    if (entry.isIntersecting || row.matches(LIVE_ROW_SELECTOR)) {
      release(watch, row)
      continue
    }
    if (watch.skipped.has(row)) continue
    // Not the entry's rectangle: that one is scaled by any ancestor transform.
    const height = Number.parseFloat(getComputedStyle(row).height)
    // A row in a closed group, or a feed that is hidden, has no height yet.
    if (height > 0) far.push({ row, height })
  }
  // Written after every read, so marking a page of rows costs one layout.
  for (const { row, height } of far) {
    row.style.setProperty("contain-intrinsic-block-size", `auto ${height}px`)
    row.style.setProperty("content-visibility", "auto")
    const content = new MutationObserver(() => {
      release(watch, row)
      measureAgain(watch, row)
    })
    content.observe(row, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    watch.skipped.set(row, content)
  }
}

function watchScroller(scroller: Element): Watch {
  // Defer reading scroller.clientWidth until the first ResizeObserver callback
  // so mounting the first message row does not force a synchronous layout.
  let width: number | null = null
  const watch: Watch = {
    near: new IntersectionObserver((entries) => update(watch, entries), {
      root: scroller,
      rootMargin: `${FAR_ROW_MARGIN_PX}px 0px`,
    }),
    width: new ResizeObserver((entries) => {
      const nextWidth = entries?.[0]?.contentRect?.width ?? scroller.clientWidth
      if (width === null) {
        width = nextWidth
        return
      }
      if (nextWidth === width) return
      width = nextWidth
      for (const row of [...watch.skipped.keys()]) release(watch, row)
      clearTimeout(watch.timer)
      watch.timer = setTimeout(
        () => watch.rows.forEach((row) => measureAgain(watch, row)),
        RESIZE_QUIET_MS
      )
    }),
    rows: new Set(),
    skipped: new Map(),
  }
  watch.width.observe(scroller)
  return watch
}

/** Watch one mounted row. Returns its cleanup. */
export function skipRowWhenFar(row: HTMLElement): () => void {
  const scroller = row.closest(SCROLLER_SELECTOR)
  if (!scroller || !supported()) return () => {}
  const watch = watches.get(scroller) ?? watchScroller(scroller)
  watches.set(scroller, watch)
  watch.rows.add(row)
  watch.near.observe(row)
  return () => {
    watch.near.unobserve(row)
    release(watch, row)
    watch.rows.delete(row)
    if (watch.rows.size > 0) return
    clearTimeout(watch.timer)
    watch.near.disconnect()
    watch.width.disconnect()
    watches.delete(scroller)
  }
}
