const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], .cm-content, .ProseMirror'

/**
 * Returns true when the browser's native context menu should be preserved:
 * - Shift+Right-Click escape hatch for power users
 * - An inner handler already handled the event
 * - Target is inside an editable input, textarea, select, or rich text editor
 * - The user currently has non-empty selected text (so native Copy / Look Up works)
 */
export function shouldAllowNativeContextMenu(event: MouseEvent): boolean {
  if (event.defaultPrevented || event.shiftKey) return true

  const target = event.target
  if (
    target instanceof Element &&
    (target.closest(EDITABLE_SELECTOR) ||
      (target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.contentEditable === "true" ||
          target.contentEditable === "plaintext-only")))
  ) {
    return true
  }

  if (typeof window !== "undefined") {
    const selection = window.getSelection()
    if (
      selection &&
      !selection.isCollapsed &&
      selection.toString().trim().length > 0
    ) {
      return true
    }
  }

  return false
}
