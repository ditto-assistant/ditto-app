/**
 * On a watched table or row with more past its left or right edge, or a
 * watched box with more lines below its bottom one (end only).
 */
export const SCROLL_START_ATTRIBUTE = "data-scroll-start"
export const SCROLL_END_ATTRIBUTE = "data-scroll-end"

/** Whether a sideways scroller holds more past its left and right edges. */
export function scrollEdges(element: HTMLElement) {
  const left = element.scrollLeft
  const room = element.scrollWidth - element.clientWidth
  // Sub-pixel sizes can leave a fraction of a pixel at either end.
  return { start: left > 1, end: room - left > 1 }
}

const markEdges = (scroller: HTMLElement) => {
  const { start, end } = scrollEdges(scroller)
  scroller.toggleAttribute(SCROLL_START_ATTRIBUTE, start)
  scroller.toggleAttribute(SCROLL_END_ATTRIBUTE, end)
}

/**
 * Marks each table in `container` that has more columns past an edge, so CSS
 * can fade that edge: the scrollbar hides until used, and a table cut exactly
 * between two columns otherwise looks complete. Call `sync` after the
 * container's children change, and `stop` when it goes away.
 */
export function watchTableEdges(container: HTMLElement) {
  const tables = container.getElementsByTagName("table")
  const watched = new WeakSet<Element>()
  let sizes: ResizeObserver | undefined

  const watch = (element: Element | null) => {
    if (!element || watched.has(element)) return
    watched.add(element)
    sizes?.observe(element)
  }
  const onScroll = (event: Event) => {
    if (event.target instanceof HTMLTableElement) markEdges(event.target)
  }
  // scroll does not bubble, so listen in the capture phase.
  container.addEventListener("scroll", onScroll, {
    capture: true,
    passive: true,
  })

  return {
    sync() {
      if (tables.length === 0 || typeof ResizeObserver === "undefined") return
      sizes ??= new ResizeObserver((entries) => {
        const resized = new Set(
          entries.map((entry) => entry.target.closest("table"))
        )
        for (const table of resized) if (table) markEdges(table)
      })
      for (const table of tables) {
        watch(table)
        // The table's own box stops growing at the message's width; its first
        // row is as wide as all its columns, and grows as a reply streams in.
        watch(table.rows[0] ?? null)
      }
    },
    stop() {
      sizes?.disconnect()
      container.removeEventListener("scroll", onScroll, { capture: true })
    },
  }
}

/**
 * Marks a single row that scrolls sideways while it goes on past its left or
 * right edge, so CSS can fade that edge. Returns the way to stop.
 */
export function watchSideEdges(row: HTMLElement) {
  const mark = () => markEdges(row)
  mark()
  row.addEventListener("scroll", mark, { passive: true })
  const sizes =
    typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(mark)
  sizes?.observe(row)
  const items = new MutationObserver(mark)
  items.observe(row, { childList: true, characterData: true, subtree: true })
  return () => {
    sizes?.disconnect()
    items.disconnect()
    row.removeEventListener("scroll", mark)
  }
}

/**
 * Marks `scroller` while its content goes on below its bottom edge, so CSS can
 * fade that edge. Pass `content` when one element wraps it all; otherwise rows
 * coming and going are watched instead. Returns the way to stop.
 */
export function watchBottomEdge(scroller: HTMLElement, content?: HTMLElement) {
  const mark = () =>
    scroller.toggleAttribute(
      SCROLL_END_ATTRIBUTE,
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 1
    )
  mark()
  scroller.addEventListener("scroll", mark, { passive: true })
  // The box stops growing at its height limit; its content does not.
  const sizes =
    typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(mark)
  sizes?.observe(scroller)
  if (content) sizes?.observe(content)
  const rows = content ? undefined : new MutationObserver(mark)
  rows?.observe(scroller, { childList: true, subtree: true })
  return () => {
    sizes?.disconnect()
    rows?.disconnect()
    scroller.removeEventListener("scroll", mark)
  }
}
