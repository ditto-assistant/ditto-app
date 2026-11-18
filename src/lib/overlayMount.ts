import { createContext, useContext } from "solid-js"

/**
 * What a control inside a dialog needs to know about that dialog.
 *
 * Top-drawer dialogs portal into #v2-top-drawer-root, its own stacking context
 * at z-index 4000. Anything shown elsewhere on <body> sits in a lower layer:
 * opened from inside the dialog it paints underneath it.
 *
 * - `mount`: the dialog's portal root. Menus, popovers and tooltips opened
 *   inside the dialog portal here, after the dialog in DOM order and therefore
 *   above it.
 * - `close`: closes the dialog. A control that opens a separate window (the
 *   memory viewer is a windowed Modal in #modal-root) closes the dialog first;
 *   left open, the dialog covers that window and its focus trap holds focus.
 */
export const EnclosingDialogContext = createContext<{
  mount: () => HTMLElement
  close: () => void
} | null>(null)

/** The enclosing dialog's portal root, or undefined outside a dialog. */
export function useDialogOverlayMount(): HTMLElement | undefined {
  return useContext(EnclosingDialogContext)?.mount() ?? undefined
}

/** Closes the enclosing dialog; a no-op outside a dialog. */
export function useCloseEnclosingDialog(): () => void {
  const dialog = useContext(EnclosingDialogContext)
  return () => dialog?.close()
}
