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

/**
 * A menu under a scrolling list would cover the list's last rows as it opens.
 * This scrolls the list by as much as the menu grows, so the rows slide up
 * with it instead, and back down as it closes.
 */
export function pushRowsUp(host: HTMLElement): void {
  if (typeof ResizeObserver === "undefined") return
  let height = 0
  // Where each list was before the resize. The browser may already have
  // clamped a list that was scrolled to its end when the menu gives room back.
  const positions = new WeakMap<Element, number>()
  const pane = () => host.closest(".studio-panel")
  const lists = () =>
    pane()?.querySelectorAll(
      ".studio-sidebar-scroll, .studio-sidebar-settings-nav"
    ) ?? []
  const remember = (event: Event) => {
    if (event.target instanceof Element)
      positions.set(event.target, event.target.scrollTop)
  }
  // Both live exactly as long as the sidebar's own elements, so there is
  // nothing to release.
  queueMicrotask(() =>
    pane()?.addEventListener("scroll", remember, {
      capture: true,
      passive: true,
    })
  )
  new ResizeObserver(() => {
    const next = host.offsetHeight
    const grown = next - height
    height = next
    if (!grown) return
    for (const list of lists()) {
      if (!list.clientHeight) continue
      list.scrollTop = (positions.get(list) ?? list.scrollTop) + grown
      positions.set(list, list.scrollTop)
    }
  }).observe(host)
}
