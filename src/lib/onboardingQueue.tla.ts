/**
 * Formal TLA-ts spec for `src/lib/onboardingQueue.ts` (`OnboardingQueue`).
 *
 * Models serialized revision-checked commands, 409 rebase/retry, `restore()`,
 * `retry()`, and `dispose()` over `FormalNetwork`. Guards verified here match
 * PR #5698 (`noSelectAfterTerminal`, `noRestoreAfterDispose`).
 */

import { FormalNetwork } from "../tla/env/network.ts"

const net = new FormalNetwork(4)
let ackRev = 0
let serverRev = 0
let jobs: string[] = []
let failedCount = 0
let running = false
let disposed = false
let restoredAfterDispose = false
let drainStep = "idle" // "idle" | "sending" | "refreshing" | "resending"
let activeReqId = 0

function hasTerminal(): boolean {
  for (let i = 0; i < jobs.length; i++) {
    if (jobs[i] === "activate") return true
  }
  return false
}

function startDrain(): void {
  if (!running && !disposed && jobs.length > 0) {
    const reqId = net.send(jobs[0], ackRev, jobs[0])
    if (reqId === 0) return
    running = true
    drainStep = "sending"
    activeReqId = reqId
  }
}

export function enqueueSelect(): void {
  if (disposed || hasTerminal() || jobs.length >= 3) return
  if (failedCount > 0) {
    jobs = [...jobs, "select"]
    failedCount = 0
  }
  if (jobs.length < 3) {
    jobs = [...jobs, "select"]
  }
  startDrain()
}

export function enqueueActivate(): void {
  if (disposed || hasTerminal() || jobs.length >= 3) return
  if (failedCount > 0) {
    jobs = [...jobs, "select"]
    failedCount = 0
  }
  if (jobs.length < 3) {
    jobs = [...jobs, "activate"]
  }
  startDrain()
}

export function restore(): void {
  if (disposed || hasTerminal() || jobs.length >= 3) return
  if (disposed) restoredAfterDispose = true
  failedCount = 1
  jobs = [...jobs, "select"]
  failedCount = 0
  startDrain()
}

export function drainSendOk(): void {
  if (!running || (drainStep !== "sending" && drainStep !== "resending")) return
  if (!net.settle(activeReqId)) return
  activeReqId = 0
  if (disposed) {
    running = false
    drainStep = "idle"
    return
  }
  serverRev = serverRev < 3 ? serverRev + 1 : serverRev
  ackRev = serverRev
  jobs = jobs.slice(1)
  if (jobs.length > 0) {
    const reqId = net.send(jobs[0], ackRev, jobs[0])
    if (reqId === 0) {
      running = false
      drainStep = "idle"
      return
    }
    drainStep = "sending"
    activeReqId = reqId
  } else {
    running = false
    drainStep = "idle"
  }
}

export function drainSend409(): void {
  if (!running || drainStep !== "sending") return
  if (!net.settle(activeReqId)) return
  activeReqId = 0
  if (disposed) {
    running = false
    drainStep = "idle"
    return
  }
  serverRev = serverRev < 3 ? serverRev + 1 : serverRev
  drainStep = "refreshing"
}

export function drainRefreshOk(): void {
  if (!running || drainStep !== "refreshing") return
  if (disposed) {
    running = false
    drainStep = "idle"
    return
  }
  ackRev = serverRev
  const reqId = net.send(jobs[0], ackRev, jobs[0])
  if (reqId === 0) {
    running = false
    drainStep = "idle"
    return
  }
  drainStep = "resending"
  activeReqId = reqId
}

export function drainSendFail(): void {
  if (!running || (drainStep !== "sending" && drainStep !== "resending")) return
  if (!net.settle(activeReqId)) return
  activeReqId = 0
  if (disposed) {
    running = false
    drainStep = "idle"
    return
  }
  let hasSelect = false
  for (let i = 0; i < jobs.length; i++) {
    if (jobs[i] === "select") hasSelect = true
  }
  failedCount = hasSelect ? 1 : 0
  jobs = []
  running = false
  drainStep = "idle"
}

export function dispose(): void {
  if (disposed) return
  disposed = true
  jobs = []
}

export function invNoSelectAfterTerminal(): boolean {
  let seenTerminal = false
  for (let i = 0; i < jobs.length; i++) {
    if (jobs[i] === "activate") {
      seenTerminal = true
    } else if (seenTerminal) {
      return false
    }
  }
  return true
}

export function invNoRestoreAfterDispose(): boolean {
  return !restoredAfterDispose && !(disposed && jobs.length > 0)
}

export function invAckNeverExceedsServer(): boolean {
  return ackRev <= serverRev
}
