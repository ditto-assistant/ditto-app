/**
 * Formal TLA-ts spec for `src/lib/chat/composerScrollFollow.ts`.
 *
 * Models `createComposerScrollFollow` across overflowing vs non-overflowing
 * composer boxes, deliberate user scroll-up, stale async scroll events from
 * programmatic writes, scheduled rAF follow-up frames, dictation text updates
 * with silence-resume windows, `preserveScrollAcrossWrite`, and `reset()`.
 */

import { FormalTimers } from "../../tla/env/timers.ts"

const timers = new FormalTimers(3, 3)

// Abstracted scroll geometry:
// maxScroll in {0, 100, 140}, scrollTop in {0, 40, 100, 140}, tolerance = 12,
// silenceWindow = 2 ticks.
const BOTTOM_TOLERANCE = 12
const SILENCE_WINDOW = 2

let maxScroll = 100
let scrollTop = 100
let isConnected = true

let pausedByUser = false
let inProgrammaticWrite = false
let lastProgrammaticScrollTop = -1 // -1 means null
let lastUserScrollUpAt = -1 // -1 means null
let lastDictationTextAt = -1 // -1 means null
let scheduledFrameId = 0 // 0 means null

// Stale async scroll event buffered from a previous programmatic write
let pendingStaleScrollTop = -1

// Ghost flags for safety invariants
let wroteScrollWhileNonOverflowing = false
let snappedBottomWhilePaused = false
let staleWriteFlippedPause = false

let ops = 0
const MAX_OPS = 3

function cancelScheduledFollow(): void {
  if (scheduledFrameId !== 0) {
    timers.cancel(scheduledFrameId)
    scheduledFrameId = 0
  }
}

function writeScrollTop(target: number): void {
  const clamped = Math.max(0, Math.min(maxScroll, target))
  if (scrollTop === clamped) {
    lastProgrammaticScrollTop = clamped
    return
  }
  inProgrammaticWrite = true
  scrollTop = clamped
  lastProgrammaticScrollTop = clamped
  pendingStaleScrollTop = clamped
  inProgrammaticWrite = false
}

function scrollToBottomNow(): boolean {
  if (maxScroll <= 0) {
    pausedByUser = false
    lastProgrammaticScrollTop = -1
    return false
  }
  if (pausedByUser) {
    snappedBottomWhilePaused = true
  }
  writeScrollTop(maxScroll)
  return true
}

function scheduleFollow(): void {
  if (!isConnected || pausedByUser) return
  if (maxScroll <= 0) {
    const before = scrollTop
    scrollToBottomNow()
    if (scrollTop !== before) {
      wroteScrollWhileNonOverflowing = true
    }
  } else {
    scrollToBottomNow()
  }
  cancelScheduledFollow()
  const id = timers.schedule("raf", 1)
  if (id !== 0) {
    scheduledFrameId = id
  }
}

export function growContent(): void {
  if (ops >= MAX_OPS || maxScroll >= 140) return
  ops = ops + 1
  maxScroll = maxScroll === 0 ? 100 : 140
}

export function shrinkToFit(): void {
  if (ops >= MAX_OPS || maxScroll === 0) return
  ops = ops + 1
  maxScroll = 0
  scrollTop = 0
}

export function userScrollUp(): void {
  if (ops >= MAX_OPS || maxScroll <= BOTTOM_TOLERANCE) return
  ops = ops + 1
  scrollTop = 40
  pendingStaleScrollTop = -1
  if (inProgrammaticWrite) return
  const distanceFromBottom = maxScroll - scrollTop
  if (distanceFromBottom <= BOTTOM_TOLERANCE) {
    pausedByUser = false
    return
  }
  if (
    lastProgrammaticScrollTop !== -1 &&
    scrollTop === lastProgrammaticScrollTop
  ) {
    lastProgrammaticScrollTop = -1
    return
  }
  pausedByUser = true
  lastUserScrollUpAt = timers.clock
  lastProgrammaticScrollTop = -1
  cancelScheduledFollow()
}

export function userScrollToBottom(): void {
  if (ops >= MAX_OPS || maxScroll <= 0) return
  ops = ops + 1
  scrollTop = maxScroll
  pendingStaleScrollTop = -1
  if (inProgrammaticWrite) return
  pausedByUser = false
  if (
    lastProgrammaticScrollTop !== -1 &&
    Math.abs(scrollTop - lastProgrammaticScrollTop) <= 1
  ) {
    lastProgrammaticScrollTop = -1
  }
}

export function deliverStaleProgrammaticScroll(): void {
  if (ops >= MAX_OPS || pendingStaleScrollTop === -1) return
  ops = ops + 1
  const staleTop = pendingStaleScrollTop
  pendingStaleScrollTop = -1
  const wasPaused = pausedByUser
  // Simulate stale async scroll event arriving after maxScroll grew.
  if (inProgrammaticWrite) return
  if (maxScroll <= BOTTOM_TOLERANCE) {
    pausedByUser = false
    lastProgrammaticScrollTop = -1
    return
  }
  const distanceFromBottom = maxScroll - staleTop
  if (distanceFromBottom <= BOTTOM_TOLERANCE) {
    pausedByUser = false
    if (
      lastProgrammaticScrollTop !== -1 &&
      Math.abs(staleTop - lastProgrammaticScrollTop) <= 1
    ) {
      lastProgrammaticScrollTop = -1
    }
    return
  }
  if (
    lastProgrammaticScrollTop !== -1 &&
    staleTop === lastProgrammaticScrollTop
  ) {
    lastProgrammaticScrollTop = -1
    return
  }
  pausedByUser = true
  if (!wasPaused) {
    staleWriteFlippedPause = true
  }
  lastUserScrollUpAt = timers.clock
  lastProgrammaticScrollTop = -1
  cancelScheduledFollow()
}

export function onInputAtEnd(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  if (pausedByUser) return
  scheduleFollow()
}

export function onDictationStart(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  pausedByUser = false
  lastUserScrollUpAt = -1
  lastDictationTextAt = -1
  if (isConnected) {
    scheduleFollow()
  }
}

export function onDictationTextAllowResume(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const currentTime = timers.clock
  if (pausedByUser) {
    const quietSinceScrollUp =
      lastUserScrollUpAt !== -1 &&
      currentTime - lastUserScrollUpAt >= SILENCE_WINDOW
    const quietSinceLastSpeech =
      lastDictationTextAt === -1 ||
      currentTime - lastDictationTextAt >= SILENCE_WINDOW
    lastDictationTextAt = currentTime
    if (quietSinceScrollUp && quietSinceLastSpeech) {
      pausedByUser = false
      lastUserScrollUpAt = -1
      scheduleFollow()
    }
    return
  }
  lastDictationTextAt = currentTime
  scheduleFollow()
}

export function preserveScrollAcrossWrite(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const shouldPreserve = pausedByUser && maxScroll > 0
  const savedScrollTop = shouldPreserve ? scrollTop : 0
  inProgrammaticWrite = true
  // TipTap setContent may transiently reset scrollTop to 0
  scrollTop = 0
  if (shouldPreserve) {
    const clamped = Math.max(0, Math.min(savedScrollTop, maxScroll))
    if (scrollTop !== clamped) {
      scrollTop = clamped
      lastProgrammaticScrollTop = scrollTop
      pendingStaleScrollTop = scrollTop
    }
  }
  inProgrammaticWrite = false
}

export function tickClock(): void {
  timers.tick()
}

export function fireScheduledRaf(): void {
  if (scheduledFrameId === 0) return
  const fired = timers.fireDue("raf")
  if (fired === 0) return
  scheduledFrameId = 0
  if (pausedByUser || !isConnected) return
  scrollToBottomNow()
}

export function disconnectElement(): void {
  if (!isConnected || ops >= MAX_OPS) return
  ops = ops + 1
  isConnected = false
}

export function resetController(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  cancelScheduledFollow()
  pausedByUser = false
  inProgrammaticWrite = false
  lastProgrammaticScrollTop = -1
  pendingStaleScrollTop = -1
  lastUserScrollUpAt = -1
  lastDictationTextAt = -1
}

export function invNoFollowWhenPaused(): boolean {
  return !snappedBottomWhilePaused
}

export function invNoScrollWriteWhenNonOverflowing(): boolean {
  return !wroteScrollWhileNonOverflowing
}

export function invNoPendingRafWhilePaused(): boolean {
  return !pausedByUser || scheduledFrameId === 0
}

export function invStaleProgrammaticScrollDoesNotPause(): boolean {
  return !staleWriteFlippedPause
}

export function invInProgrammaticWriteAlwaysBalanced(): boolean {
  return !inProgrammaticWrite
}
