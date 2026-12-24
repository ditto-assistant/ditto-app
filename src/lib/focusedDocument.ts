import { ariaHideOutside } from "@/lib/ariaHideOutside"
import { getAllTabbableIn, isElementVisible } from "@/lib/tabbable"
import {
  getInteractiveOverlayRoot,
  isInteractiveOverlayRoot,
} from "./interactive-overlay-root"

/** Isolate a focused document without making the app inert or moving its scroll. */
export function containFocusedDocument(
  root: HTMLElement,
  returnFocusTo: HTMLElement | null,
  returnFocusScope: HTMLElement | null,
  options?: { restoreFocusOnClose?: boolean }
): () => void {
  const overlays = [
    getInteractiveOverlayRoot(),
    document.getElementById("modal-root"),
  ].filter((element): element is HTMLElement => element !== null)
  let disposed = false
  const restoreBackground: Array<() => void> = []
  // Restrict each observer to a background branch. Observing body with the
  // preview as a target lets later Solid DOM transfers remove that target from
  // Kobalte's visible set and accidentally hide the document itself.
  queueMicrotask(() => {
    if (disposed || !root.isConnected) return
    let branch: HTMLElement = root
    while (branch.parentElement) {
      const parent = branch.parentElement
      for (const sibling of parent.children) {
        // Every interactive overlay root stays reachable. The top drawer's
        // dialog root outlives the dialog that created it, so a preview opened
        // later must not hide the next dialog portaled into it.
        if (
          sibling === branch ||
          !(sibling instanceof HTMLElement) ||
          overlays.some((overlay) => sibling.contains(overlay)) ||
          isInteractiveOverlayRoot(sibling) ||
          sibling.querySelector(
            "[data-modal-interactive-overlay-root='true']"
          ) !== null
        )
          continue
        restoreBackground.push(ariaHideOutside([], sibling))
      }
      if (parent === document.body) break
      branch = parent
    }
  })
  const isAvailable = (element: HTMLElement): boolean =>
    element.isConnected &&
    !element.matches(":disabled") &&
    !element.closest('[aria-hidden="true"], [inert]') &&
    isElementVisible(element)
  const tabbable = (scope: HTMLElement): HTMLElement[] =>
    getAllTabbableIn(scope).filter(isAvailable)
  const onKeyDown = (event: KeyboardEvent): void => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.key !== "Tab" ||
      !isAvailable(root)
    )
      return
    // Portaled menus and dialogs own their focus navigation and return focus.
    const target = event.target
    if (
      target instanceof Node &&
      overlays.some((overlay) => overlay.contains(target))
    )
      return
    const inlineDialog = Array.from(
      root.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')
    )
      .filter(isAvailable)
      .at(-1)
    const scope = inlineDialog ?? root
    const items = tabbable(scope)
    const first = items[0] ?? root
    const last = items.at(-1) ?? root
    const active = document.activeElement
    if (
      !active ||
      !scope.contains(active) ||
      active === scope ||
      (event.shiftKey ? active === first : active === last)
    ) {
      event.preventDefault()
      const target = event.shiftKey ? last : first
      target.focus({ preventScroll: true })
    }
  }
  window.addEventListener("keydown", onKeyDown)
  return () => {
    disposed = true
    window.removeEventListener("keydown", onKeyDown)
    restoreBackground.reverse().forEach((restore) => restore())
    if (options?.restoreFocusOnClose === false) return
    // Toggling back to the inline layout keeps focus on its fullscreen button.
    // Closing removes the preview; restore after the Files list has remounted.
    queueMicrotask(() => {
      if (root.isConnected) return
      const target =
        returnFocusTo && isAvailable(returnFocusTo)
          ? returnFocusTo
          : returnFocusScope?.isConnected
            ? tabbable(returnFocusScope)[0]
            : undefined
      target?.focus({ preventScroll: true })
    })
  }
}
