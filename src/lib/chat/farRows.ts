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
 *
 * Skipping saves time, not memory: a drawn turn holds about 1.2 MB, so a chat
 * scrolled back 300 turns held some 350 MB. A row that has been skipped for a
 * moment is therefore parked. Its owner drops the contents, and the empty row
 * keeps the exact height it had. Coming back within the margin draws it again.
 */

/** Rows closer than this to the scroller are always rendered normally. */
export const FAR_ROW_MARGIN_PX = 1500

const SCROLLER_SELECTOR = ".chat-scroll-view"
const ROW_SELECTOR = ".message-pair"
/** The live turn and the reserved latest turn must keep sizing themselves. */
const LIVE_ROW_SELECTOR = "[data-latest-turn], [data-streaming]"

/** How long the chat's width must hold still before rows are skipped again. */
const RESIZE_QUIET_MS = 200

/** How long a row stays drawn after going far, so scrolling back is free. */
const PARK_AFTER_MS = 250
/** Rows parked in one go. Dropping a long reply takes a millisecond or two. */
const PARK_BATCH = 12
const PARK_BATCH_GAP_MS = 30
/** A scroll this long between two events can land on parked rows. */
const JUMP_PX = FAR_ROW_MARGIN_PX / 2
/** Contents that would come back different from how they were left. */
const KEEP_SELECTOR =
  'iframe, video, audio, [aria-expanded="true"], [aria-busy="true"], [data-state="open"]'
/** Using a row changes state only its components hold, so it stays drawn. */
const USE_EVENTS = ["click", "input", "toggle"] as const

/** Drops or redraws a row's contents before it returns. */
export type SetParked = (parked: boolean) => void

type Watched = { setParked?: SetParked; farSince: number }

type Watch = {
  near: IntersectionObserver
  width: ResizeObserver
  rows: Map<HTMLElement, Watched>
  /** Rows skipped now, each with the observer that follows its content. */
  skipped: Map<HTMLElement, MutationObserver>
  parked: Set<HTMLElement>
  timer?: ReturnType<typeof setTimeout>
  parkTimer?: ReturnType<typeof setTimeout>
  stop: () => void
}

const watches = new WeakMap<Element, Watch>()
const used = new WeakSet<Element>()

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

function wake(watch: Watch, row: HTMLElement) {
  if (!watch.parked.delete(row)) return
  watch.rows.get(row)?.setParked?.(false)
  row.style.removeProperty("height")
}

function canPark(row: HTMLElement) {
  if (used.has(row) || row.matches(LIVE_ROW_SELECTOR)) return false
  if (row.contains(document.activeElement)) return false
  if (row.querySelector(KEEP_SELECTOR)) return false
  const selection = document.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0)
    return true
  return !selection.getRangeAt(0).intersectsNode(row)
}

function parkFarRows(watch: Watch) {
  watch.parkTimer = undefined
  const now = performance.now()
  const batch: { row: HTMLElement; setParked: SetParked; height: string }[] = []
  let waiting = false
  for (const row of [...watch.skipped.keys()]) {
    const watched = watch.rows.get(row)
    if (!watched?.setParked || !canPark(row)) continue
    if (batch.length === PARK_BATCH || now - watched.farSince < PARK_AFTER_MS) {
      waiting = true
      continue
    }
    // The height it is held at now, before the contents go.
    const { height } = getComputedStyle(row)
    batch.push({ row, setParked: watched.setParked, height })
  }
  // Written after every read. Emptying a row before measuring the next one
  // would lay the chat out again for each of them.
  for (const { row, setParked, height } of batch) {
    release(watch, row)
    row.style.setProperty("height", height)
    watch.parked.add(row)
    setParked(true)
  }
  if (waiting)
    parkLater(
      watch,
      batch.length === PARK_BATCH ? PARK_BATCH_GAP_MS : PARK_AFTER_MS
    )
}

function parkLater(watch: Watch, delay = PARK_AFTER_MS) {
  watch.parkTimer ??= setTimeout(() => parkFarRows(watch), delay)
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
    // TLA+ counterexample (farRows.tla.ts):
    // Init -> enqueueRowFar0 -> unmountRow0 -> deliverIntersectionObserver
    // Ignore queued observer entries for rows that have already been cleaned up.
    if (!watch.rows.has(row)) continue
    if (entry.isIntersecting || row.matches(LIVE_ROW_SELECTOR)) {
      release(watch, row)
      wake(watch, row)
      continue
    }
    if (watch.skipped.has(row) || watch.parked.has(row)) continue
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
      if (watch.rows.has(row)) measureAgain(watch, row)
    })
    content.observe(row, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    watch.skipped.set(row, content)
    const watched = watch.rows.get(row)
    if (watched) watched.farSince = performance.now()
  }
  if (far.length > 0) parkLater(watch)
}

/**
 * The observer reports a frame late, which is fine a margin away. A jump can
 * land inside a parked row, so those are drawn before the jump paints.
 */
function wakeInView(watch: Watch, scroller: Element) {
  const view = scroller.getBoundingClientRect()
  const inView = [...watch.parked].filter((row) => {
    const box = row.getBoundingClientRect()
    return box.bottom > view.top && box.top < view.bottom
  })
  for (const row of inView) wake(watch, row)
}

function watchScroller(scroller: Element): Watch {
  // Defer reading scroller.clientWidth until the first ResizeObserver callback
  // so mounting the first message row does not force a synchronous layout.
  let width: number | null = null
  let checkedAt = scroller.scrollTop
  const onScroll = () => {
    if (Math.abs(scroller.scrollTop - checkedAt) < JUMP_PX) return
    checkedAt = scroller.scrollTop
    if (watch.parked.size > 0) wakeInView(watch, scroller)
  }
  const onUse = (event: Event) => {
    if (!(event.target instanceof Element)) return
    const row = event.target.closest(ROW_SELECTOR)
    if (row) used.add(row)
  }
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
        () => watch.rows.forEach((_, row) => measureAgain(watch, row)),
        RESIZE_QUIET_MS
      )
    }),
    rows: new Map(),
    skipped: new Map(),
    parked: new Set(),
    stop: () => {
      clearTimeout(watch.timer)
      clearTimeout(watch.parkTimer)
      watch.near.disconnect()
      watch.width.disconnect()
      scroller.removeEventListener("scroll", onScroll)
      for (const type of USE_EVENTS)
        scroller.removeEventListener(type, onUse, true)
      watches.delete(scroller)
    },
  }
  scroller.addEventListener("scroll", onScroll, { passive: true })
  for (const type of USE_EVENTS) scroller.addEventListener(type, onUse, true)
  watch.width.observe(scroller)
  return watch
}

/** A row's words without its icons, styles and scripts. */
export function readableText(row: HTMLElement): string {
  const words: string[] = []
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const text = walker.currentNode
    if (!text.parentElement?.closest("style, script, svg"))
      words.push(text.nodeValue ?? "")
  }
  return words.join(" ").replace(/\s+/g, " ").trim()
}

/** Draw a parked row again now, for code that needs its contents. */
export function wakeRow(row: HTMLElement) {
  const scroller = row.closest(SCROLLER_SELECTOR)
  const watch = scroller && watches.get(scroller)
  if (watch) wake(watch, row)
}

/**
 * Watch one mounted row. Returns its cleanup. Without `setParked` the row is
 * skipped but its contents are never dropped.
 */
export function skipRowWhenFar(
  row: HTMLElement,
  setParked?: SetParked
): () => void {
  const scroller = row.closest(SCROLLER_SELECTOR)
  if (!scroller || !supported()) return () => {}
  const watch = watches.get(scroller) ?? watchScroller(scroller)
  watches.set(scroller, watch)
  watch.rows.set(row, { setParked, farSince: 0 })
  watch.near.observe(row)
  return () => {
    watch.near.unobserve(row)
    release(watch, row)
    watch.rows.delete(row)
    if (watch.parked.delete(row)) {
      row.style.removeProperty("height")
    }
    if (watch.rows.size === 0) watch.stop()
  }
}
