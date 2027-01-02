/**
 * Formal TLA-ts spec for `src/lib/scroll-reset-guard.ts`.
 *
 * Models `installScrollResetGuard`, `scrollPageToTop`, and `scrollGuardedTo`
 * over `FormalTimers` and `FormalRafQueue` to verify:
 *   - No timer/RAF callbacks mutate scrollTop or memory after `dispose()`
 *   - Intentional top arrival protects scrollTop=0 across mutations/resizes
 *     while the grace timer is pending and clears remembered offset on expiry
 *   - Reverted programmatic resets never fire `onMemoryChange`
 *   - `scrollPageToTop` (`reset(0)`) clears memory and never restores old offset
 *   - `scrollGuardedTo(el, nonTop)` (`reset(nonTop)`) preserves reset
 *     protection if the browser immediately resets scrollTop to 0
 */

import { FormalRafQueue, FormalTimers } from "../tla/env/timers.ts"

const TOP_TOLERANCE_PX = 2
const USER_INPUT_GRACE = 2
const RESTORE_WINDOW_FRAMES = 2
const NEG_INF = -100

const timers = new FormalTimers(4, 3)
const rafs = new FormalRafQueue(4)

let scrollTop = 200
let lastNonTopScrollTop = 200
let lastTopScrollIntentAt = NEG_INF
let disposed = false
let restoreScheduled = false
let restoreRunId = 0
let restoreAttempts = 0
let restoreIgnoreGrace = false
let keyboardFocusPending = false
let keyboardFocusRunId = 0

let memoryChangeCount = 0
let lastReportedMemory = 200
let mutatedAfterDispose = false
let revertedResetNotified = false
let restoredDuringPendingClear = false
let resetZeroRestoredOld = false
let nonTopResetProtectionLost = false
let sawResetZero = false
let justResetToNonTop = false
let rememberedClobberedByTab = false
let rememberedExplicit = false
let steps = 0

const MAX_STEPS = 4

function isNearTop(): boolean {
  return scrollTop <= TOP_TOLERANCE_PX
}

function setLastNonTopScrollTop(value: number): void {
  if (value === lastNonTopScrollTop) return
  lastNonTopScrollTop = value
  memoryChangeCount += 1
  lastReportedMemory = value
}

function canTreatAsProgrammaticReset(ignoreUserInputGrace = false): boolean {
  return (
    !keyboardFocusPending &&
    !timers.hasActive("topClear") &&
    lastNonTopScrollTop > TOP_TOLERANCE_PX &&
    isNearTop() &&
    (ignoreUserInputGrace ||
      timers.clock - lastTopScrollIntentAt > USER_INPUT_GRACE)
  )
}

function clearPendingTopClear(): void {
  timers.cancelTag("topClear")
}

function cancelScheduledRestore(): void {
  restoreRunId += 1
  restoreScheduled = false
  restoreAttempts = 0
}

function restoreIfNeeded(ignoreUserInputGrace = false): void {
  if (disposed || !canTreatAsProgrammaticReset(ignoreUserInputGrace)) return
  clearPendingTopClear()
  scrollTop = lastNonTopScrollTop
}

function scheduleRestoreIfNeeded(ignoreUserInputGrace = false): void {
  if (
    keyboardFocusPending ||
    restoreScheduled ||
    lastNonTopScrollTop <= TOP_TOLERANCE_PX
  ) {
    return
  }
  restoreScheduled = true
  restoreRunId += 1
  restoreAttempts = 0
  restoreIgnoreGrace = ignoreUserInputGrace
  rafs.request("restore", restoreRunId)
}

function scheduleIntentionalTopClear(): void {
  clearPendingTopClear()
  timers.schedule("topClear", USER_INPUT_GRACE)
}

function handleScroll(isProgrammaticReset = false): void {
  if (disposed || keyboardFocusPending) return
  const prevChanges = memoryChangeCount
  if (scrollTop > TOP_TOLERANCE_PX) {
    clearPendingTopClear()
    setLastNonTopScrollTop(scrollTop)
    return
  }
  if (timers.clock - lastTopScrollIntentAt <= USER_INPUT_GRACE) {
    scheduleIntentionalTopClear()
    if (isProgrammaticReset && justResetToNonTop) {
      // Accidental reset right after `scrollGuardedTo(el, nonTop)` was
      // misclassified as intentional top scroll instead of restored.
      nonTopResetProtectionLost = true
    }
    return
  }
  if (canTreatAsProgrammaticReset()) {
    clearPendingTopClear()
    scrollTop = lastNonTopScrollTop
    if (memoryChangeCount !== prevChanges) {
      revertedResetNotified = true
    }
    return
  }
  scheduleRestoreIfNeeded()
}

export function userUpwardInput(): void {
  if (steps >= MAX_STEPS || disposed) return
  steps += 1
  justResetToNonTop = false
  lastTopScrollIntentAt = timers.clock
}

export function userScrollToTop(): void {
  if (steps >= MAX_STEPS || disposed) return
  steps += 1
  justResetToNonTop = false
  scrollTop = 0
  handleScroll(false)
}

export function programmaticResetToZero(): void {
  if (steps >= MAX_STEPS || disposed || scrollTop === 0) return
  steps += 1
  scrollTop = 0
  handleScroll(true)
}

export function guardResetZero(): void {
  if (steps >= MAX_STEPS || disposed) return
  steps += 1
  sawResetZero = true
  justResetToNonTop = false
  keyboardFocusRunId += 1
  keyboardFocusPending = false
  cancelScheduledRestore()
  clearPendingTopClear()
  setLastNonTopScrollTop(0)
  lastTopScrollIntentAt = timers.clock
  scrollTop = 0
}

export function guardResetNonTop(): void {
  if (steps >= MAX_STEPS || disposed) return
  steps += 1
  sawResetZero = false
  justResetToNonTop = true
  keyboardFocusRunId += 1
  keyboardFocusPending = false
  cancelScheduledRestore()
  clearPendingTopClear()
  setLastNonTopScrollTop(200)
  // Mirrors fixed `src/lib/scroll-reset-guard.ts` reset(nonTop).
  lastTopScrollIntentAt = NEG_INF
  scrollTop = 200
}

export function guardRemember400(): void {
  if (steps >= MAX_STEPS || disposed) return
  steps += 1
  sawResetZero = false
  justResetToNonTop = false
  rememberedExplicit = true
  // Mirrors fixed `src/lib/scroll-reset-guard.ts` remember().
  keyboardFocusRunId += 1
  keyboardFocusPending = false
  clearPendingTopClear()
  setLastNonTopScrollTop(400)
  lastTopScrollIntentAt = NEG_INF
  scrollTop = 400
}

export function tabKeyPress(): void {
  if (steps >= MAX_STEPS || disposed) return
  steps += 1
  justResetToNonTop = false
  rememberedExplicit = false
  clearPendingTopClear()
  cancelScheduledRestore()
  keyboardFocusPending = true
  keyboardFocusRunId += 1
  rafs.request("tabFocus", keyboardFocusRunId)
}

export function mutationOrResize(): void {
  if (steps >= MAX_STEPS || disposed) return
  steps += 1
  scheduleRestoreIfNeeded(true)
}

export function tickClock(): void {
  if (steps >= MAX_STEPS) return
  if (!timers.tick()) return
  steps += 1
}

export function fireTopClearTimer(): void {
  const id = timers.fireDue("topClear")
  if (id === 0) return
  if (disposed) {
    mutatedAfterDispose = true
    return
  }
  if (!isNearTop()) return
  if (timers.clock - lastTopScrollIntentAt < USER_INPUT_GRACE) {
    scheduleIntentionalTopClear()
    return
  }
  cancelScheduledRestore()
  setLastNonTopScrollTop(0)
}

export function runRestoreRaf(): void {
  const entry = rafs.fireNext("restore")
  if (!entry) return
  if (disposed || entry.token !== restoreRunId) return
  const hadPendingClear = timers.hasActive("topClear")
  const prevTop = scrollTop
  restoreIfNeeded(restoreIgnoreGrace)
  if (hadPendingClear && prevTop === 0 && scrollTop > 0) {
    restoredDuringPendingClear = true
  }
  if (sawResetZero && scrollTop > 0) {
    resetZeroRestoredOld = true
  }
  restoreAttempts += 1
  if (restoreAttempts >= RESTORE_WINDOW_FRAMES) {
    restoreScheduled = false
    return
  }
  rafs.request("restore", restoreRunId)
}

export function runTabFocusRaf(): void {
  const entry = rafs.fireNext("tabFocus")
  if (!entry) return
  if (disposed || entry.token !== keyboardFocusRunId) return
  keyboardFocusPending = false
  if (rememberedExplicit && scrollTop <= TOP_TOLERANCE_PX) {
    rememberedClobberedByTab = true
  }
  setLastNonTopScrollTop(scrollTop > TOP_TOLERANCE_PX ? scrollTop : 0)
  lastTopScrollIntentAt = NEG_INF
}

export function disposeGuard(): void {
  if (disposed) return
  disposed = true
  keyboardFocusRunId += 1
  keyboardFocusPending = false
  cancelScheduledRestore()
  clearPendingTopClear()
}

export function invNoMutationAfterDispose(): boolean {
  return !mutatedAfterDispose
}

export function invNoActiveTimersOrFlagsAfterDispose(): boolean {
  if (!disposed) return true
  return (
    !timers.hasActive("topClear") && !restoreScheduled && !keyboardFocusPending
  )
}

export function invIntentionalTopNotRestoredWhilePendingClear(): boolean {
  return !restoredDuringPendingClear
}

export function invRevertedResetNeverNotifies(): boolean {
  return !revertedResetNotified
}

export function invResetZeroNeverRestoresOldPosition(): boolean {
  return !resetZeroRestoredOld
}

export function invResetNonTopKeepsResetProtection(): boolean {
  return !nonTopResetProtectionLost
}

export function invRememberNotClobberedByStaleTabRaf(): boolean {
  return !rememberedClobberedByTab
}

export function invMemoryMatchesReported(): boolean {
  return lastReportedMemory === lastNonTopScrollTop
}
