/**
 * Formal TLA-ts spec for `src/lib/connectionRecovery.ts`.
 *
 * Models `installConnectionRecovery(client, checkReachable)` over
 * `FormalQueryCache` and `FormalTimers`:
 * - Connection-failure vs HTTP-error query events and `observerAdded` wakes.
 * - Focus (`focusManager`) and online (`onlineManager`) pause/resume/backoff.
 * - Single-slot reachability probe (`AbortController` + `CHECK_TIMEOUT_MS`).
 * - Per-query retry budget (`MAX_RETRIES_PER_QUERY`, scaled to 2) and uninstall.
 */

import { FormalQueryCache } from "../tla/env/queryCache.ts"
import { FormalTimers } from "../tla/env/timers.ts"

const MAX_RETRIES = 2
const MAX_FAILED_CHECKS = 2
const MAX_CHECKS = 2

const cache = new FormalQueryCache(4)
cache.addQuery(true)
cache.addQuery(true)

const timers = new FormalTimers(2, 3)

let retries0 = 0
let retries1 = 0
let timerId = 0
let checkActive = false
let checkSentCount = 0
let checkTimeoutId = 0
let failedChecks = 0
let uninstalled = false
let retriedAfterUninstall = false
let scheduledWithNoWaiters = false
let checkedWithNoWaiters = false

function isWaiting(index: number): boolean {
  const retries = index === 0 ? retries0 : retries1
  return cache.isConnectionRetryEligible(index) && retries < MAX_RETRIES
}

function waitingCount(): number {
  return (isWaiting(0) ? 1 : 0) + (isWaiting(1) ? 1 : 0)
}

function isPaused(): boolean {
  return !cache.focused || !cache.online
}

function schedule(): void {
  if (
    uninstalled ||
    timerId !== 0 ||
    checkActive ||
    isPaused() ||
    waitingCount() === 0
  )
    return
  if (waitingCount() === 0) scheduledWithNoWaiters = true
  const id = timers.schedule("retry", failedChecks === 0 ? 1 : 2)
  if (id !== 0) timerId = id
}

function stop(): void {
  if (timerId !== 0) {
    timers.cancel(timerId)
    timerId = 0
  }
  if (checkTimeoutId !== 0) {
    timers.cancel(checkTimeoutId)
    checkTimeoutId = 0
  }
  checkActive = false
}

function resume(): void {
  if (isPaused()) {
    stop()
    return
  }
  if (waitingCount() > 0) schedule()
  else failedChecks = 0
}

export function failNextQueryConnection(): void {
  if (cache.queries[0].errorKind !== "connection") {
    cache.resolveError(0, "connection")
    if (!uninstalled) schedule()
    return
  }
  if (cache.queries[1].errorKind !== "connection") {
    cache.resolveError(1, "connection")
    if (!uninstalled) schedule()
  }
}

export function query0ClearsConnectionError(): void {
  if (cache.queries[0].errorKind === "connection" && retries0 === 0) {
    cache.resolveError(0, "http")
    return
  }
  if (cache.queries[0].status !== "success" || retries0 > 0) {
    cache.resolveSuccess(0, 2)
    if (!uninstalled) retries0 = 0
  }
}

export function query0ToggleObserver(): void {
  const next = !cache.queries[0].hasReconnectObserver
  cache.setReconnectObserver(0, next)
  if (next && !uninstalled && cache.queries[0].errorKind === "connection") {
    schedule()
  }
}

export function toggleFocus(): void {
  cache.setFocused(!cache.focused)
  if (!uninstalled) resume()
}

export function toggleOnline(): void {
  const next = !cache.online
  cache.setOnline(next)
  if (!uninstalled) {
    if (next) failedChecks = 0
    resume()
  }
}

export function tickClock(): void {
  timers.tick()
}

export function fireRetryTimer(): void {
  if (timerId === 0 || timers.fireDue("retry") === 0) return
  timerId = 0
  if (isPaused()) return
  if (waitingCount() === 0) {
    failedChecks = 0
    return
  }
  if (checkSentCount >= MAX_CHECKS) return
  if (waitingCount() === 0) checkedWithNoWaiters = true
  checkSentCount = checkSentCount + 1
  checkActive = true
  checkTimeoutId = timers.schedule("timeout", 2)
}

export function checkFailsOrTimesOut(): void {
  if (!checkActive) return
  if (checkTimeoutId !== 0 && timers.fireDue("timeout") !== 0) {
    checkTimeoutId = 0
  } else if (checkTimeoutId !== 0) {
    timers.cancel(checkTimeoutId)
    checkTimeoutId = 0
  }
  checkActive = false
  if (waitingCount() === 0) {
    failedChecks = 0
    return
  }
  if (failedChecks < MAX_FAILED_CHECKS) failedChecks = failedChecks + 1
  schedule()
}

export function checkResolvesReachable(): void {
  if (!checkActive) return
  if (checkTimeoutId !== 0) {
    timers.cancel(checkTimeoutId)
    checkTimeoutId = 0
  }
  checkActive = false
  failedChecks = 0
  if (isWaiting(0)) {
    retries0 = retries0 + 1
    cache.startFetch(0)
  }
  if (isWaiting(1)) {
    retries1 = retries1 + 1
    cache.startFetch(1)
  }
}

export function checkResolvesReachableMidUninstall(): void {
  if (!checkActive || !isWaiting(0) || !isWaiting(1)) return
  if (checkTimeoutId !== 0) {
    timers.cancel(checkTimeoutId)
    checkTimeoutId = 0
  }
  checkActive = false
  failedChecks = 0
  retries0 = retries0 + 1
  cache.startFetch(0)
  uninstalled = true
  stop()
  if (uninstalled || isPaused()) return
  retries1 = retries1 + 1
  cache.startFetch(1)
  retriedAfterUninstall = true
}

export function uninstall(): void {
  if (uninstalled) return
  uninstalled = true
  stop()
}

export function invNoActivityWhenPausedOrUninstalled(): boolean {
  return (
    !(uninstalled || isPaused()) ||
    (timerId === 0 && !checkActive && checkTimeoutId === 0)
  )
}

export function invRetryBudgetRespected(): boolean {
  return retries0 <= MAX_RETRIES && retries1 <= MAX_RETRIES
}

export function invNoWorkScheduledOrCheckedWhenNothingWaiting(): boolean {
  return !scheduledWithNoWaiters && !checkedWithNoWaiters
}

export function invNoBackoffStuckWhenIdleWithoutWaiters(): boolean {
  if (timers.scheduledCount >= timers.maxTimers) return true
  if (
    !uninstalled &&
    !isPaused() &&
    waitingCount() === 0 &&
    !checkActive &&
    timerId === 0
  ) {
    return failedChecks === 0
  }
  return true
}

export function invNoRetryAfterUninstall(): boolean {
  return !retriedAfterUninstall
}

export function invCheckTimeoutRequiresActiveCheck(): boolean {
  return checkTimeoutId === 0 || checkActive
}
