import { triggerGestureHaptic } from "@/lib/haptics"

/** Hold duration before a mobile touch press opens the row menu. */
export const MOBILE_LONG_PRESS_MS = 450

/** Finger movement past this many px cancels long press so scrolling wins. */
export const MOBILE_LONG_PRESS_SLOP_PX = 10

/**
 * Grace window after finger lift to absorb the browser's synthetic `click`
 * without blocking a deliberate subsequent tap.
 */
const POST_RELEASE_CLICK_SUPPRESS_MS = 400

/**
 * Grace window after finger lift to absorb a trailing Android `contextmenu`
 * event from the same touch hold.
 */
const POST_RELEASE_CONTEXTMENU_SUPPRESS_MS = 300

export interface MobileLongPressTrigger {
  readonly x: number
  readonly y: number
  readonly returnFocusTo: HTMLElement | null
}

export type MobileLongPressOpen = (
  trigger: MouseEvent | MobileLongPressTrigger
) => void

export interface MobileLongPressRowHandlers {
  onPointerDown: (event: PointerEvent) => void
  onPointerMove: (event: PointerEvent) => void
  onPointerUp: (event: PointerEvent) => void
  onPointerCancel: (event: PointerEvent) => void
  onContextMenu: (event: MouseEvent) => void
  onKeyDown: (event: KeyboardEvent) => void
}

interface RowOptions {
  enabled?: () => boolean
  /** Rows without a separate desktop menu button need a direct shortcut. */
  desktopShiftF10?: boolean
}

export interface MobileLongPressController {
  rowHandlers: (
    open: MobileLongPressOpen,
    rowOptions?: RowOptions
  ) => MobileLongPressRowHandlers
  consumeSuppressedClick: (event: MouseEvent) => boolean
  dispose: () => void
}

interface ActivePress {
  pointerId: number
  startX: number
  startY: number
  lastX: number
  lastY: number
  target: HTMLElement
  open: MobileLongPressOpen
  timer: ReturnType<typeof setTimeout>
}

function isTouchLikePointer(pointerType: string): boolean {
  return pointerType === "touch" || pointerType === "pen"
}

function clearDomSelection(): void {
  if (typeof window === "undefined") return
  try {
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed) {
      selection.removeAllRanges()
    }
  } catch {
    // Ignore environments where Selection API is unavailable.
  }
}

/**
 * Shared touch/pen long-press controller for mobile list rows.
 *
 * Designed for both iOS Safari/PWA (which never fires `contextmenu` on touch
 * hold) and Android Chrome/PWA (which fires `contextmenu` ~500ms into a hold):
 * - Opens the app's context menu after `delayMs` when the finger stays within
 *   `slopPx`, triggers a `menu-open` haptic, and clears any stray text
 *   selection.
 * - Cancels immediately on scroll, drag past `slopPx`, multi-touch, or unmount.
 * - Suppresses the trailing `click` emitted when the finger lifts (even if the
 *   user holds for >1s after the menu opens) so releasing never opens the row.
 * - Swallows that trailing click too when it lands on the menu that opened under
 *   the finger, so lifting never picks a menu item.
 * - Suppresses Android's trailing native `contextmenu` in capture phase so it
 *   neither shows the browser menu nor causes ContextMenuProvider's window
 *   listener to close the menu we just opened.
 * - If an Android OEM fires `contextmenu` before `delayMs`, cancels the timer,
 *   opens once, and still suppresses the trailing `click` on finger release.
 */
export function createMobileLongPress(options: {
  enabled: () => boolean
  delayMs?: number
  slopPx?: number
}): MobileLongPressController {
  const delayMs = options.delayMs ?? MOBILE_LONG_PRESS_MS
  const slopPx = options.slopPx ?? MOBILE_LONG_PRESS_SLOP_PX

  let activePress: ActivePress | null = null
  let suppressedPointerId: number | null = null
  let suppressedClickTarget: HTMLElement | null = null
  let suppressedClickTimer: ReturnType<typeof setTimeout> | undefined
  let suppressContextMenuTarget: HTMLElement | null = null
  let suppressContextMenuTimer: ReturnType<typeof setTimeout> | undefined
  let scrollListenerAttached = false
  let releaseListenerAttached = false
  let contextMenuListenerAttached = false
  let strayClickListenersAttached = false

  const setLongPressingAttr = (target: HTMLElement, on: boolean): void => {
    if (on) target.setAttribute("data-long-pressing", "true")
    else target.removeAttribute("data-long-pressing")
  }

  const detachScrollListener = (): void => {
    if (!scrollListenerAttached || typeof window === "undefined") return
    scrollListenerAttached = false
    window.removeEventListener("scroll", onWindowScroll, true)
  }

  const detachReleaseListener = (): void => {
    if (!releaseListenerAttached || typeof window === "undefined") return
    releaseListenerAttached = false
    window.removeEventListener("pointerup", onWindowPointerRelease, true)
    window.removeEventListener("pointercancel", onWindowPointerRelease, true)
  }

  const detachStrayClickListeners = (): void => {
    if (!strayClickListenersAttached || typeof window === "undefined") return
    strayClickListenersAttached = false
    window.removeEventListener("click", onWindowClick, true)
    window.removeEventListener("pointerdown", onWindowPointerDown, true)
  }

  // The menu can open right under the finger. The click that follows the lift
  // then lands on a menu item instead of the row, and would run it.
  const onWindowClick = (event: MouseEvent): void => {
    const held = suppressedClickTarget
    if (!held) return
    if (event.target instanceof Node && held.contains(event.target)) return
    // Assistive tech and keyboards click without a pointer; let those through.
    if (event.detail === 0) return
    event.preventDefault()
    event.stopImmediatePropagation()
    clearClickSuppression()
  }

  // A new press after the lift is deliberate, wherever it lands.
  const onWindowPointerDown = (): void => {
    if (suppressedPointerId === null) clearClickSuppression()
  }

  const clearContextMenuSuppression = (): void => {
    if (suppressContextMenuTimer !== undefined) {
      clearTimeout(suppressContextMenuTimer)
      suppressContextMenuTimer = undefined
    }
    suppressContextMenuTarget = null
    if (contextMenuListenerAttached && typeof window !== "undefined") {
      contextMenuListenerAttached = false
      window.removeEventListener("contextmenu", onWindowContextMenu, true)
    }
  }

  const clearClickSuppression = (): void => {
    if (suppressedClickTimer !== undefined) {
      clearTimeout(suppressedClickTimer)
      suppressedClickTimer = undefined
    }
    suppressedClickTarget = null
    suppressedPointerId = null
    detachReleaseListener()
    detachStrayClickListeners()
  }

  const cancelActivePress = (): void => {
    const current = activePress
    if (!current) return
    activePress = null
    clearTimeout(current.timer)
    setLongPressingAttr(current.target, false)
    detachScrollListener()
  }

  const onWindowScroll = (): void => {
    cancelActivePress()
  }

  const onWindowContextMenu = (event: MouseEvent): void => {
    const target = suppressContextMenuTarget
    if (!target) {
      clearContextMenuSuppression()
      return
    }
    const eventTarget = event.target
    if (eventTarget instanceof Node && target.contains(eventTarget)) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }

  const schedulePostReleaseCleanup = (): void => {
    suppressedPointerId = null
    detachReleaseListener()
    if (suppressedClickTarget) {
      if (suppressedClickTimer !== undefined) {
        clearTimeout(suppressedClickTimer)
      }
      suppressedClickTimer = setTimeout(() => {
        clearClickSuppression()
      }, POST_RELEASE_CLICK_SUPPRESS_MS)
    }
    if (suppressContextMenuTarget) {
      if (suppressContextMenuTimer !== undefined) {
        clearTimeout(suppressContextMenuTimer)
      }
      suppressContextMenuTimer = setTimeout(() => {
        clearContextMenuSuppression()
      }, POST_RELEASE_CONTEXTMENU_SUPPRESS_MS)
    }
  }

  const onWindowPointerRelease = (event: PointerEvent): void => {
    if (
      suppressedPointerId !== null &&
      event.pointerId === suppressedPointerId
    ) {
      schedulePostReleaseCleanup()
    }
  }

  const armPostLongPressGuards = (
    target: HTMLElement,
    pointerId: number | null,
    suppressTrailingContextMenu: boolean
  ): void => {
    clearClickSuppression()
    suppressedClickTarget = target
    suppressedPointerId = pointerId
    if (typeof window !== "undefined") {
      strayClickListenersAttached = true
      window.addEventListener("click", onWindowClick, true)
      window.addEventListener("pointerdown", onWindowPointerDown, true)
    }

    if (suppressTrailingContextMenu) {
      clearContextMenuSuppression()
      suppressContextMenuTarget = target
      if (typeof window !== "undefined" && !contextMenuListenerAttached) {
        contextMenuListenerAttached = true
        window.addEventListener("contextmenu", onWindowContextMenu, true)
      }
    }

    if (pointerId !== null && typeof window !== "undefined") {
      if (!releaseListenerAttached) {
        releaseListenerAttached = true
        window.addEventListener("pointerup", onWindowPointerRelease, true)
        window.addEventListener("pointercancel", onWindowPointerRelease, true)
      }
    } else {
      schedulePostReleaseCleanup()
    }
  }

  const rowHandlers = (
    open: MobileLongPressOpen,
    rowOptions?: RowOptions
  ): MobileLongPressRowHandlers => {
    const isRowEnabled = (): boolean =>
      rowOptions?.enabled ? rowOptions.enabled() : true
    return {
      onPointerDown: (event: PointerEvent) => {
        // Any new pointer press starts fresh so prior post-long-press guards
        // never interfere with the next deliberate tap or desktop right-click.
        if (suppressedPointerId === null) {
          clearClickSuppression()
          clearContextMenuSuppression()
        }
        if (!options.enabled()) return
        if (!isTouchLikePointer(event.pointerType)) return
        if (!event.isPrimary) {
          cancelActivePress()
          return
        }
        if (!(event.currentTarget instanceof HTMLElement)) return
        const target = event.currentTarget
        cancelActivePress()
        if (!isRowEnabled()) return

        const pointerId = event.pointerId
        const startX = event.clientX
        const startY = event.clientY
        setLongPressingAttr(target, true)

        const timer = setTimeout(() => {
          const current = activePress
          if (!current || current.pointerId !== pointerId) return
          cancelActivePress()
          if (
            !options.enabled() ||
            !isRowEnabled() ||
            !current.target.isConnected
          )
            return
          clearDomSelection()
          triggerGestureHaptic("menu-open")
          armPostLongPressGuards(current.target, current.pointerId, true)
          current.open({
            x: current.lastX,
            y: current.lastY,
            returnFocusTo: current.target,
          })
        }, delayMs)

        activePress = {
          pointerId,
          startX,
          startY,
          lastX: startX,
          lastY: startY,
          target,
          open,
          timer,
        }

        if (typeof window !== "undefined" && !scrollListenerAttached) {
          scrollListenerAttached = true
          window.addEventListener("scroll", onWindowScroll, {
            capture: true,
            passive: true,
          })
        }
      },

      onPointerMove: (event: PointerEvent) => {
        const current = activePress
        if (!current || event.pointerId !== current.pointerId) return
        current.lastX = event.clientX
        current.lastY = event.clientY
        if (
          Math.hypot(
            event.clientX - current.startX,
            event.clientY - current.startY
          ) > slopPx
        ) {
          cancelActivePress()
        }
      },

      onPointerUp: (event: PointerEvent) => {
        if (activePress?.pointerId === event.pointerId) {
          cancelActivePress()
        }
        if (
          suppressedPointerId !== null &&
          event.pointerId === suppressedPointerId
        ) {
          schedulePostReleaseCleanup()
        }
      },

      onPointerCancel: (event: PointerEvent) => {
        if (activePress?.pointerId === event.pointerId) {
          cancelActivePress()
        }
        if (
          suppressedPointerId !== null &&
          event.pointerId === suppressedPointerId
        ) {
          schedulePostReleaseCleanup()
        }
      },

      onContextMenu: (event: MouseEvent) => {
        if (!isRowEnabled()) {
          event.preventDefault()
          cancelActivePress()
          return
        }
        const target =
          event.currentTarget instanceof HTMLElement
            ? event.currentTarget
            : null
        if (
          suppressContextMenuTarget &&
          target &&
          suppressContextMenuTarget === target
        ) {
          event.preventDefault()
          event.stopPropagation()
          return
        }
        const inFlight = activePress
        if (inFlight) {
          cancelActivePress()
        }
        if (options.enabled() && inFlight && target) {
          clearDomSelection()
          triggerGestureHaptic("menu-open")
          armPostLongPressGuards(target, inFlight.pointerId, false)
        }
        open(event)
      },

      onKeyDown: (event: KeyboardEvent) => {
        const desktopShortcut =
          rowOptions?.desktopShiftF10 && event.key === "F10"
        if ((!options.enabled() && !desktopShortcut) || !isRowEnabled()) return
        const isContextKey =
          event.key === "ContextMenu" ||
          (event.key === "F10" &&
            event.shiftKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey)
        if (!isContextKey || event.repeat) return
        const target =
          event.currentTarget instanceof HTMLElement
            ? event.currentTarget
            : null
        if (!target) return
        event.preventDefault()
        event.stopPropagation()
        cancelActivePress()
        const rect = target.getBoundingClientRect()
        open({
          x: Math.round(rect.left + rect.width / 2),
          y: Math.round(rect.bottom),
          returnFocusTo: target,
        })
      },
    }
  }

  const consumeSuppressedClick = (event: MouseEvent): boolean => {
    const suppressed = suppressedClickTarget
    if (!suppressed) return false
    const current = event.currentTarget
    const eventTarget = event.target
    const matches =
      current === suppressed ||
      (eventTarget instanceof Node && suppressed.contains(eventTarget))
    if (!matches) return false
    event.preventDefault()
    event.stopPropagation()
    if (suppressedPointerId === null) {
      clearClickSuppression()
    } else {
      suppressedClickTarget = null
    }
    return true
  }

  const dispose = (): void => {
    cancelActivePress()
    clearClickSuppression()
    clearContextMenuSuppression()
  }

  return {
    rowHandlers,
    consumeSuppressedClick,
    dispose,
  }
}
