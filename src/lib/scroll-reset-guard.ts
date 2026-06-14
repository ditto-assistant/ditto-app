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
}

const DEFAULT_TOP_TOLERANCE_PX = 2
const DEFAULT_USER_INPUT_GRACE_MS = 700
const DEFAULT_RESTORE_FRAMES = 2
const DEFAULT_RESTORE_WINDOW_FRAMES = 30
const SCROLL_KEYS = new Set([
  " ",
  "ArrowDown",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
])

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
  let lastUserInputAt = Number.NEGATIVE_INFINITY
  let disposed = false
  let restoreScheduled = false
  let restoreRunId = 0
  let pendingTopClearTimer: ReturnType<typeof setTimeout> | undefined

  const isNearTop = () => element.scrollTop <= topTolerancePx
  const canTreatAsProgrammaticReset = (ignoreUserInputGrace = false) =>
    lastNonTopScrollTop > topTolerancePx &&
    isNearTop() &&
    (ignoreUserInputGrace || now() - lastUserInputAt > userInputGraceMs)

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
    clearPendingTopClear()
    lastNonTopScrollTop = scrollTop
    lastUserInputAt = Number.NEGATIVE_INFINITY
  }

  const scheduleRestoreIfNeeded = (ignoreUserInputGrace = false) => {
    if (restoreScheduled || lastNonTopScrollTop <= topTolerancePx) {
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
      if (now() - lastUserInputAt < userInputGraceMs) return
      cancelScheduledRestore()
      lastNonTopScrollTop = 0
    }, userInputGraceMs)
  }

  const markUserInput = (event: Event) => {
    if (event.type === "keydown") {
      if (
        !(event instanceof KeyboardEvent) ||
        event.target !== element ||
        !SCROLL_KEYS.has(event.key)
      ) {
        return
      }
    }

    if (event.type === "pointerdown" && event.target !== element) {
      return
    }

    lastUserInputAt = now()
  }

  const handleScroll = () => {
    if (element.scrollTop > topTolerancePx) {
      clearPendingTopClear()
      lastNonTopScrollTop = element.scrollTop
      return
    }

    if (now() - lastUserInputAt <= userInputGraceMs) {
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

  const userInputEvents = ["wheel", "touchmove", "pointerdown", "keydown"]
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

  return {
    dispose: () => {
      disposed = true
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
      cancelScheduledRestore()
      clearPendingTopClear()
      lastNonTopScrollTop = scrollTop > topTolerancePx ? scrollTop : 0
      lastUserInputAt = now()
    },
  }
}
