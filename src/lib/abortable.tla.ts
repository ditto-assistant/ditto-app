/**
 * Formal TLA-ts spec for `src/lib/abortable.ts`.
 *
 * Models `abortable(signal, operation)` over `FormalNetwork`:
 * - If `signal` is already aborted, `operation` is never started and the
 *   returned promise rejects immediately without attaching a listener.
 * - If `signal` aborts while `operation` is in flight, the caller rejects
 *   immediately and the abort listener is consumed; a late resolution or
 *   rejection from `operation` does not double-settle the caller.
 * - If `operation` settles (or throws synchronously) before abort, the abort
 *   listener is removed immediately and the caller settles once.
 */

import { FormalNetwork } from "../tla/env/network.ts"

const net = new FormalNetwork(2)

type CallerState = "idle" | "pending" | "resolved" | "rejected"

let signalAborted = false
let listenerAttached = false
let operationStarted = false
let reqId = 0
let callerState: CallerState = "idle"
let settlementCount = 0
let startedWhileAborted = false
let ops = 0
const MAX_OPS = 4

export function abortSignal(): void {
  if (ops >= MAX_OPS || signalAborted) return
  ops = ops + 1
  signalAborted = true
  if (listenerAttached) {
    listenerAttached = false
    if (callerState === "pending") {
      callerState = "rejected"
      settlementCount = settlementCount + 1
    }
  }
}

export function callAbortable(): void {
  if (ops >= MAX_OPS || callerState !== "idle") return
  ops = ops + 1
  if (signalAborted) {
    callerState = "rejected"
    settlementCount = settlementCount + 1
    return
  }
  listenerAttached = true
  operationStarted = true
  if (signalAborted) {
    startedWhileAborted = true
  }
  reqId = net.send("op", 1, "abortable")
  callerState = "pending"
}

export function callAbortableSyncThrow(): void {
  if (ops >= MAX_OPS || callerState !== "idle") return
  ops = ops + 1
  if (signalAborted) {
    callerState = "rejected"
    settlementCount = settlementCount + 1
    return
  }
  listenerAttached = true
  operationStarted = true
  // Synchronous throw inside `try { operation() } catch { cleanup(); reject() }`
  listenerAttached = false
  callerState = "rejected"
  settlementCount = settlementCount + 1
}

export function operationResolves(): void {
  if (ops >= MAX_OPS || reqId === 0) return
  ops = ops + 1
  const req = net.settle(reqId)
  if (!req) return
  reqId = 0
  listenerAttached = false
  if (callerState === "pending") {
    callerState = "resolved"
    settlementCount = settlementCount + 1
  }
}

export function operationRejects(): void {
  if (ops >= MAX_OPS || reqId === 0) return
  ops = ops + 1
  const req = net.settle(reqId)
  if (!req) return
  reqId = 0
  listenerAttached = false
  if (callerState === "pending") {
    callerState = "rejected"
    settlementCount = settlementCount + 1
  }
}

export function invNeverStartsWhenPreAborted(): boolean {
  return !startedWhileAborted
}

export function invSettlesAtMostOnce(): boolean {
  return settlementCount <= 1
}

export function invListenerDetachedOnceSettled(): boolean {
  return callerState === "pending" || !listenerAttached
}

export function invResolvedImpliesOperationStarted(): boolean {
  return callerState !== "resolved" || operationStarted
}
