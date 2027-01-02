/**
 * Formal TLA-ts spec for `src/lib/conversationRetention.ts`.
 *
 * Models both retention mechanisms over `FormalTimers`:
 *   1. `retainHeadsOfUnwatchedFeeds` + `retainNewestPages`: QueryCache observer
 *      and fetch-settlement subscription (including `cancelQueries` revert
 *      dispatches and query removal)
 *   2. `createReleaseScheduler`: delayed release with retry-on-unblock and
 *      reentrant `cancel()` / `schedule()` from inside `attempt()`
 *
 * Verifies:
 *   - Observed or actively fetching feeds are never trimmed
 *   - Cleanup or cache removal prevents subsequent trim mutations
 *   - An unwatched idle feed with excess pages does not leak permanently
 *     after an in-flight fetch is cancelled with `{ revert: true }`
 *   - `pages` and `pageParams` stay aligned and page 0 is never dropped
 *   - `createReleaseScheduler` never restores a cancelled or superseded
 *     attempt into `blocked`
 */

import { FormalTimers } from "../tla/env/timers.ts"

const timers = new FormalTimers(3, 4)
const MAX_OPS = 4

// Disjoint mode selection avoids unnecessary Cartesian product between the two
// independent controllers in `conversationRetention.ts`:
// 0 = unselected, 1 = retainHeadsOfUnwatchedFeeds, 2 = createReleaseScheduler
let mode = 0

// --- Part 1: retainHeadsOfUnwatchedFeeds ---
let subscribed = true
let inCache = true
let observers = 1
let fetchStatus: "idle" | "fetching" = "idle"
let pagesCount = 3
let pageParamsCount = 3
let scheduled = false
let trimTimerId = 0

let trimmedWhileObservedOrFetching = false
let mutatedAfterCleanupOrRemoval = false
let leakedAfterCancelRevert = false

// --- Part 2: createReleaseScheduler ---
let schedTimerId = 0
let schedPendingAttempt = 0 // 0 = none, 1 = a1, 2 = a2
let schedPendingRun = 0
let schedGeneration = 0
let schedBlockedAttempt = 0
let staleBlockedRestored = false

let ops = 0

function scheduleUnwatchedTrim(): void {
  if (!subscribed || !inCache || observers > 0 || scheduled) return
  if (pagesCount <= 1) return
  const id = timers.schedule("trim", 0)
  if (id === 0) return
  scheduled = true
  trimTimerId = id
}

export function addObserver(): void {
  if (mode === 2 || ops >= MAX_OPS || !inCache || observers >= 2) return
  mode = 1
  ops += 1
  observers += 1
}

export function removeObserver(): void {
  if (mode === 2 || ops >= MAX_OPS || !inCache || observers === 0) return
  mode = 1
  ops += 1
  observers -= 1
  // event.type === "observerRemoved"
  scheduleUnwatchedTrim()
}

export function startFetch(): void {
  if (mode === 2 || ops >= MAX_OPS || !inCache || fetchStatus === "fetching")
    return
  mode = 1
  ops += 1
  fetchStatus = "fetching"
}

export function fetchSuccess(): void {
  if (mode !== 1 || ops >= MAX_OPS || !inCache || fetchStatus !== "fetching")
    return
  ops += 1
  fetchStatus = "idle"
  pagesCount = 3
  pageParamsCount = 3
  // event.type === "updated" && event.action.type === "success"
  scheduleUnwatchedTrim()
}

export function fetchError(): void {
  if (mode !== 1 || ops >= MAX_OPS || !inCache || fetchStatus !== "fetching")
    return
  ops += 1
  fetchStatus = "idle"
  // event.type === "updated" && event.action.type === "error"
  scheduleUnwatchedTrim()
}

export function fetchCancelRevert(): void {
  if (mode !== 1 || ops >= MAX_OPS || !inCache || fetchStatus !== "fetching")
    return
  ops += 1
  fetchStatus = "idle"
  // TanStack Query `cancel({ revert: true })` dispatches action.type === "setState"
  // with fetchStatus === "idle". Fixed production code schedules a trim retry here.
  scheduleUnwatchedTrim()
  if (
    subscribed &&
    observers === 0 &&
    pagesCount > 1 &&
    !scheduled &&
    timers.scheduledCount < timers.maxTimers
  ) {
    leakedAfterCancelRevert = true
  }
}

export function removeQueryFromCache(): void {
  if (mode === 2 || ops >= MAX_OPS || !inCache) return
  mode = 1
  ops += 1
  inCache = false
  observers = 0
  // event.type === "removed" cancels any pending trim timer for this query.
  if (trimTimerId !== 0) {
    timers.cancel(trimTimerId)
    trimTimerId = 0
    scheduled = false
  }
}

export function cleanupRetention(): void {
  if (mode === 2 || ops >= MAX_OPS || !subscribed) return
  mode = 1
  ops += 1
  subscribed = false
  if (trimTimerId !== 0) {
    timers.cancel(trimTimerId)
    trimTimerId = 0
    scheduled = false
  }
}

export function fireTrimTimer(): void {
  if (mode !== 1) return
  const fired = timers.fireDue("trim")
  if (fired === 0) return
  if (fired !== trimTimerId) return
  trimTimerId = 0
  scheduled = false
  if (!subscribed) {
    mutatedAfterCleanupOrRemoval = true
    return
  }
  if (!inCache || observers !== 0) return
  if (pagesCount <= 1 || fetchStatus !== "idle") return
  if (observers > 0 || fetchStatus !== "idle") {
    trimmedWhileObservedOrFetching = true
  }
  pagesCount = 1
  pageParamsCount = 1
}

// --- Part 2 actions: createReleaseScheduler ---
function schedSchedule(attemptId: number): void {
  if (schedTimerId !== 0) {
    timers.cancel(schedTimerId)
    schedTimerId = 0
  }
  schedBlockedAttempt = 0
  schedGeneration += 1
  const id = timers.schedule("release", 1)
  if (id === 0) {
    schedPendingAttempt = 0
    schedPendingRun = 0
    return
  }
  schedTimerId = id
  schedPendingAttempt = attemptId
  schedPendingRun = schedGeneration
}

function schedCancel(): void {
  schedGeneration += 1
  if (schedTimerId !== 0) {
    timers.cancel(schedTimerId)
    schedTimerId = 0
  }
  schedPendingAttempt = 0
  schedPendingRun = 0
  schedBlockedAttempt = 0
}

export function scheduleReleaseA1(): void {
  if (mode === 1 || ops >= MAX_OPS || timers.scheduledCount >= timers.maxTimers)
    return
  mode = 2
  ops += 1
  schedSchedule(1)
}

export function scheduleReleaseA2(): void {
  if (mode === 1 || ops >= MAX_OPS || timers.scheduledCount >= timers.maxTimers)
    return
  mode = 2
  ops += 1
  schedSchedule(2)
}

export function cancelRelease(): void {
  if (
    mode !== 2 ||
    ops >= MAX_OPS ||
    (schedTimerId === 0 && schedBlockedAttempt === 0)
  )
    return
  ops += 1
  schedCancel()
}

export function unblockRelease(): void {
  if (
    mode !== 2 ||
    ops >= MAX_OPS ||
    schedBlockedAttempt === 0 ||
    schedTimerId !== 0
  )
    return
  if (timers.scheduledCount >= timers.maxTimers) return
  ops += 1
  schedSchedule(schedBlockedAttempt)
}

export function fireReleaseTimerBusy(): void {
  if (mode !== 2) return
  const fired = timers.fireDue("release")
  if (fired === 0 || fired !== schedTimerId) return
  const currentAttempt = schedPendingAttempt
  const run = schedPendingRun
  schedTimerId = 0
  schedPendingAttempt = 0
  schedPendingRun = 0
  if (run === schedGeneration) {
    schedBlockedAttempt = currentAttempt
  }
}

export function fireReleaseTimerReentrantCancelThenBusy(): void {
  if (mode !== 2) return
  const fired = timers.fireDue("release")
  if (fired === 0 || fired !== schedTimerId) return
  const currentAttempt = schedPendingAttempt
  const run = schedPendingRun
  schedTimerId = 0
  schedPendingAttempt = 0
  schedPendingRun = 0
  // Attempt reentrantly calls cancel(), then returns "busy".
  schedCancel()
  if (run === schedGeneration) {
    schedBlockedAttempt = currentAttempt
    staleBlockedRestored = true
  }
}

export function tickClock(): void {
  if (mode === 0 || timers.clock >= timers.maxClock) return
  timers.tick()
}

export function invNeverTrimmedWhileObservedOrFetching(): boolean {
  return !trimmedWhileObservedOrFetching
}

export function invNeverMutatedAfterCleanupOrRemoval(): boolean {
  return !mutatedAfterCleanupOrRemoval
}

export function invNoLeakAfterCancelRevert(): boolean {
  return !leakedAfterCancelRevert
}

export function invPageParamsAligned(): boolean {
  return pagesCount === pageParamsCount && pagesCount >= 1
}

export function invReleaseSchedulerNoStaleBlocked(): boolean {
  return !staleBlockedRestored
}
