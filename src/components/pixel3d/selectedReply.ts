import { createSignal } from "solid-js"

const [selected, setSelected] = createSignal<string | undefined>()
let listening = false

/** Whether this is the reply the person clicked, tapped or tabbed into last. */
export const isSelectedReply = (id: string) => selected() === id

function leave(event: Event) {
  const target = event.target
  if (target instanceof Element && target.closest("[data-pixel-reply]")) return
  setSelected(undefined)
}

/**
 * Marks a reply's element so that clicking, tapping or tabbing into it brings
 * Pixel to its side, and doing so anywhere else sends Pixel away again.
 * The listeners sit on the element itself because iOS sends no click for plain
 * text otherwise.
 */
export function selectableReply(element: HTMLElement, id: () => string) {
  element.dataset.pixelReply = ""
  const select = () => {
    setSelected(id())
    if (listening) return
    listening = true
    document.addEventListener("click", leave, true)
    document.addEventListener("focusin", leave, true)
  }
  element.addEventListener("click", select)
  element.addEventListener("focusin", select)
}
