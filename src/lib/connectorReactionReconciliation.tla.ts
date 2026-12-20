/**
 * Formal TLA-ts spec for `src/lib/connectorReactionReconciliation.ts`.
 *
 * Uses `FormalTimers` and `FormalNetwork` to explore out-of-order HTTP
 * responses, socket frames, event-loop timer jitter past `expiresAt`, and
 * failure rollbacks (covering PR #5698 fixes).
 */

import { FormalNetwork } from "../tla/env/network.ts"
import { FormalTimers } from "../tla/env/timers.ts"

const timers = new FormalTimers(2, 2)
const net = new FormalNetwork(2)

let latestSeq = 0
let hasIntent = false
let intentSeq = 0
let intentDesired = ""
let intentPrevious = ""
let intentAck = false
let intentConfirmable = false
let intentExpiresAt = 0

let seenEmpty = false
let seenA = false
let seenB = false

let visible = ""
let req1Id = 0
let req1Value = ""
let req2Id = 0
let req2Value = ""

let lastFailOutcome = "none" // "none" | "null" | "acknowledged" | "rollback"
let lastFailExpired = false
let lastFailAck = false

function isSeen(emoji: string): boolean {
  if (emoji === "") return seenEmpty
  if (emoji === "A") return seenA
  return seenB
}

function markSeen(emoji: string): void {
  if (emoji === "") seenEmpty = true
  else if (emoji === "A") seenA = true
  else seenB = true
}

function beginTap(desired: string): void {
  if (latestSeq >= 2) return
  const reqId = net.send("react", latestSeq + 1, desired)
  if (reqId === 0) return
  latestSeq = latestSeq + 1
  const held = visible
  const confirmable = desired !== held && !isSeen(desired)
  markSeen(held)
  markSeen(desired)
  hasIntent = true
  intentSeq = latestSeq
  intentDesired = desired
  intentPrevious = held
  intentAck = false
  intentConfirmable = confirmable
  intentExpiresAt = timers.clock + 1
  timers.schedule("expire", 1)
  visible = desired
  if (latestSeq === 1) {
    req1Id = reqId
    req1Value = desired
  } else {
    req2Id = reqId
    req2Value = desired
  }
}

export function tapA(): void {
  beginTap("A")
}

export function tapB(): void {
  beginTap("B")
}

export function advanceClock(): void {
  timers.tick()
}

export function fireExpiryTimer(): void {
  if (!hasIntent) return
  if (timers.fireDue("expire") === 0) return
  if (timers.clock < intentExpiresAt) return
  hasIntent = false
}

function settleHttpOk(reqId: number, seq: number, msgVal: string): void {
  if (reqId === 0 || !net.settle(reqId)) return
  if (seq < latestSeq) return
  if (!hasIntent) {
    if (seq <= latestSeq) return
    visible = msgVal
    return
  }
  if (timers.clock >= intentExpiresAt) return
  if (msgVal === intentDesired) {
    intentAck = true
    visible = msgVal
    return
  }
  visible = intentDesired
}

export function reconcileHttp1(): void {
  settleHttpOk(req1Id, 1, req1Value)
}

export function reconcileHttp2(): void {
  settleHttpOk(req2Id, 2, req2Value)
}

function settleHttpFail(reqId: number, seq: number): void {
  if (reqId === 0 || !net.settle(reqId)) return
  if (!hasIntent || intentSeq !== seq) return
  const expired = timers.clock >= intentExpiresAt
  const ack = intentAck
  lastFailExpired = expired
  lastFailAck = ack
  if (expired) {
    // Mirrors failConnectorReactionIntent: preserve acknowledged after expiry,
    // otherwise return null so stale rollback never fires.
    lastFailOutcome = ack ? "acknowledged" : "null"
    return
  }
  if (ack) {
    lastFailOutcome = "acknowledged"
    return
  }
  lastFailOutcome = "rollback"
  hasIntent = false
  visible = intentPrevious
}

export function failHttp1(): void {
  settleHttpFail(req1Id, 1)
}

export function failHttp2(): void {
  settleHttpFail(req2Id, 2)
}

export function socketFrameA(): void {
  if (!hasIntent) {
    visible = "A"
    return
  }
  if (timers.clock >= intentExpiresAt) {
    hasIntent = false
    visible = "A"
    return
  }
  if (intentDesired === "A") {
    if (intentConfirmable) intentAck = true
    visible = "A"
    return
  }
  visible = intentDesired
}

export function socketStaleEmpty(): void {
  if (!hasIntent) {
    visible = ""
    return
  }
  if (timers.clock >= intentExpiresAt) {
    hasIntent = false
    visible = ""
    return
  }
  if (intentDesired === "") {
    if (intentConfirmable) intentAck = true
    visible = ""
    return
  }
  visible = intentDesired
}

export function invActiveIntentPreservesVisible(): boolean {
  if (hasIntent && timers.clock < intentExpiresAt) {
    return visible === intentDesired
  }
  return true
}

export function invNoRollbackAfterExpiry(): boolean {
  return !(lastFailExpired && lastFailOutcome === "rollback")
}

export function invNoErrorReportedForAck(): boolean {
  return !(lastFailAck && lastFailOutcome !== "acknowledged")
}
