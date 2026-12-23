const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], .cm-content, .ProseMirror'

function selectionIntersectsNode(selection: Selection, node: Node): boolean {
  if (typeof selection.rangeCount === "number" && selection.rangeCount > 0) {
    for (let i = 0; i < selection.rangeCount; i += 1) {
      const range = selection.getRangeAt(i)
      if (typeof range.intersectsNode === "function") {
        if (range.intersectsNode(node)) return true
      } else if (
        node.contains(range.startContainer) ||
        node.contains(range.endContainer) ||
        range.commonAncestorContainer.contains(node)
      ) {
        return true
      }
    }
    return false
  }
  const { anchorNode, focusNode } = selection
  if (anchorNode && (node.contains(anchorNode) || anchorNode.contains(node))) {
    return true
  }
  if (focusNode && (node.contains(focusNode) || focusNode.contains(node))) {
    return true
  }
  return false
}

/**
 * Returns true when the browser's native context menu should be preserved:
 * - Shift+Right-Click escape hatch for power users
 * - An inner handler already handled the event
 * - Target is inside an editable input, textarea, select, or rich text editor
 * - The user currently has non-empty selected text intersecting the right-click
 *   target/container (so native Copy / Look Up works without suppressing menus
 *   on unrelated controls like sidebar rows)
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
      const scope =
        event.currentTarget instanceof Node
          ? event.currentTarget
          : target instanceof Node
            ? target
            : null
      if (!scope) return true
      if (selectionIntersectsNode(selection, scope)) {
        return true
      }
      if (
        target instanceof Node &&
        target !== scope &&
        selectionIntersectsNode(selection, target)
      ) {
        return true
      }
    }
  }

  return false
}
