import { createContext, useContext } from "solid-js"

/**
 * Where a menu, popover or tooltip opened inside a dialog portals.
 *
 * Top-drawer dialogs portal into #v2-top-drawer-root, its own stacking context
 * at z-index 4000. A transient overlay portalled anywhere else on <body> sits
 * in a lower layer: opened from inside the dialog it paints underneath it,
 * covered where the two overlap and floating over the page where they do not.
 * A dialog provides its portal root here so those overlays join its layer,
 * after the dialog in DOM order and therefore above it.
 */
export const OverlayMountContext = createContext<(() => HTMLElement) | null>(
  null
)

/** The enclosing dialog's portal root, or undefined outside a dialog. */
export function useDialogOverlayMount(): HTMLElement | undefined {
  return useContext(OverlayMountContext)?.() ?? undefined
}
