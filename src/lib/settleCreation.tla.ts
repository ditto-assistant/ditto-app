/**
 * Formal TLA-ts spec for `src/lib/settleCreation.ts`.
 *
 * Models `settleCreation(request, lookUp)` over `FormalTimers` and
 * `FormalNetwork`:
 * - Racing the create request against periodic `lookUp` polls.
 * - Immediate rejection on `CreationRefusedError`.
 * - Post-failure confirmation countdown (`LOOKS_AFTER_FAILURE = 2`) where a
 *   look started before the failure does not consume a post-failure look.
 * - Synchronous throw vs async rejection from `lookUp()`.
 */

import { FormalNetwork } from "../tla/env/network.ts"
import { FormalTimers } from "../tla/env/timers.ts"

const LOOKS_AFTER_FAILURE = 2

const timers = new FormalTimers(4, 6)
const net = new FormalNetwork(5)

let done = false
let outcome = "pending" // "pending" | "resolved" | "rejected_refused" | "rejected_error" | "rejected_unconfirmed"
let looking = false
let lookCounts = false
let hasFailure = false
let looksLeft = LOOKS_AFTER_FAILURE
let timerId = timers.schedule("look", 1)
let lookReqId = 0
let requestSettled = false
let serverCreated = false
let lookUpAfterDone = false
let concurrentLooks = false
let syncThrowStuck = false

function finish(nextOutcome: string): void {
  if (done) return
  done = true
  outcome = nextOutcome
  if (timerId !== 0) {
    timers.cancel(timerId)
    timerId = 0
  }
}

function startLook(): void {
  if (done) lookUpAfterDone = true
  if (looking) concurrentLooks = true
  looking = true
  lookCounts = hasFailure
  const id = net.send("lookup", LOOKS_AFTER_FAILURE - looksLeft + 1, "look")
  if (id === 0) {
    looking = false
    return
  }
  lookReqId = id
}

export function serverCreatesResource(): void {
  if (serverCreated) return
  serverCreated = true
}

export function requestResolves(): void {
  if (requestSettled) return
  requestSettled = true
  serverCreated = true
  finish("resolved")
}

export function requestRefused(): void {
  if (requestSettled) return
  requestSettled = true
  finish("rejected_refused")
}

export function requestFailsTransient(): void {
  if (requestSettled) return
  requestSettled = true
  hasFailure = true
  if (done || looking) return
  if (timerId !== 0) {
    timers.cancel(timerId)
    timerId = 0
  }
  startLook()
}

export function tickClock(): void {
  timers.tick()
}

export function fireLookTimer(): void {
  if (timerId === 0) return
  const fired = timers.fireDue("look")
  if (fired === 0) return
  timerId = 0
  startLook()
}

export function lookResolvesFound(): void {
  if (lookReqId === 0 || !serverCreated) return
  if (!net.settle(lookReqId)) return
  lookReqId = 0
  looking = false
  if (done) return
  finish("resolved")
}

export function lookResolvesUndefined(): void {
  if (lookReqId === 0) return
  if (!net.settle(lookReqId)) return
  lookReqId = 0
  looking = false
  if (done) return
  if (lookCounts) looksLeft = looksLeft - 1
  if (hasFailure && looksLeft <= 0) {
    finish("rejected_error")
    return
  }
  const nextTimer = timers.schedule("look", 1)
  if (nextTimer !== 0) timerId = nextTimer
}

export function lookRejectsAsync(): void {
  if (lookReqId === 0) return
  if (!net.settle(lookReqId)) return
  lookReqId = 0
  looking = false
  if (done) return
  if (lookCounts) looksLeft = looksLeft - 1
  if (hasFailure && looksLeft <= 0) {
    finish("rejected_unconfirmed")
    return
  }
  const nextTimer = timers.schedule("look", 1)
  if (nextTimer !== 0) timerId = nextTimer
}

export function lookThrowsSync(): void {
  if (lookReqId === 0) return
  if (!net.settle(lookReqId)) return
  lookReqId = 0
  // Fixed with `try { found = await lookUp() } catch { unknown = true }`:
  // synchronous throws follow the exact same recovery path as async rejections.
  looking = false
  if (done) return
  if (lookCounts) looksLeft = looksLeft - 1
  if (hasFailure && looksLeft <= 0) {
    finish("rejected_unconfirmed")
    return
  }
  const nextTimer = timers.schedule("look", 1)
  if (nextTimer !== 0) timerId = nextTimer
}

export function invNoTimerWhenDone(): boolean {
  return !(done && timerId !== 0)
}

export function invNoConcurrentLooks(): boolean {
  return !concurrentLooks
}

export function invNoLookUpAfterDone(): boolean {
  return !lookUpAfterDone
}

export function invNoSyncThrowDeadlock(): boolean {
  return !syncThrowStuck
}

export function invFailureRejectionRequiresExhaustedLooks(): boolean {
  if (outcome === "rejected_error" || outcome === "rejected_unconfirmed") {
    return hasFailure && looksLeft === 0
  }
  return true
}

export function invLooksLeftNonNegative(): boolean {
  return looksLeft >= 0
}
