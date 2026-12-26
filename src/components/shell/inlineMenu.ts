import { createSignal } from "solid-js"

/** A menu that opens inside the sidebar, moving its rows, rather than floating
    over the chat. */
export interface InlineMenu {
  /** Where the menu renders. */
  host: () => HTMLElement | undefined
  open: () => boolean
  setOpen: (open: boolean) => void
}

/** The sidebar's inline menus. One is open at a time, so together they never
    push the agents out of a short window. */
export function createInlineMenus<Name extends string>() {
  const [current, setCurrent] = createSignal<Name>()
  return (name: Name, host: () => HTMLElement | undefined): InlineMenu => ({
    host,
    open: () => current() === name,
    setOpen: (open) =>
      setCurrent((now) => (open ? name : now === name ? undefined : now)),
  })
}

/**
 * A dropdown menu focuses the row under the pointer. An inline one stays open
 * while the person types elsewhere, so there it must not take their focus.
 */
export function keepFocusOutside(host: HTMLElement): void {
  const hold = (event: Event) => {
    const active = document.activeElement
    if (active && active !== document.body && !host.contains(active))
      event.stopPropagation()
  }
  for (const type of ["pointermove", "pointerleave", "pointerout"])
    host.addEventListener(type, hold, true)
}

/** Content props that keep a dropdown menu open while the rest of the app is
    used, so the rows around it don't move under the pointer. */
export function inlineMenuContent(inline: InlineMenu | undefined) {
  return {
    mount: inline?.host(),
    onInteractOutside: (event: Event) => {
      if (inline) event.preventDefault()
    },
  }
}

/** Matches --studio-inline-menu-motion and --app-ease-out-quart. */
const FOLD_MS = 240
const FOLD: KeyframeAnimationOptions = {
  duration: FOLD_MS,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
}

/** Closes the agents list, and is only there while the pane shows it. */
const AGENT_ROWS_END = ".bot-rows-end"

/**
 * Makes the agent rows small while a menu under them is open, so they give it
 * the room and Chat apps and the headings above them stay in view. In a list
 * that was scrolled, the first agent in view keeps its place, and closing the
 * menu puts the list back where it was.
 */
export function createAgentRowFitting(home: () => HTMLElement | undefined) {
  let frame = 0
  let opened: { row: Element; top: number } | undefined
  // Where fitting left the list; anywhere else, the person scrolled it.
  let settled: { row: Element; top: number } | undefined

  return (compact: boolean): void => {
    const pane = home()
    if (!pane || compact === pane.hasAttribute("data-compact-agents")) return
    const end = pane.querySelector(AGENT_ROWS_END)
    const list = end?.closest(".studio-sidebar-scroll")
    if (compact && !end) return
    cancelAnimationFrame(frame)

    const topOf = (row: Element) =>
      row.getBoundingClientRect().top - (list?.getBoundingClientRect().top ?? 0)
    const firstInView = () => {
      if (!list) return undefined
      const card = list.querySelector(".bot-primary__sticky")
      const from = card instanceof HTMLElement ? card.offsetHeight : 0
      const rows = [...list.querySelectorAll(".bot-row")]
      // With the first agent in view, what is above it holds the list still.
      if (!rows[0] || topOf(rows[0]) >= from) return undefined
      const row = rows.find((candidate) => topOf(candidate) >= from)
      return row && { row, top: topOf(row) }
    }

    const untouched =
      !settled ||
      (settled.row.isConnected &&
        Math.abs(topOf(settled.row) - settled.top) < 2)
    const back = !compact && untouched && opened?.row.isConnected
    const anchor = back ? opened : firstInView()
    opened = compact ? anchor : undefined
    settled = undefined

    const animated = !window.matchMedia("(prefers-reduced-motion: reduce)")
      .matches
    pane.toggleAttribute("data-fitting-agents", animated)
    pane.toggleAttribute("data-compact-agents", compact)

    const until = performance.now() + (animated ? FOLD_MS + 60 : 0)
    const hold = () => {
      if (list && anchor?.row.isConnected)
        list.scrollTop += topOf(anchor.row) - anchor.top
      if (performance.now() < until) {
        frame = requestAnimationFrame(hold)
        return
      }
      pane.removeAttribute("data-fitting-agents")
      if (compact) settled = firstInView()
    }
    hold()
  }
}

/**
 * Folds the slot shut after its menu closes. The menu itself is removed at
 * once, which would make the rows around it jump.
 *
 * With `pushUp`, for a menu under a scrolling list, the list also scrolls by as
 * much as the slot grows or shrinks. Its rows then slide up with the menu
 * instead of being covered by it, and come back to where they were.
 */
export function foldInlineMenu(options?: { pushUp?: boolean }) {
  return (host: HTMLElement): void => {
    if (typeof ResizeObserver === "undefined") return
    let height = 0
    let closing: Animation | undefined
    // Where each list was before the resize. The browser may already have
    // clamped a list that was scrolled to its end when the slot gives room back.
    const positions = new WeakMap<Element, number>()
    // Agents that got smaller to make room (see fitAgentRows) stay put.
    let rowsMadeRoom = false
    const pane = () => host.closest(".studio-panel")
    const scrollLists = (by: number) => {
      if (!options?.pushUp) return
      const lists =
        pane()?.querySelectorAll(
          ".studio-sidebar-scroll, .studio-sidebar-settings-nav"
        ) ?? []
      for (const list of lists) {
        if (!list.clientHeight) continue
        if (rowsMadeRoom && list.querySelector(AGENT_ROWS_END)) continue
        list.scrollTop = (positions.get(list) ?? list.scrollTop) + by
        positions.set(list, list.scrollTop)
      }
    }
    const stopClosing = () => {
      closing?.cancel()
      closing = undefined
      host.removeAttribute("data-closing")
    }
    // The listener and the observer live exactly as long as the sidebar's own
    // elements, so there is nothing to release.
    if (options?.pushUp)
      queueMicrotask(() =>
        pane()?.addEventListener(
          "scroll",
          (event) => {
            if (event.target instanceof Element)
              positions.set(event.target, event.target.scrollTop)
          },
          { capture: true, passive: true }
        )
      )
    // As soon as the menu goes, before anything measures the empty slot: a
    // list scrolled to its end would lose its place.
    new MutationObserver(() => {
      if (closing && host.childElementCount) stopClosing()
      if (
        !closing &&
        height > 0 &&
        !host.childElementCount &&
        host.closest("[hidden]") === null &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        host.setAttribute("data-closing", "")
        closing = host.animate(
          [{ height: `${height}px` }, { height: "0px" }],
          FOLD
        )
        closing.onfinish = stopClosing
      }
    }).observe(host, { childList: true })
    new ResizeObserver(() => {
      if (height === 0)
        rowsMadeRoom = !!pane()?.querySelector("[data-compact-agents]")
      const next = host.offsetHeight
      scrollLists(next - height)
      height = next
    }).observe(host)
  }
}
