const INTERACTIVE_OVERLAY_ROOT_ID = "toast-root"
const INTERACTIVE_OVERLAY_ROOT_ATTR = "data-modal-interactive-overlay-root"

export function getInteractiveOverlayRoot() {
  let root = document.getElementById(INTERACTIVE_OVERLAY_ROOT_ID)

  if (!root) {
    root = document.createElement("div")
    root.id = INTERACTIVE_OVERLAY_ROOT_ID
    document.body.appendChild(root)
  }

  root.setAttribute(INTERACTIVE_OVERLAY_ROOT_ATTR, "true")

  return root
}

export function isInteractiveOverlayRoot(element: Element) {
  return (
    element.id === INTERACTIVE_OVERLAY_ROOT_ID ||
    element.matches(`[${INTERACTIVE_OVERLAY_ROOT_ATTR}='true']`)
  )
}
