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
const FOLD: KeyframeAnimationOptions = {
  duration: 240,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
}

/**
 * Holds what is above the agents (Ditto, Chat apps, the heading) where it is
 * while the list scrolls up for a menu, so only the agents move, under it.
 * Returns how to let go: by then the list is back and nothing shifts.
 */
function holdAboveAgents(list: Element): () => void {
  const heading = list.querySelector(".bot-sidebar > .bot-heading")
  const listTop = list.getBoundingClientRect().top
  const above: { element: HTMLElement; top: number }[] = []
  for (
    let element = heading;
    element instanceof HTMLElement;
    element = element.previousElementSibling
  )
    if (element.offsetHeight)
      above.push({
        element,
        top: element.getBoundingClientRect().top - listTop,
      })
  for (const { element, top } of above) {
    element.style.setProperty("--held-top", `${top}px`)
    element.setAttribute("data-held", "")
  }
  return () => {
    for (const { element } of above) {
      element.removeAttribute("data-held")
      element.style.removeProperty("--held-top")
    }
  }
}

/**
 * Folds the slot shut after its menu closes. The menu itself is removed at
 * once, which would make the rows around it jump.
 *
 * With `pushUp`, for a menu under a scrolling list, the list also scrolls by as
 * much as the slot grows or shrinks. Its rows then slide up with the menu
 * instead of being covered by it, and come back to where they were. What is
 * above the agents stays put.
 */
export function foldInlineMenu(options?: { pushUp?: boolean }) {
  return (host: HTMLElement): void => {
    if (typeof ResizeObserver === "undefined") return
    let height = 0
    let closing: Animation | undefined
    // Where each list was before the resize. The browser may already have
    // clamped a list that was scrolled to its end when the slot gives room back.
    const positions = new WeakMap<Element, number>()
    let letGo: (() => void) | undefined
    const pane = () => host.closest(".studio-panel")
    const scrollLists = (by: number) => {
      if (!options?.pushUp) return
      const lists =
        pane()?.querySelectorAll(
          ".studio-sidebar-scroll, .studio-sidebar-settings-nav"
        ) ?? []
      for (const list of lists) {
        if (!list.clientHeight) continue
        if (by > 0) letGo ??= holdAboveAgents(list)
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
      const next = host.offsetHeight
      scrollLists(next - height)
      height = next
      if (height === 0) {
        letGo?.()
        letGo = undefined
      }
    }).observe(host)
  }
}
