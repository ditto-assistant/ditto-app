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
