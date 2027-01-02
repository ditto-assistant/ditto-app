/**
 * Formal TLA-ts spec for `src/lib/chat/farRows.ts`.
 *
 * Models `skipRowWhenFar`, `wakeRow`, `IntersectionObserver`, `MutationObserver`,
 * `ResizeObserver`, `parkTimer`, and jump-scroll `wakeInView` over
 * `FormalObserverQueue` + `FormalTimers` with 2 rows sharing 1 scroller.
 */

import { FormalObserverQueue } from "../../tla/env/dom.ts"
import { FormalTimers } from "../../tla/env/timers.ts"

const obs = new FormalObserverQueue(3)
const timers = new FormalTimers(2, 3)

const PARK_AFTER_TICKS = 1
const RESIZE_QUIET_TICKS = 1

let watchActive = false
let resizeTimerId = 0
let parkTimerId = 0

// Per-row state for 2 rows (index 0 and 1)
let mounted = [true, true]
let live = [false, false]
let used = [false, false]
let focused = [false, false]
let skipped = [false, false]
let hasMO = [false, false]
let parked = [false, false]
let ownerParked = [false, false]
let farSince = [0, 0]
let hasContentVisibility = [false, false]
let hasInlineHeight = [false, false]
let ioObserved = [true, true]

// Ghost trackers
let protectedRowWasParked = false

let ops = 0
const MAX_OPS = 3

// Initialize watch as active with 2 mounted rows
watchActive = true

function mountedCount(): number {
  return (mounted[0] ? 1 : 0) + (mounted[1] ? 1 : 0)
}

function releaseRow(idx: number): void {
  if (hasMO[idx]) {
    hasMO[idx] = false
    obs.clearKindForTarget("mo", idx)
  }
  if (!skipped[idx]) return
  skipped[idx] = false
  hasContentVisibility[idx] = false
}

function wakeRowInternal(idx: number): void {
  if (!parked[idx]) return
  parked[idx] = false
  if (mounted[idx]) {
    ownerParked[idx] = false
  }
  hasInlineHeight[idx] = false
}

function canParkRow(idx: number): boolean {
  if (used[idx] || live[idx] || focused[idx]) return false
  return true
}

function parkLater(): void {
  if (parkTimerId === 0) {
    parkTimerId = timers.schedule("park", PARK_AFTER_TICKS)
  }
}

function measureAgain(idx: number): void {
  ioObserved[idx] = true
}

function stopWatch(): void {
  if (resizeTimerId !== 0) {
    timers.cancel(resizeTimerId)
    resizeTimerId = 0
  }
  if (parkTimerId !== 0) {
    timers.cancel(parkTimerId)
    parkTimerId = 0
  }
  obs.clearKind("io")
  ioObserved = [false, false]
  watchActive = false
}

export function enqueueRowFar0(): void {
  if (!watchActive || !ioObserved[0] || ops >= MAX_OPS) return
  ops = ops + 1
  obs.enqueue("io", 0, false)
}

export function enqueueRowNear0(): void {
  if (!watchActive || !ioObserved[0] || ops >= MAX_OPS) return
  ops = ops + 1
  obs.enqueue("io", 0, true)
}

export function enqueueRowFar1(): void {
  if (!watchActive || !ioObserved[1] || ops >= MAX_OPS) return
  ops = ops + 1
  obs.enqueue("io", 1, false)
}

export function deliverIntersectionObserver(): void {
  if (!watchActive) return
  const rec = obs.deliverNext("io")
  if (rec === null) return
  const idx = rec.target
  if (!mounted[idx]) return
  const isIntersecting = rec.flag
  if (isIntersecting || live[idx]) {
    releaseRow(idx)
    wakeRowInternal(idx)
    return
  }
  if (skipped[idx] || parked[idx]) return
  hasContentVisibility[idx] = true
  skipped[idx] = true
  hasMO[idx] = true
  farSince[idx] = timers.clock
  parkLater()
}

export function enqueueMutation0(): void {
  if (!hasMO[0] || ops >= MAX_OPS) return
  ops = ops + 1
  obs.enqueue("mo", 0, true)
}

export function deliverMutationObserver(): void {
  const rec = obs.deliverNext("mo")
  if (rec === null) return
  const idx = rec.target
  releaseRow(idx)
  if (!mounted[idx]) return
  measureAgain(idx)
}

export function fireParkTimer(): void {
  if (!watchActive || parkTimerId === 0) return
  const fired = timers.fireDue("park")
  if (fired === 0) return
  parkTimerId = 0
  let waiting = false
  for (let idx = 0; idx < 2; idx++) {
    if (!skipped[idx] || !mounted[idx]) continue
    if (!canParkRow(idx)) continue
    if (timers.clock - farSince[idx] < PARK_AFTER_TICKS) {
      waiting = true
      continue
    }
    if (used[idx] || live[idx] || focused[idx]) {
      protectedRowWasParked = true
    }
    releaseRow(idx)
    hasInlineHeight[idx] = true
    parked[idx] = true
    ownerParked[idx] = true
  }
  if (waiting) {
    parkLater()
  }
}

export function resizeScrollerWidth(): void {
  if (!watchActive || ops >= MAX_OPS) return
  ops = ops + 1
  for (let idx = 0; idx < 2; idx++) {
    if (skipped[idx]) releaseRow(idx)
  }
  if (resizeTimerId !== 0) {
    timers.cancel(resizeTimerId)
    resizeTimerId = 0
  }
  resizeTimerId = timers.schedule("resize", RESIZE_QUIET_TICKS)
}

export function fireResizeTimer(): void {
  if (!watchActive || resizeTimerId === 0) return
  const fired = timers.fireDue("resize")
  if (fired === 0) return
  resizeTimerId = 0
  for (let idx = 0; idx < 2; idx++) {
    if (mounted[idx]) measureAgain(idx)
  }
}

export function wakeRow0(): void {
  if (!watchActive || !parked[0] || ops >= MAX_OPS) return
  ops = ops + 1
  wakeRowInternal(0)
}

export function markRow0Live(): void {
  if (!mounted[0] || live[0] || ops >= MAX_OPS) return
  ops = ops + 1
  live[0] = true
}

export function useRow0(): void {
  if (!mounted[0] || used[0] || ops >= MAX_OPS) return
  ops = ops + 1
  used[0] = true
}

export function unmountRow0(): void {
  if (!mounted[0] || ops >= MAX_OPS) return
  ops = ops + 1
  ioObserved[0] = false
  releaseRow(0)
  mounted[0] = false
  if (parked[0]) {
    parked[0] = false
    hasInlineHeight[0] = false
  }
  if (mountedCount() === 0) {
    stopWatch()
  }
}

export function unmountRow1(): void {
  if (!mounted[1] || ops >= MAX_OPS) return
  ops = ops + 1
  ioObserved[1] = false
  releaseRow(1)
  mounted[1] = false
  if (parked[1]) {
    parked[1] = false
    hasInlineHeight[1] = false
  }
  if (mountedCount() === 0) {
    stopWatch()
  }
}

export function tickClock(): void {
  timers.tick()
}

export function invSkippedAndParkedExclusive(): boolean {
  for (let idx = 0; idx < 2; idx++) {
    if (skipped[idx] && parked[idx]) return false
    if (hasContentVisibility[idx] && hasInlineHeight[idx]) return false
  }
  return true
}

export function invUnmountedRowNeverLeaksSkippedOrObserver(): boolean {
  for (let idx = 0; idx < 2; idx++) {
    if (!mounted[idx]) {
      if (
        skipped[idx] ||
        parked[idx] ||
        hasMO[idx] ||
        hasContentVisibility[idx]
      ) {
        return false
      }
    }
  }
  return true
}

export function invProtectedRowNeverParked(): boolean {
  return !protectedRowWasParked
}

export function invMountedOwnerParkedMatchesState(): boolean {
  for (let idx = 0; idx < 2; idx++) {
    if (mounted[idx]) {
      if (ownerParked[idx] !== parked[idx]) return false
      if (hasInlineHeight[idx] !== parked[idx]) return false
    }
  }
  return true
}

export function invAllUnmountedCleansUpWatch(): boolean {
  if (mountedCount() > 0) return true
  return (
    !watchActive &&
    resizeTimerId === 0 &&
    parkTimerId === 0 &&
    !hasMO[0] &&
    !hasMO[1]
  )
}
