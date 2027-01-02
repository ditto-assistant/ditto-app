import { ariaHideOutside } from "@/lib/ariaHideOutside"
import { afterNextPaint } from "@/lib/deferredOpen"
import { isInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { CHAT_SCROLL_SELECTOR } from "@/lib/chat/scrollController"
import { isComposingKey } from "./isComposingKey"

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",")

const SCROLLABLE_CLASS_SELECTOR = [
  "[class*='scroll']",
  "[class*='overflow-y-auto']",
  "[class*='overflow-auto']",
  "[class*='overflow-y-scroll']",
  "[class*='overflow-scroll']",
  "[class*='overflow-x-auto']",
].join(", ")

const APP_ROOT_LOCK_ATTR = "data-modal-root-lock-count"
const PREV_INERT_ATTR = "data-modal-prev-inert"

let backgroundObserver: MutationObserver | null = null
let pendingFocusRestoreTimer: number | null = null
let pendingFocusRestoreToken = 0
let pendingFocusRestoreExplicit = false
const activeTrapRoots = new WeakSet<HTMLElement>()
const isolatedBackgroundRoots = new Map<HTMLElement, () => void>()

// Scroll positions of nested scrollable elements inside background roots.
// Browsers reset scrollTop on scrollable children when an ancestor becomes
// inert; we capture before isolating and restore after releasing.

interface ActivateModalFocusTrapOptions {
  /** Honor `initialFocusTarget` while an entrance animation holds it offscreen. */
  allowOffscreenInitialFocus?: boolean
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

/** The control that is opening a dialog; for a menu item, its menu's trigger. */
export function captureDialogOpener(): HTMLElement | null {
  if (typeof document === "undefined") return null
  const active = document.activeElement
  const menuTriggerId = active
    ?.closest("[role=menu]")
    ?.getAttribute("aria-labelledby")
  const opener =
    (menuTriggerId && document.getElementById(menuTriggerId)) || active
  if (
    opener instanceof HTMLElement &&
    opener !== document.body &&
    opener !== document.documentElement
  ) {
    return opener
  }
  return null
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
    SCROLLABLE_CLASS_SELECTOR
  )
  for (const el of scrollables) {
    // The chat feed has one scroll writer (scrollController.ts) and keeps its
    // own position under a modal; restoring it here would be a second writer.
    if (el.matches(CHAT_SCROLL_SELECTOR)) continue
    if (el.scrollTop > 0) {
      scrollSnapshot.push({ element: el, scrollTop: el.scrollTop })
    }
  }
}

let followedTarget: (() => HTMLElement | null | undefined) | null = null

/**
 * Call right before closing a dialog that moved its opener elsewhere in a list,
 * such as a renamed file. Once the target has focus and is out of view, the
 * list scrolls to it instead of back to where it was when the dialog opened.
 */
export function followFocusAfterModalClose(
  resolveTarget: () => HTMLElement | null | undefined
): void {
  followedTarget = resolveTarget
}

/** Scrolls to the followed target if it has focus outside the visible part. */
function scrolledToFollowed(
  scroller: HTMLElement,
  target: HTMLElement | null | undefined
): boolean {
  if (
    !target ||
    target !== document.activeElement ||
    !scroller.contains(target)
  )
    return false
  const view = scroller.getBoundingClientRect()
  const { top, bottom } = target.getBoundingClientRect()
  if (top >= view.top && bottom <= view.bottom) return false
  target.scrollIntoView({ block: "center" })
  return true
}

function restoreScrollPositions() {
  let snapshots = scrollSnapshot
  scrollSnapshot = []
  const follow = followedTarget
  followedTarget = null
  let attempts = 0

  const restore = () => {
    for (const { element, scrollTop } of snapshots) {
      if (element.isConnected && element.scrollTop < scrollTop) {
        element.scrollTop = scrollTop
      }
    }
    if (follow) {
      const target = follow()
      snapshots = snapshots.filter(
        ({ element }) => !scrolledToFollowed(element, target)
      )
    }

    attempts += 1
    if (attempts < 8) {
      requestAnimationFrame(restore)
    }
  }

  restore()
}

function isolateBackgroundRoot(element: HTMLElement) {
  if (isolatedBackgroundRoots.has(element)) return
  captureScrollPositions(element)
  element.setAttribute(PREV_INERT_ATTR, element.inert ? "true" : "false")
  // Share refcounted ARIA ownership with focusedDocument's isolation so either
  // can release first. Scope to this root so late interactive overlay portals
  // stay excluded.
  isolatedBackgroundRoots.set(element, ariaHideOutside([], element))
  element.inert = true
}

function applyBackgroundIsolation() {
  scrollSnapshot = []
  followedTarget = null
  for (const element of getBackgroundElements()) {
    isolateBackgroundRoot(element as HTMLElement)
  }
}

function isFocusable(element: HTMLElement) {
  if (element.getAttribute("aria-hidden") === "true") return false
  const style = window.getComputedStyle(element)
  return style.display !== "none" && style.visibility !== "hidden"
}

function isElementVisibleForFocus(
  element: HTMLElement,
  allowOffscreen = false
) {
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
    (allowOffscreen ||
      (rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < window.innerHeight &&
        rect.left < window.innerWidth))
  )
}

/**
 * The page's declared fallback focus target for a dialog whose opener is
 * gone, e.g. a menu that closed itself as its dialog opened (DITTO-3830).
 * Several layouts can declare one, so take the first a person can see. A
 * dialog that is still closing leaves the background inert for a moment,
 * so when none is focusable yet, take the first one that is laid out;
 * `restoreFocusAfterModalClose` retries it once the inert is lifted.
 */
export function getModalReturnFocusDefault(): HTMLElement | null {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(
      "[data-modal-return-focus-default='true']"
    )
  )
  return (
    candidates.find((candidate) => isElementVisibleForFocus(candidate)) ??
    candidates.find((candidate) => isElementLaidOut(candidate)) ??
    null
  )
}

function isElementLaidOut(element: HTMLElement) {
  if (!element.isConnected) return false
  const style = window.getComputedStyle(element)
  if (style.display === "none" || style.visibility === "hidden") return false
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

function getActiveModalRoots() {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-modal-root='true']")
  ).filter(
    (element) =>
      element.isConnected &&
      element.getAttribute("aria-hidden") !== "true" &&
      !element.hidden &&
      !element.inert
  )
}

/** `above`: count only modals stacked over this one. */
export function hasActiveModalRoot(above?: HTMLElement) {
  const roots = getActiveModalRoots()
  if (above?.dataset.modalRoot !== "true") return roots.length > 0
  return roots.some(
    (root) => root !== above && getModalZIndex(root) >= getModalZIndex(above)
  )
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

export function cancelPendingModalFocusRestore() {
  pendingFocusRestoreToken += 1
  pendingFocusRestoreExplicit = false
  if (pendingFocusRestoreTimer !== null) {
    window.clearTimeout(pendingFocusRestoreTimer)
    pendingFocusRestoreTimer = null
  }
}

function isUnownedFocus(
  active: Element | null,
  closingRoot: HTMLElement | null | undefined,
  initialActive: Element | null
) {
  if (
    !active ||
    active === document.body ||
    active === document.documentElement ||
    !active.isConnected
  ) {
    return true
  }
  if (closingRoot?.contains(active)) return true
  if (
    active instanceof HTMLElement &&
    active.closest("[aria-hidden='true'], [inert], [hidden]")
  ) {
    return true
  }
  return closingRoot ? false : active === initialActive
}

function scheduleModalFocusRestore(
  resolveTarget: () => HTMLElement | null | undefined,
  explicit: boolean,
  closingRoot?: HTMLElement | null
) {
  // Never let a focus trap's automatic cleanup clobber an explicit
  // restoreFocusAfterModalClose() call that the modal's owner just scheduled.
  if (
    !explicit &&
    pendingFocusRestoreTimer !== null &&
    pendingFocusRestoreExplicit
  ) {
    return
  }
  pendingFocusRestoreToken += 1
  pendingFocusRestoreExplicit = explicit
  const currentToken = pendingFocusRestoreToken
  const initialActive =
    typeof document !== "undefined" ? document.activeElement : null
  let attempts = 0

  if (pendingFocusRestoreTimer !== null) {
    window.clearTimeout(pendingFocusRestoreTimer)
    pendingFocusRestoreTimer = null
  }

  const tryRestoreFocus = () => {
    if (currentToken !== pendingFocusRestoreToken) return
    if (typeof document === "undefined" || typeof window === "undefined") {
      pendingFocusRestoreTimer = null
      pendingFocusRestoreExplicit = false
      return
    }
    if (
      !explicit &&
      !isUnownedFocus(document.activeElement, closingRoot, initialActive)
    ) {
      pendingFocusRestoreTimer = null
      pendingFocusRestoreExplicit = false
      return
    }
    const target = resolveTarget()
    if (!target || !target.isConnected) {
      pendingFocusRestoreTimer = null
      pendingFocusRestoreExplicit = false
      return
    }

    if (isElementVisibleForFocus(target) && canRestoreFocusToTarget(target)) {
      pendingFocusRestoreTimer = null
      pendingFocusRestoreExplicit = false
      if (document.activeElement !== target) {
        target.focus({ preventScroll: true })
      }
      return
    }

    if (attempts >= 12) {
      pendingFocusRestoreTimer = null
      pendingFocusRestoreExplicit = false
      return
    }

    attempts += 1
    pendingFocusRestoreTimer = window.setTimeout(tryRestoreFocus, 16)
  }

  pendingFocusRestoreTimer = window.setTimeout(tryRestoreFocus, 0)
}

export function restoreFocusAfterModalClose(
  target: HTMLElement | null | undefined,
  options?: { explicit?: boolean; closingRoot?: HTMLElement | null }
) {
  if (!target) return
  scheduleModalFocusRestore(
    () => target,
    options?.explicit ?? true,
    options?.closingRoot
  )
}

function getFocusableElements(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  ).filter(isFocusable)
}

function findFirstFocusableElement(container: HTMLElement): HTMLElement | null {
  const candidates = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  for (const element of candidates) {
    if (isFocusable(element)) return element
  }
  return null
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
  allowOffscreenInitialFocus = false,
  initialFocusTarget,
  modalElement,
  onClose,
  returnFocusTo,
}: ActivateModalFocusTrapOptions) {
  activeTrapRoots.add(modalElement)
  const previouslyFocusedElement = getActiveElementForFocusRestore()
  let released = false
  let releaseBackgroundLock: (() => void) | null = null
  // Defer setting inert/aria-hidden on #root until after the modal paints its
  // first frame so opening a modal does not force a full-document style recalc
  // before the user sees the dialog. The keydown trap and modal backdrop block
  // interaction outside the modal immediately from frame 0.
  const cancelBackgroundLock = afterNextPaint(() => {
    if (released) return
    releaseBackgroundLock = lockAppRootForModal()
  })

  queueMicrotask(() => {
    if (released || !modalElement.isConnected) return
    const preferredFocusTarget =
      initialFocusTarget &&
      // A dialog can begin its entrance animation just outside the viewport.
      // Honor an explicit container target instead of selecting its first action.
      isElementVisibleForFocus(
        initialFocusTarget,
        allowOffscreenInitialFocus || initialFocusTarget === modalElement
      )
        ? initialFocusTarget
        : null
    const fallbackFocusTarget =
      preferredFocusTarget ||
      findFirstFocusableElement(modalElement) ||
      modalElement

    fallbackFocusTarget.focus()
  })

  const handleKeyDown = (event: KeyboardEvent) => {
    // A portaled child menu owns the Escape/Tab event it already handled.
    if (event.defaultPrevented) return
    if (isKeyboardEventOwnedByStackedModal(event, modalElement)) return
    if (!isTopmostModalElement(modalElement)) return

    if (event.key === "Escape") {
      // Let the input method dismiss its candidate list first.
      if (isComposingKey(event)) return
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

    if (activeElement === modalElement || activeElement === lastElement) {
      event.preventDefault()
      firstElement.focus()
    }
  }

  window.addEventListener("keydown", handleKeyDown)

  return () => {
    released = true
    activeTrapRoots.delete(modalElement)
    window.removeEventListener("keydown", handleKeyDown)
    cancelBackgroundLock()
    releaseBackgroundLock?.()
    releaseBackgroundLock = null

    // Resolve the return-focus target lazily inside the deferred restore task
    // so tearing down a modal never forces a synchronous style/layout flush
    // immediately after lifting inert on #root.
    scheduleModalFocusRestore(
      () => {
        // A suspended drawer can resume before its old cleanup runs.
        // Its new trap owns focus until that trap closes.
        if (activeTrapRoots.has(modalElement)) return null
        if (returnFocusTo && isElementVisibleForFocus(returnFocusTo)) {
          return returnFocusTo
        }
        if (
          previouslyFocusedElement &&
          isElementVisibleForFocus(previouslyFocusedElement)
        ) {
          return previouslyFocusedElement
        }
        return getModalReturnFocusDefault()
      },
      false,
      modalElement
    )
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
          isolateBackgroundRoot(node)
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

      for (const [element, releaseAriaIsolation] of isolatedBackgroundRoots) {
        const previousInert = element.getAttribute(PREV_INERT_ATTR)
        releaseAriaIsolation()
        element.inert = previousInert === "true"
        element.removeAttribute(PREV_INERT_ATTR)
      }
      isolatedBackgroundRoots.clear()

      restoreScrollPositions()

      return
    }

    body.setAttribute(APP_ROOT_LOCK_ATTR, String(nextCount))
  }
}
