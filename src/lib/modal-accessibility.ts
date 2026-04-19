const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",")

const APP_ROOT_LOCK_ATTR = "data-modal-root-lock-count"
const PREV_ARIA_HIDDEN_ATTR = "data-modal-prev-aria-hidden"
const PREV_INERT_ATTR = "data-modal-prev-inert"

let backgroundObserver: MutationObserver | null = null

interface ActivateModalFocusTrapOptions {
  initialFocusTarget?: HTMLElement | null
  modalElement: HTMLElement
  onClose: () => void
}

function getBackgroundElements() {
  const modalRoot = document.getElementById("modal-root")

  return Array.from(document.body.children).filter((element) => {
    return element !== modalRoot && element.tagName !== "SCRIPT"
  })
}

function applyBackgroundIsolation() {
  for (const element of getBackgroundElements()) {
    const inertElement = element as HTMLElement & { inert?: boolean }

    if (!element.hasAttribute(PREV_ARIA_HIDDEN_ATTR)) {
      element.setAttribute(
        PREV_ARIA_HIDDEN_ATTR,
        element.getAttribute("aria-hidden") ?? "__unset__"
      )
    }

    if (!element.hasAttribute(PREV_INERT_ATTR)) {
      element.setAttribute(
        PREV_INERT_ATTR,
        inertElement.inert ? "true" : "false"
      )
    }

    element.setAttribute("aria-hidden", "true")
    inertElement.inert = true
  }
}

function isFocusable(element: HTMLElement) {
  const style = window.getComputedStyle(element)
  return (
    element.getAttribute("aria-hidden") !== "true" &&
    style.display !== "none" &&
    style.visibility !== "hidden"
  )
}

export function getFocusableElements(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  ).filter(isFocusable)
}

export function isTopmostModalElement(element: HTMLElement) {
  // Guard: if the element has been detached from the DOM (e.g. during async
  // Portal teardown), bail out immediately so we never try to focus a
  // disconnected node, which can freeze the browser.
  if (!element.isConnected) return false

  const modalElements = Array.from(
    document.querySelectorAll<HTMLElement>("[data-modal-root='true']")
  )

  if (modalElements.length === 0) return true

  const topmostElement = modalElements.reduce((topmost, current) => {
    const topmostZIndex = Number(topmost.dataset.modalZIndex || 0)
    const currentZIndex = Number(current.dataset.modalZIndex || 0)
    return currentZIndex >= topmostZIndex ? current : topmost
  })

  return topmostElement === element
}

export function activateModalFocusTrap({
  initialFocusTarget,
  modalElement,
  onClose,
}: ActivateModalFocusTrapOptions) {
  const releaseBackgroundLock = lockAppRootForModal()
  const previouslyFocusedElement =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null

  queueMicrotask(() => {
    const preferredFocusTarget =
      initialFocusTarget && initialFocusTarget.isConnected
        ? initialFocusTarget
        : null
    const fallbackFocusTarget =
      preferredFocusTarget ||
      getFocusableElements(modalElement)[0] ||
      modalElement

    fallbackFocusTarget.focus()
  })

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!isTopmostModalElement(modalElement)) return

    if (event.key === "Escape") {
      event.preventDefault()
      onClose()
      return
    }

    if (event.key !== "Tab") return

    const focusableElements = getFocusableElements(modalElement)
    if (focusableElements.length === 0) {
      event.preventDefault()
      modalElement.focus()
      return
    }

    const firstElement = focusableElements[0]
    const lastElement = focusableElements[focusableElements.length - 1]
    const activeElement = document.activeElement

    if (event.shiftKey) {
      if (activeElement === firstElement || activeElement === modalElement) {
        event.preventDefault()
        lastElement.focus()
      }
      return
    }

    if (activeElement === lastElement) {
      event.preventDefault()
      firstElement.focus()
    }
  }

  window.addEventListener("keydown", handleKeyDown)

  return () => {
    window.removeEventListener("keydown", handleKeyDown)
    releaseBackgroundLock()
    if (previouslyFocusedElement?.isConnected) {
      queueMicrotask(() => previouslyFocusedElement.focus())
    }
  }
}

export function lockAppRootForModal() {
  const body = document.body

  const currentCount = Number(body.getAttribute(APP_ROOT_LOCK_ATTR) || "0")

  if (currentCount === 0) {
    applyBackgroundIsolation()

    backgroundObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (!(node instanceof HTMLElement)) continue
          if (node === document.getElementById("modal-root")) continue
          if (node.tagName === "SCRIPT") continue
          const inertNode = node as HTMLElement & { inert?: boolean }
          if (!node.hasAttribute(PREV_ARIA_HIDDEN_ATTR)) {
            node.setAttribute(
              PREV_ARIA_HIDDEN_ATTR,
              node.getAttribute("aria-hidden") ?? "__unset__"
            )
          }
          if (!node.hasAttribute(PREV_INERT_ATTR)) {
            node.setAttribute(
              PREV_INERT_ATTR,
              inertNode.inert ? "true" : "false"
            )
          }
          node.setAttribute("aria-hidden", "true")
          inertNode.inert = true
        }
      }
    })

    backgroundObserver.observe(document.body, { childList: true })
  }

  body.setAttribute(APP_ROOT_LOCK_ATTR, String(currentCount + 1))

  return () => {
    const nextCount = Math.max(
      0,
      Number(body.getAttribute(APP_ROOT_LOCK_ATTR) || "0") - 1
    )

    if (nextCount === 0) {
      body.removeAttribute(APP_ROOT_LOCK_ATTR)
      backgroundObserver?.disconnect()
      backgroundObserver = null

      for (const element of getBackgroundElements()) {
        const inertElement = element as HTMLElement & { inert?: boolean }
        const previousAriaHidden = element.getAttribute(PREV_ARIA_HIDDEN_ATTR)
        const previousInert = element.getAttribute(PREV_INERT_ATTR)

        if (previousAriaHidden === "__unset__") {
          element.removeAttribute("aria-hidden")
        } else if (previousAriaHidden !== null) {
          element.setAttribute("aria-hidden", previousAriaHidden)
        }

        inertElement.inert = previousInert === "true"
        element.removeAttribute(PREV_ARIA_HIDDEN_ATTR)
        element.removeAttribute(PREV_INERT_ATTR)
      }

      return
    }

    body.setAttribute(APP_ROOT_LOCK_ATTR, String(nextCount))
  }
}
