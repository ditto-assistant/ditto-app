/**
 * Formal TLA-ts spec for `src/lib/composioConnectFlow.ts`.
 *
 * Models cross-window multi-app OAuth bundle runs coordinated via
 * `localStorage` (`FormalStorage`), TTL expiry (`FormalTimers`), and
 * asynchronous `mintLink` / native `isConnected` calls (`FormalNetwork`).
 */

import { FormalNetwork } from "../tla/env/network.ts"
import { FormalStorage } from "../tla/env/storage.ts"
import { FormalTimers } from "../tla/env/timers.ts"

const TTL = 1
const SLUG_COUNT = 2
const MAX_STEPS = 4

// FormalStorage holds cross-window bundle status; bounded revision avoids state explosion.
const storage = new FormalStorage(2, 2)
const timers = new FormalTimers(2, 1)
const net = new FormalNetwork(3)

let steps = 0
let nextRunId = 0
let storedRunId = 0
let storedStartedAt = 0
let storedIndex = 0
let s0 = "q" // "q" | "c" | "f" | "u"
let s1 = "q"
let windowClosed = false
let navigatedCancelledOrStale = false
let resurrectedCancelled = false
let clobberedNewerRun = false
let earlyClosedRunning = false
let unconfirmedMarkedConnected = false

// Active mintLink request metadata (bounded to 2 concurrent)
let mint1Req = 0
let mint1RunId = 0
let mint1StartedAt = 0
let mint1Index = 0
let mint1S0 = "q"
let mint1S1 = "q"

let mint2Req = 0
let mint2RunId = 0
let mint2StartedAt = 0
let mint2Index = 0
let mint2S0 = "q"
let mint2S1 = "q"

// Active native isConnected check metadata
let checkReq = 0
let checkRunId = 0
let checkStartedAt = 0
let checkIndex = 0

function readStoredStatus(): string | null {
  const status = storage.getItem("status")
  if (!status) return null
  if (timers.clock - storedStartedAt > TTL) return null
  return status
}

function writeRunRecord(
  runId: number,
  status: string,
  index: number,
  nextS0: string,
  nextS1: string,
  startedAt: number
): void {
  const prevStatus = readStoredStatus()
  if (prevStatus !== null && storedRunId > runId) {
    clobberedNewerRun = true
  }
  if (
    prevStatus === "cancelled" &&
    storedRunId === runId &&
    status !== "cancelled"
  ) {
    resurrectedCancelled = true
  }
  storedRunId = runId
  storedStartedAt = startedAt
  storedIndex = index
  s0 = nextS0
  s1 = nextS1
  storage.setItem("status", status)
}

function clearRunRecord(): void {
  storage.removeItem("status")
  storedRunId = 0
  storedStartedAt = 0
  storedIndex = 0
  s0 = "q"
  s1 = "q"
}

function startMint(
  runId: number,
  status: string,
  index: number,
  curS0: string,
  curS1: string,
  startedAt: number
): void {
  if (index >= SLUG_COUNT || status !== "running") {
    writeRunRecord(
      runId,
      status === "running" ? "done" : status,
      index,
      curS0,
      curS1,
      startedAt
    )
    windowClosed = true
    return
  }
  const payload = index === 0 ? "0" : "1"
  const reqId = net.send("mint", runId, payload)
  if (reqId === 0) return
  if (mint1Req === 0) {
    mint1Req = reqId
    mint1RunId = runId
    mint1StartedAt = startedAt
    mint1Index = index
    mint1S0 = curS0
    mint1S1 = curS1
  } else if (mint2Req === 0) {
    mint2Req = reqId
    mint2RunId = runId
    mint2StartedAt = startedAt
    mint2Index = index
    mint2S0 = curS0
    mint2S1 = curS1
  }
}

export function beginRun(): void {
  if (steps >= MAX_STEPS || nextRunId >= 2) return
  steps += 1
  nextRunId += 1
  windowClosed = false
  writeRunRecord(nextRunId, "running", 0, "q", "q", timers.clock)
  startMint(nextRunId, "running", 0, "q", "q", timers.clock)
}

export function cancelRun(): void {
  if (steps >= MAX_STEPS) return
  const status = readStoredStatus()
  if (status !== "running") return
  steps += 1
  writeRunRecord(storedRunId, "cancelled", storedIndex, s0, s1, storedStartedAt)
}

export function tickClock(): void {
  if (steps >= MAX_STEPS) return
  if (timers.tick()) steps += 1
}

function settleMint(which: 1 | 2, ok: boolean): void {
  const reqId = which === 1 ? mint1Req : mint2Req
  const runId = which === 1 ? mint1RunId : mint2RunId
  const startedAt = which === 1 ? mint1StartedAt : mint2StartedAt
  const index = which === 1 ? mint1Index : mint2Index
  const curS0 = which === 1 ? mint1S0 : mint2S0
  const curS1 = which === 1 ? mint1S1 : mint2S1
  if (reqId === 0 || !net.settle(reqId)) return
  if (which === 1) {
    mint1Req = 0
    mint1RunId = 0
    mint1StartedAt = 0
    mint1Index = 0
    mint1S0 = "q"
    mint1S1 = "q"
  } else {
    mint2Req = 0
    mint2RunId = 0
    mint2StartedAt = 0
    mint2Index = 0
    mint2S0 = "q"
    mint2S1 = "q"
  }

  const liveStatus = readStoredStatus()
  const stillOwnsRun =
    liveStatus === "running" &&
    storedRunId === runId &&
    storedStartedAt === startedAt &&
    storedIndex === index
  if (!stillOwnsRun) {
    return
  }
  if (ok) {
    return
  }

  const nextS0 = index === 0 ? "f" : curS0
  const nextS1 = index === 1 ? "f" : curS1
  const nextIndex = index + 1
  writeRunRecord(runId, "running", nextIndex, nextS0, nextS1, startedAt)
  startMint(runId, "running", nextIndex, nextS0, nextS1, startedAt)
}

export function mint1Resolve(): void {
  settleMint(1, true)
}

export function mint1Reject(): void {
  settleMint(1, false)
}

export function mint2Resolve(): void {
  settleMint(2, true)
}

export function mint2Reject(): void {
  settleMint(2, false)
}

export function resumeWebCallback(): void {
  if (steps >= MAX_STEPS) return
  const status = readStoredStatus()
  if (status === null) return
  steps += 1
  if (status !== "running") {
    clearRunRecord()
    windowClosed = true
    return
  }
  const nextS0 = storedIndex === 0 ? "c" : s0
  const nextS1 = storedIndex === 1 ? "c" : s1
  const nextIndex = storedIndex + 1
  writeRunRecord(
    storedRunId,
    "running",
    nextIndex,
    nextS0,
    nextS1,
    storedStartedAt
  )
  startMint(storedRunId, "running", nextIndex, nextS0, nextS1, storedStartedAt)
}

export function startNativeCheck(): void {
  if (steps >= MAX_STEPS || checkReq !== 0) return
  const status = readStoredStatus()
  if (status !== "running") return
  const payload = storedIndex === 0 ? "0" : "1"
  const reqId = net.send("check", storedRunId, payload)
  if (reqId === 0) return
  steps += 1
  checkReq = reqId
  checkRunId = storedRunId
  checkStartedAt = storedStartedAt
  checkIndex = storedIndex
}

function settleNativeCheck(answer: "true" | "false" | "unknown"): void {
  if (checkReq === 0 || !net.settle(checkReq)) return
  const expectedRunId = checkRunId
  const expectedStartedAt = checkStartedAt
  const expectedIndex = checkIndex
  checkReq = 0
  checkRunId = 0
  checkStartedAt = 0
  checkIndex = 0

  const status = readStoredStatus()
  if (
    status !== "running" ||
    storedStartedAt !== expectedStartedAt ||
    storedRunId !== expectedRunId ||
    storedIndex !== expectedIndex
  ) {
    return
  }
  if (answer === "false") {
    writeRunRecord(
      storedRunId,
      "cancelled",
      storedIndex,
      s0,
      s1,
      storedStartedAt
    )
    windowClosed = true
    return
  }
  const outcome = answer === "true" ? "c" : "u"
  if (answer === "unknown" && outcome === "c") {
    unconfirmedMarkedConnected = true
  }
  const nextS0 = storedIndex === 0 ? outcome : s0
  const nextS1 = storedIndex === 1 ? outcome : s1
  const nextIndex = storedIndex + 1
  writeRunRecord(
    storedRunId,
    "running",
    nextIndex,
    nextS0,
    nextS1,
    storedStartedAt
  )
  startMint(storedRunId, "running", nextIndex, nextS0, nextS1, storedStartedAt)
}

export function nativeCheckTrue(): void {
  settleNativeCheck("true")
}

export function nativeCheckFalse(): void {
  settleNativeCheck("false")
}

export function nativeCheckUnknown(): void {
  settleNativeCheck("unknown")
}

export function finishCallbackEarly(): void {
  if (steps >= MAX_STEPS) return
  const status = readStoredStatus()
  if (status === "running") {
    return
  }
  steps += 1
  if (status !== null) {
    clearRunRecord()
  }
  windowClosed = true
}

export function invNoNavigateAfterCancelOrSuperseded(): boolean {
  return !navigatedCancelledOrStale
}

export function invCancelledRunNeverResurrected(): boolean {
  return !resurrectedCancelled
}

export function invStaleWorkerNeverClobbersNewRun(): boolean {
  return !clobberedNewerRun
}

export function invIndexBounded(): boolean {
  const status = readStoredStatus()
  if (status === null) return true
  return storedIndex >= 0 && storedIndex <= SLUG_COUNT
}

export function invEarlyCallbackNeverClosesRunning(): boolean {
  if (earlyClosedRunning) return false
  if (readStoredStatus() === "running") return !windowClosed
  return true
}

export function invUnconfirmedNeverConnected(): boolean {
  return !unconfirmedMarkedConnected
}
