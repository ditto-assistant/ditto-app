export interface ScrollResetGuard {
  dispose: () => void
  remember: (scrollTop?: number) => void
  reset: (scrollTop?: number) => void
}

interface ScrollResetGuardOptions {
  topTolerancePx?: number
  userInputGraceMs?: number
  restoreFrames?: number
  restoreWindowFrames?: number
  /**
   * Fires whenever the guard's remembered non-top position changes — real user
   * scrolls, `remember`/`reset` calls, and intentional scroll-to-top clears
   * (which report 0). Programmatic resets the guard reverts do NOT fire, so
   * this is a user-intent-filtered feed suitable for persisting positions.
   */
  onMemoryChange?: (scrollTop: number) => void
}

const DEFAULT_TOP_TOLERANCE_PX = 2
const DEFAULT_USER_INPUT_GRACE_MS = 700
const DEFAULT_RESTORE_FRAMES = 2
const DEFAULT_RESTORE_WINDOW_FRAMES = 30
const SCROLL_RESET_GUARD_SELECTOR = "[data-scroll-reset-guard]"
const SCROLL_KEYS = new Set([
  " ",
  "ArrowDown",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
])

// The guard installed on each element, so a page inside a guarded scroller
// can say "this is a new page, start at the top" (scrollPageToTop).
const guardsByElement = new WeakMap<HTMLElement, ScrollResetGuard>()

/**
 * Start the page `from` sits in at the top: every scrolled ancestor (and
 * `from` itself) goes to 0, and each one's reset guard is told this is
 * intended, so it does not "restore" the old position once taller content
 * mounts. For page changes inside a surface (a list → an item → back); plain
 * `scrollTo({ top: 0 })` on an inner element misses the real scroller, and a
 * guard would undo it on the outer one.
 */
export function scrollPageToTop(from: Element | null | undefined): void {
  for (let el = from; el; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue
    guardsByElement.get(el)?.reset(0)
    if (el.scrollTop > 0) el.scrollTop = 0
  }
}

/**
 * Moves a guarded scroller to `top` on purpose (a search result, a jump
 * link): its reset guard takes the new position as the reader's, so landing
 * at the very top is not "restored" back to where they were. Instant, because
 * a smooth scroll's intermediate positions would be remembered along the way.
 */
export function scrollGuardedTo(element: HTMLElement, top: number): void {
  const target = Math.max(0, Math.round(top))
  guardsByElement.get(element)?.reset(target)
  element.scrollTop = target
}

const now = () =>
  typeof performance !== "undefined" ? performance.now() : Date.now()

const scheduleFrames = (frames: number, callback: () => void) => {
  const run = (remaining: number) => {
    if (remaining <= 0) {
      callback()
      return
    }
    requestAnimationFrame(() => run(remaining - 1))
  }
  run(Math.max(0, frames))
}

export const installScrollResetGuard = (
  element: HTMLElement,
  options: ScrollResetGuardOptions = {}
): ScrollResetGuard => {
  const topTolerancePx = options.topTolerancePx ?? DEFAULT_TOP_TOLERANCE_PX
  const userInputGraceMs =
    options.userInputGraceMs ?? DEFAULT_USER_INPUT_GRACE_MS
  const restoreFrames = options.restoreFrames ?? DEFAULT_RESTORE_FRAMES
  const restoreWindowFrames =
    options.restoreWindowFrames ?? DEFAULT_RESTORE_WINDOW_FRAMES
  let lastNonTopScrollTop =
    element.scrollTop > topTolerancePx ? element.scrollTop : 0
  let lastTopScrollIntentAt = Number.NEGATIVE_INFINITY

  const setLastNonTopScrollTop = (value: number) => {
    if (value === lastNonTopScrollTop) return
    lastNonTopScrollTop = value
    options.onMemoryChange?.(value)
  }
  let lastTouchClientY: number | undefined
  let disposed = false
  let restoreScheduled = false
  let restoreRunId = 0
  let keyboardFocusPending = false
  let keyboardFocusRunId = 0
  let pendingTopClearTimer: ReturnType<typeof setTimeout> | undefined

  const isNearTop = () => element.scrollTop <= topTolerancePx
  const canTreatAsProgrammaticReset = (ignoreUserInputGrace = false) =>
    !keyboardFocusPending &&
    // Once upward input actually reaches the top, a drawer resize or content
    // update must not restore the previous reading position over that intent.
    pendingTopClearTimer === undefined &&
    lastNonTopScrollTop > topTolerancePx &&
    isNearTop() &&
    (ignoreUserInputGrace || now() - lastTopScrollIntentAt > userInputGraceMs)

  const clearPendingTopClear = () => {
    if (!pendingTopClearTimer) return
    clearTimeout(pendingTopClearTimer)
    pendingTopClearTimer = undefined
  }

  const cancelScheduledRestore = () => {
    restoreRunId += 1
    restoreScheduled = false
  }

  const restoreIfNeeded = (ignoreUserInputGrace = false) => {
    if (disposed || !canTreatAsProgrammaticReset(ignoreUserInputGrace)) return
    clearPendingTopClear()
    element.scrollTop = lastNonTopScrollTop
  }

  const remember = (scrollTop = element.scrollTop) => {
    if (scrollTop <= topTolerancePx) return
    // TLA+ counterexample: Init -> tabKeyPress -> guardRemember400 -> programmaticResetToZero -> runTabFocusRaf.
    // Cancel any pending Tab focus RAF so it cannot overwrite the explicitly remembered offset.
    keyboardFocusRunId += 1
    keyboardFocusPending = false
    clearPendingTopClear()
    setLastNonTopScrollTop(scrollTop)
    lastTopScrollIntentAt = Number.NEGATIVE_INFINITY
  }

  const scheduleRestoreIfNeeded = (ignoreUserInputGrace = false) => {
    if (
      keyboardFocusPending ||
      restoreScheduled ||
      lastNonTopScrollTop <= topTolerancePx
    ) {
      return
    }

    restoreScheduled = true
    const runId = ++restoreRunId
    let attempts = 0

    const probe = () => {
      if (disposed || runId !== restoreRunId) return

      restoreIfNeeded(ignoreUserInputGrace)
      attempts += 1

      if (attempts >= restoreWindowFrames) {
        restoreScheduled = false
        return
      }

      requestAnimationFrame(probe)
    }

    scheduleFrames(restoreFrames, probe)
  }

  const scheduleIntentionalTopClear = () => {
    clearPendingTopClear()
    pendingTopClearTimer = setTimeout(() => {
      pendingTopClearTimer = undefined
      if (disposed || !isNearTop()) return
      if (now() - lastTopScrollIntentAt < userInputGraceMs) {
        scheduleIntentionalTopClear()
        return
      }
      cancelScheduledRestore()
      setLastNonTopScrollTop(0)
    }, userInputGraceMs)
  }

  const eventStartedInNestedGuard = (event: Event) => {
    if (!(event.target instanceof Element)) return false
    const guardedScroller = event.target.closest(SCROLL_RESET_GUARD_SELECTOR)
    return (
      !!guardedScroller &&
      guardedScroller !== element &&
      element.contains(guardedScroller)
    )
  }

  const wheelCanScrollTowardTop = (event: WheelEvent) => event.deltaY < 0

  const keyCanScrollTowardTop = (event: KeyboardEvent) =>
    event.key === "ArrowUp" ||
    event.key === "PageUp" ||
    event.key === "Home" ||
    (event.key === " " && event.shiftKey)

  const touchCanScrollTowardTop = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!touch) return false
    const previousY = lastTouchClientY
    lastTouchClientY = touch.clientY
    return previousY !== undefined && touch.clientY > previousY
  }

  const markUserInput = (event: Event) => {
    if (
      (event.type === "wheel" ||
        event.type === "touchstart" ||
        event.type === "touchmove") &&
      eventStartedInNestedGuard(event)
    ) {
      return
    }

    const inputAt = now()

    if (event instanceof KeyboardEvent && event.key === "Tab") {
      if (event.defaultPrevented || eventStartedInNestedGuard(event)) return
      // Native focus navigation may reveal a descendant at scrollTop=0.
      // Yield even to queued mutation probes, then remember the browser's
      // actual destination rather than mistaking it for an accidental reset.
      clearPendingTopClear()
      cancelScheduledRestore()
      keyboardFocusPending = true
      const runId = ++keyboardFocusRunId
      requestAnimationFrame(() => {
        if (disposed || runId !== keyboardFocusRunId) return
        keyboardFocusPending = false
        setLastNonTopScrollTop(
          element.scrollTop > topTolerancePx ? element.scrollTop : 0
        )
        lastTopScrollIntentAt = Number.NEGATIVE_INFINITY
      })
      return
    }

    if (event.type === "touchstart") {
      if (typeof TouchEvent !== "undefined" && event instanceof TouchEvent) {
        lastTouchClientY = event.touches[0]?.clientY
      }
      return
    }

    let canScrollTowardTop = false

    if (event.type === "keydown") {
      if (
        !(event instanceof KeyboardEvent) ||
        event.target !== element ||
        !SCROLL_KEYS.has(event.key)
      ) {
        return
      }
      canScrollTowardTop = keyCanScrollTowardTop(event)
    }

    if (event.type === "wheel" && event instanceof WheelEvent) {
      canScrollTowardTop = wheelCanScrollTowardTop(event)
    }

    if (
      event.type === "touchmove" &&
      typeof TouchEvent !== "undefined" &&
      event instanceof TouchEvent
    ) {
      canScrollTowardTop = touchCanScrollTowardTop(event)
    }

    if (event.type === "pointerdown" && event.target !== element) {
      return
    }

    if (event.type === "pointerdown") {
      canScrollTowardTop = true
    }

    if (canScrollTowardTop) {
      lastTopScrollIntentAt = inputAt
    }
  }

  const handleScroll = () => {
    if (keyboardFocusPending) return
    if (element.scrollTop > topTolerancePx) {
      clearPendingTopClear()
      setLastNonTopScrollTop(element.scrollTop)
      return
    }

    if (now() - lastTopScrollIntentAt <= userInputGraceMs) {
      scheduleIntentionalTopClear()
      return
    }

    if (canTreatAsProgrammaticReset()) {
      clearPendingTopClear()
      element.scrollTop = lastNonTopScrollTop
      return
    }

    scheduleRestoreIfNeeded()
  }

  const handleResume = () => {
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      return
    }
    scheduleRestoreIfNeeded(true)
  }

  const userInputEvents = [
    "wheel",
    "touchstart",
    "touchmove",
    "pointerdown",
    "keydown",
  ]
  userInputEvents.forEach((eventName) => {
    element.addEventListener(eventName, markUserInput, { passive: true })
  })
  element.addEventListener("scroll", handleScroll, { passive: true })
  window.addEventListener("focus", handleResume)
  window.addEventListener("pageshow", handleResume)
  document.addEventListener("visibilitychange", handleResume)

  const mutationObserver = new MutationObserver(() =>
    scheduleRestoreIfNeeded(true)
  )
  mutationObserver.observe(element, {
    attributes: true,
    childList: true,
    characterData: true,
    subtree: true,
  })
  const appRoot = element.closest("#root")
  if (appRoot && appRoot !== element) {
    mutationObserver.observe(appRoot, {
      attributes: true,
      attributeFilter: ["aria-hidden", "inert"],
    })
  }
  const modalRoot = document.getElementById("modal-root")
  if (modalRoot) {
    mutationObserver.observe(modalRoot, {
      attributes: true,
      childList: true,
    })
  }

  const resizeObserver =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => scheduleRestoreIfNeeded(true))
      : null
  resizeObserver?.observe(element)

  const guard: ScrollResetGuard = {
    dispose: () => {
      guardsByElement.delete(element)
      disposed = true
      keyboardFocusRunId += 1
      keyboardFocusPending = false
      cancelScheduledRestore()
      clearPendingTopClear()
      userInputEvents.forEach((eventName) => {
        element.removeEventListener(eventName, markUserInput)
      })
      element.removeEventListener("scroll", handleScroll)
      window.removeEventListener("focus", handleResume)
      window.removeEventListener("pageshow", handleResume)
      document.removeEventListener("visibilitychange", handleResume)
      mutationObserver.disconnect()
      resizeObserver?.disconnect()
    },
    remember,
    reset: (scrollTop = element.scrollTop) => {
      keyboardFocusRunId += 1
      keyboardFocusPending = false
      cancelScheduledRestore()
      clearPendingTopClear()
      const next = scrollTop > topTolerancePx ? scrollTop : 0
      setLastNonTopScrollTop(next)
      // TLA+ counterexample: Init -> guardResetNonTop -> programmaticResetToZero.
      // Only arm the intentional top-scroll grace window when resetting to the top;
      // non-top jumps (such as scrollGuardedTo) must retain reset protection.
      lastTopScrollIntentAt = next > 0 ? Number.NEGATIVE_INFINITY : now()
    },
  }
  guardsByElement.set(element, guard)
  return guard
}
