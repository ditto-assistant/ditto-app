import { followFocusAfterModalClose } from "@/lib/modal-accessibility"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"

const rowMenu = (key: string | null | undefined) =>
  key
    ? document.querySelector<HTMLElement>(
        `[data-layout-key="${CSS.escape(key)}"] .file-row-menu`
      )
    : null

/**
 * Where focus goes once a file's row leaves the list: the menu of the next row,
 * or of the previous one, or the open Library tab once the list is empty. Call
 * it while the row is still there.
 */
export function focusBesideRow(
  trigger: HTMLElement | undefined
): () => HTMLElement | null {
  const row = trigger?.closest("[data-layout-key]")
  const neighbor = [row?.nextElementSibling, row?.previousElementSibling].find(
    (sibling) => sibling?.querySelector(".file-row-menu")
  )
  const key = neighbor?.getAttribute("data-layout-key")
  return () =>
    rowMenu(key) ||
    document.querySelector<HTMLElement>(
      '.library-tabs [role="tab"][aria-selected="true"]'
    )
}

/**
 * The same for a change that may leave the row in the list. Asked for from an
 * open file, focus stays with that file's own button.
 */
export function focusRowOrBeside(
  trigger: HTMLElement | undefined
): () => HTMLElement | null {
  const key = trigger
    ?.closest("[data-layout-key]")
    ?.getAttribute("data-layout-key")
  const beside = focusBesideRow(trigger)
  return () =>
    rowMenu(key) || (!key && trigger?.isConnected ? trigger : beside())
}

/**
 * Keeps focus, and the view, on a row that may move while its dialog closes.
 * Takes a target from above; call it right before closing.
 */
export function followRow(target: () => HTMLElement | null): void {
  followFocusAfterModalClose(target)
  holdFocusWhileDropped(target)
}
