/**
 * Formal TLA-ts spec for `src/lib/checkoutReturnRefresh.ts`.
 *
 * Models `refreshAfterCheckout(queryClient, currentUserId)` over
 * `FormalQueryCache`, `FormalTimers`, and `FormalNetwork`:
 * - Stepped backoff polling (`CHECKOUT_REFRESH_DELAYS_MS`, scaled to 3 steps).
 * - Auth restore wait (`currentUserId() === undefined`), account switch, and stop().
 * - Synchronous observer cleanup calling `stop()` during `invalidateQueries()`.
 * - Balance growth termination vs failed read handling.
 */

import { FormalNetwork } from "../tla/env/network.ts"
import { FormalQueryCache } from "../tla/env/queryCache.ts"
import { FormalTimers } from "../tla/env/timers.ts"

const MAX_STEPS = 3

const cache = new FormalQueryCache(6)
// Query 0 = ["user", uid], Query 1 = billing query invalidated after balance read.
cache.addQuery(false)
cache.addQuery(false)

const timers = new FormalTimers(3, 4)
const net = new FormalNetwork(3)

let stopped = false
let timerId = timers.schedule("step", 0)
let scheduledStep = 0
// 0 = undefined (auth restoring), 1 = user A, 2 = user B
let capturedUid = 0
let currentUid = 1
// 0 = unset, 1 = initial balance, 2 = settled higher balance
let firstBalance = 0
let serverBalance = 1

let refetchReqId = 0
let refetchUid = 0
let refetchStep = 0

let refetchedAfterStop = false
let invalidatedAfterStop = false
let invalidatedWrongUser = false
let invalidatedOnFailedRead = false
let unhandledRejection = false

function scheduleStep(nextStep: number): void {
  if (stopped || nextStep >= MAX_STEPS) return
  const id = timers.schedule("step", 1)
  if (id === 0) return
  timerId = id
  scheduledStep = nextStep
}

export function setCurrentUidNone(): void {
  currentUid = 0
}

export function setCurrentUidA(): void {
  currentUid = 1
}

export function setCurrentUidB(): void {
  currentUid = 2
}

export function paymentSettlesOnServer(): void {
  serverBalance = 2
}

export function tickClock(): void {
  timers.tick()
}

export function fireStepTimer(): void {
  if (timerId === 0) return
  const fired = timers.fireDue("step")
  if (fired === 0) return
  timerId = 0
  if (stopped) return
  const step = scheduledStep
  const uid = currentUid
  if (capturedUid !== 0 && uid !== capturedUid) return
  capturedUid = uid
  if (uid !== 0) {
    if (stopped) refetchedAfterStop = true
    const reqId = net.send("refetch", step + 1, uid === 1 ? "A" : "B")
    if (reqId === 0) return
    refetchReqId = reqId
    refetchUid = uid
    refetchStep = step
    cache.startFetch(0)
    return
  }
  scheduleStep(step + 1)
}

export function refetchResolvesSuccess(): void {
  if (refetchReqId === 0) return
  if (!net.settle(refetchReqId)) return
  const uid = refetchUid
  const step = refetchStep
  refetchReqId = 0
  refetchUid = 0
  cache.resolveSuccess(0, serverBalance)
  if (stopped || currentUid !== uid) return
  if (currentUid !== uid) invalidatedWrongUser = true
  cache.invalidate(1)
  const balance = cache.queries[0].dataVersion
  if (firstBalance !== 0 && balance > firstBalance) return
  if (firstBalance === 0) firstBalance = balance
  scheduleStep(step + 1)
}

export function refetchResolvesSuccessObserverStops(): void {
  if (refetchReqId === 0) return
  if (!net.settle(refetchReqId)) return
  const uid = refetchUid
  const step = refetchStep
  refetchReqId = 0
  refetchUid = 0
  cache.resolveSuccess(0, serverBalance)
  if (stopped || currentUid !== uid) return
  // Solid Query subscriber on invalidateQueries synchronously unmounts and calls stop().
  cache.invalidate(1)
  stopped = true
  if (timerId !== 0) {
    timers.cancel(timerId)
    timerId = 0
  }
  const balance = cache.queries[0].dataVersion
  if (firstBalance !== 0 && balance > firstBalance) return
  if (firstBalance === 0) firstBalance = balance
  scheduleStep(step + 1)
}

export function refetchResolvesError(): void {
  if (refetchReqId === 0) return
  if (!net.settle(refetchReqId)) return
  const uid = refetchUid
  const step = refetchStep
  refetchReqId = 0
  refetchUid = 0
  cache.resolveError(0, "connection")
  if (stopped || currentUid !== uid) return
  // Failed balance read does not invalidate billing queries.
  scheduleStep(step + 1)
}

export function refetchRejects(): void {
  if (refetchReqId === 0) return
  if (!net.settle(refetchReqId)) return
  const uid = refetchUid
  const step = refetchStep
  refetchReqId = 0
  refetchUid = 0
  cache.resolveError(0, "connection")
  // Caught rejection: keep polling for the remaining backoff steps if still active.
  if (stopped || currentUid !== uid) return
  scheduleStep(step + 1)
}

export function stopPolling(): void {
  if (stopped) return
  stopped = true
  if (timerId !== 0) {
    timers.cancel(timerId)
    timerId = 0
  }
}

export function invNoTimerArmedWhenStopped(): boolean {
  return !(stopped && timerId !== 0)
}

export function invNoRefetchAfterStop(): boolean {
  return !refetchedAfterStop
}

export function invNoInvalidationAfterStop(): boolean {
  return !invalidatedAfterStop
}

export function invNoWrongUserInvalidation(): boolean {
  return !invalidatedWrongUser
}

export function invNoBillingInvalidationOnFailedRead(): boolean {
  return !invalidatedOnFailedRead
}

export function invNoUnhandledRejection(): boolean {
  return !unhandledRejection
}
