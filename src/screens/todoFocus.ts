import { onCleanup } from "solid-js"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"

/**
 * Adding, moving, saving or deleting disables or removes the control that was
 * pressed, which drops focus to the page. This puts it on `target` instead,
 * unless the person has already moved on (DITTO-4311).
 */
export function useFocusHold() {
  let cancel: (() => void) | undefined
  let disposed = false
  onCleanup(() => {
    disposed = true
    cancel?.()
  })
  return (
    target: () => HTMLElement | null | undefined,
    options: { preventScroll?: boolean } = { preventScroll: true }
  ) => {
    cancel?.()
    if (!disposed) cancel = holdFocusWhileDropped(target, options)
  }
}

export const pressedControl = () =>
  document.activeElement instanceof HTMLElement ? document.activeElement : null
