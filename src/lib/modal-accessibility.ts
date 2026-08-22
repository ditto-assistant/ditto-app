import { isInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"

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
let pendingFocusRestoreTimer: number | null = null
let pendingFocusRestoreToken = 0

// Scroll positions of nested scrollable elements inside background roots.
// Browsers reset scrollTop on scrollable children when an ancestor becomes
// inert; we capture before isolating and restore after releasing.

interface ActivateModalFocusTrapOptions {
  initialFocusTarget?: HTMLElement | null
  modalElement: HTMLElement
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}

function getActiveElementForFocusRestore() {
  const activeElement = document.activeElement

  if (!(activeElement instanceof HTMLElement)) return null
  if (
    activeElement === document.body ||
    activeElement === document.documentElement
  ) {
    return null
  }

  return activeElement
}

function isModalPortalContainer(element: Element) {
  return (
    element.id === "modal-root" ||
    element.matches("[data-modal-root='true']") ||
    element.querySelector("[data-modal-root='true']") !== null
  )
}

function getBackgroundElements() {
  return Array.from(document.body.children).filter((element) => {
    return (
      !isModalPortalContainer(element) &&
      !isInteractiveOverlayRoot(element) &&
      element.tagName !== "SCRIPT"
    )
  })
}

// Elements whose scrollTop we need to restore after removing inert.
let scrollSnapshot: { element: HTMLElement; scrollTop: number }[] = []

function captureScrollPositions(root: HTMLElement) {
  const scrollables = root.querySelectorAll<HTMLElement>(
    "[class*='scroll'], [class*='overflow']"
  )
  for (const el of scrollables) {
    if (el.scrollTop > 0) {
      scrollSnapshot.push({ element: el, scrollTop: el.scrollTop })
    }
  }
}

function restoreScrollPositions() {
  const snapshots = scrollSnapshot
  scrollSnapshot = []
  let attempts = 0

  const restore = () => {
    for (const { element, scrollTop } of snapshots) {
      if (element.isConnected && element.scrollTop < scrollTop) {
        element.scrollTop = scrollTop
      }
    }

    attempts += 1
    if (attempts < 8) {
      requestAnimationFrame(restore)
    }
  }

  restore()
}

function applyBackgroundIsolation() {
  scrollSnapshot = []

  for (const element of getBackgroundElements()) {
    captureScrollPositions(element as HTMLElement)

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

function isElementVisibleForFocus(element: HTMLElement) {
  if (element === document.body || element === document.documentElement) {
    return false
  }
  if (!element.isConnected) return false
  if (element.closest("[aria-hidden='true'], [inert]")) return false

  const style = window.getComputedStyle(element)
  if (style.display === "none" || style.visibility === "hidden") return false

  const rect = element.getBoundingClientRect()
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < window.innerHeight &&
    rect.left < window.innerWidth
  )
}

function getDefaultReturnFocusTarget() {
  const fallback = document.querySelector<HTMLElement>(
    "[data-modal-return-focus-default='true']"
  )

  return fallback && isElementVisibleForFocus(fallback) ? fallback : null
}

function getActiveModalRoots() {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-modal-root='true']")
  ).filter(
    (element) =>
      element.isConnected && element.getAttribute("aria-hidden") !== "true"
  )
}

export function hasActiveModalRoot() {
  return getActiveModalRoots().length > 0
}

function getModalZIndex(element: HTMLElement) {
  return Number(element.dataset.modalZIndex || 0)
}

function getEventModalRoot(event: KeyboardEvent) {
  const target = event.target
  if (!(target instanceof Element)) return null

  return target.closest<HTMLElement>("[data-modal-root='true']")
}

function isKeyboardEventOwnedByStackedModal(
  event: KeyboardEvent,
  modalElement: HTMLElement
) {
  const eventModalRoot = getEventModalRoot(event)
  if (!eventModalRoot || eventModalRoot === modalElement) return false

  return getModalZIndex(eventModalRoot) >= getModalZIndex(modalElement)
}

function canRestoreFocusToTarget(target: HTMLElement) {
  const activeModalRoots = getActiveModalRoots()

  if (activeModalRoots.length === 0) return true

  return activeModalRoots.some((modalRoot) => modalRoot.contains(target))
}

export function restoreFocusAfterModalClose(
  target: HTMLElement | null | undefined
) {
  if (!target) return

  pendingFocusRestoreToken += 1
  const currentToken = pendingFocusRestoreToken
  let attempts = 0

  if (pendingFocusRestoreTimer !== null) {
    window.clearTimeout(pendingFocusRestoreTimer)
    pendingFocusRestoreTimer = null
  }

  const tryRestoreFocus = () => {
    if (currentToken !== pendingFocusRestoreToken) return
    if (typeof document === "undefined" || typeof window === "undefined") {
      pendingFocusRestoreTimer = null
      return
    }
    if (!target.isConnected) return

    if (isElementVisibleForFocus(target) && canRestoreFocusToTarget(target)) {
      pendingFocusRestoreTimer = null
      if (document.activeElement !== target) {
        target.focus({ preventScroll: true })
      }
      return
    }

    if (attempts >= 12) {
      pendingFocusRestoreTimer = null
      return
    }

    attempts += 1
    pendingFocusRestoreTimer = window.setTimeout(tryRestoreFocus, 16)
  }

  pendingFocusRestoreTimer = window.setTimeout(tryRestoreFocus, 0)
}

function getFocusableElements(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  ).filter(isFocusable)
}

function isTopmostModalElement(element: HTMLElement) {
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
  returnFocusTo,
}: ActivateModalFocusTrapOptions) {
  const previouslyFocusedElement = getActiveElementForFocusRestore()
  const releaseBackgroundLock = lockAppRootForModal()

  queueMicrotask(() => {
    const preferredFocusTarget =
      initialFocusTarget && isElementVisibleForFocus(initialFocusTarget)
        ? initialFocusTarget
        : null
    const fallbackFocusTarget =
      preferredFocusTarget ||
      getFocusableElements(modalElement)[0] ||
      modalElement

    fallbackFocusTarget.focus()
  })

  const handleKeyDown = (event: KeyboardEvent) => {
    if (isKeyboardEventOwnedByStackedModal(event, modalElement)) return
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
    const preferredReturnFocusTarget =
      returnFocusTo && isElementVisibleForFocus(returnFocusTo)
        ? returnFocusTo
        : null
    const previousReturnFocusTarget =
      previouslyFocusedElement &&
      isElementVisibleForFocus(previouslyFocusedElement)
        ? previouslyFocusedElement
        : null
    const returnFocusTarget =
      preferredReturnFocusTarget ||
      previousReturnFocusTarget ||
      getDefaultReturnFocusTarget()

    if (returnFocusTarget) {
      restoreFocusAfterModalClose(returnFocusTarget)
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
          if (isModalPortalContainer(node)) continue
          if (isInteractiveOverlayRoot(node)) continue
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

      restoreScrollPositions()

      return
    }

    body.setAttribute(APP_ROOT_LOCK_ATTR, String(nextCount))
  }
}
