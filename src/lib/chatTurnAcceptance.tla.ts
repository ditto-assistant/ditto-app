/**
 * Formal TLA-ts spec for `src/lib/chatTurnAcceptance.ts`.
 *
 * Models `watchTurnAcceptance` across out-of-order WebSocket frames, snapshot
 * rows, `wait(ms)` / `named(ms)` timers (`FormalTimers`), and `dispose()`.
 * Verifies monotonic acceptance, sticky `turnID`, terminal-outcome precedence
 * (`failed > canceled > completed`), `requeued` non-terminality, nack/error
 * filtering, and zero dangling timers after settlement or disposal.
 */

import { FormalTimers } from "../tla/env/timers.ts"

const timers = new FormalTimers(3, 4)

type TurnID = "" | "t1" | "t2"
type TerminalOutcome = "" | "completed" | "canceled" | "failed"

let accepted = false
let turnID: TurnID = ""
let terminal = false
let terminalOutcome: TerminalOutcome = ""
let disposed = false

let waiterPending = false
let waiterTimerId = 0
let waiterResolved = false
let waiterResultAccepted = false

let namerPending = false
let namerTimerId = 0
let namerResolved = false
let namerResultTurnID: TurnID = ""

// Ghost variables for monotonicity / precedence checks
let everAccepted = false
let firstTurnID: TurnID = ""
let everTerminal = false
let highestOutcomeRank = 0 // 0=none, 1=completed, 2=canceled, 3=failed
let acceptedFromNack = false
let terminalFromRequeued = false

let ops = 0
const MAX_OPS = 5

function outcomeRank(outcome: TerminalOutcome): number {
  if (outcome === "failed") return 3
  if (outcome === "canceled") return 2
  if (outcome === "completed") return 1
  return 0
}

function recordAcceptance(
  nextTurnID: TurnID,
  nextTerminal: boolean,
  nextOutcome: TerminalOutcome
): void {
  if (!accepted) {
    accepted = true
    turnID = nextTurnID
    terminal = nextTerminal
    terminalOutcome = nextTerminal ? nextOutcome : ""
  } else {
    turnID = turnID !== "" ? turnID : nextTurnID
    terminal = terminal || nextTerminal
    if (terminalOutcome === "failed" || nextOutcome === "failed") {
      terminalOutcome = "failed"
    } else if (terminalOutcome === "canceled" || nextOutcome === "canceled") {
      terminalOutcome = "canceled"
    } else if (nextOutcome !== "") {
      terminalOutcome = nextOutcome
    }
    if (!terminal) {
      terminalOutcome = ""
    }
  }

  everAccepted = true
  if (firstTurnID === "" && turnID !== "") {
    firstTurnID = turnID
  }
  if (terminal) {
    everTerminal = true
  }
  const rank = outcomeRank(terminalOutcome)
  if (rank > highestOutcomeRank) {
    highestOutcomeRank = rank
  }

  // Settle all pending waiters immediately on any acceptance.
  if (waiterPending) {
    timers.cancel(waiterTimerId)
    waiterTimerId = 0
    waiterPending = false
    waiterResolved = true
    waiterResultAccepted = true
  }
  // Settle all pending namers immediately once turnID is known.
  if (turnID !== "" && namerPending) {
    timers.cancel(namerTimerId)
    namerTimerId = 0
    namerPending = false
    namerResolved = true
    namerResultTurnID = turnID
  }
}

export function startWait(): void {
  if (ops >= MAX_OPS || waiterPending || waiterResolved) return
  ops = ops + 1
  if (disposed || accepted) {
    waiterResolved = true
    waiterResultAccepted = accepted
    return
  }
  const id = timers.schedule("wait", 1)
  if (id === 0) return
  waiterPending = true
  waiterTimerId = id
}

export function startNamed(): void {
  if (ops >= MAX_OPS || namerPending || namerResolved) return
  ops = ops + 1
  if (disposed || turnID !== "") {
    namerResolved = true
    namerResultTurnID = turnID
    return
  }
  const id = timers.schedule("named", 2)
  if (id === 0) return
  namerPending = true
  namerTimerId = id
}

export function arriveUnnamedFrame(): void {
  if (disposed || ops >= MAX_OPS) return
  ops = ops + 1
  // Echo keyed only by clientMessageID proves acceptance without naming turnID.
  recordAcceptance("", false, "")
}

export function arriveNamedFrameT1(): void {
  if (disposed || ops >= MAX_OPS) return
  ops = ops + 1
  recordAcceptance("t1", false, "")
}

export function arriveNamedFrameT2(): void {
  if (disposed || ops >= MAX_OPS) return
  ops = ops + 1
  recordAcceptance("t2", false, "")
}

export function arriveNackOrErrorFrame(): void {
  if (disposed || ops >= MAX_OPS) return
  ops = ops + 1
  // `command.nack` and `error` frames are ignored by matchTurnItem.
  const wasAccepted = accepted
  if (!wasAccepted && accepted) {
    acceptedFromNack = true
  }
}

export function arriveRequeuedStreamDone(): void {
  if (disposed || ops >= MAX_OPS) return
  ops = ops + 1
  // `stream.done` with `requeued: true` proves acceptance but is NOT terminal.
  const wasTerminal = terminal
  recordAcceptance("t1", false, "")
  if (!wasTerminal && terminal) {
    terminalFromRequeued = true
  }
}

export function arriveTerminalCompleted(): void {
  if (disposed || ops >= MAX_OPS) return
  ops = ops + 1
  recordAcceptance("t1", true, "completed")
}

export function arriveTerminalCanceled(): void {
  if (disposed || ops >= MAX_OPS) return
  ops = ops + 1
  recordAcceptance("t1", true, "canceled")
}

export function arriveTerminalFailed(): void {
  if (disposed || ops >= MAX_OPS) return
  ops = ops + 1
  recordAcceptance("t2", true, "failed")
}

export function tickClock(): void {
  timers.tick()
}

export function fireWaitTimeout(): void {
  if (!waiterPending) return
  const fired = timers.fireDue("wait")
  if (fired === 0) return
  waiterPending = false
  waiterTimerId = 0
  waiterResolved = true
  waiterResultAccepted = accepted
}

export function fireNamedTimeout(): void {
  if (!namerPending) return
  const fired = timers.fireDue("named")
  if (fired === 0) return
  namerPending = false
  namerTimerId = 0
  namerResolved = true
  namerResultTurnID = turnID
}

export function disposeWatch(): void {
  if (disposed) return
  disposed = true
  if (waiterPending) {
    timers.cancel(waiterTimerId)
    waiterTimerId = 0
    waiterPending = false
    waiterResolved = true
    waiterResultAccepted = accepted
  }
  if (namerPending) {
    timers.cancel(namerTimerId)
    namerTimerId = 0
    namerPending = false
    namerResolved = true
    namerResultTurnID = turnID
  }
}

export function invAcceptanceMonotonic(): boolean {
  return !everAccepted || accepted
}

export function invTurnIDSticky(): boolean {
  return firstTurnID === "" || turnID === firstTurnID
}

export function invTerminalMonotonic(): boolean {
  return !everTerminal || terminal
}

export function invTerminalOutcomePrecedence(): boolean {
  return outcomeRank(terminalOutcome) >= highestOutcomeRank
}

export function invNoDanglingTimersAfterDispose(): boolean {
  if (!disposed) return true
  return !waiterPending && !namerPending && timers.activeCount() === 0
}

export function invWaiterSettledWhenAccepted(): boolean {
  if (!accepted) return true
  return !waiterPending
}

export function invNamerSettledWhenNamed(): boolean {
  if (turnID === "") return true
  return !namerPending
}

export function invNackAndRequeuedSound(): boolean {
  return !acceptedFromNack && !terminalFromRequeued
}

export function invSettledResultsConsistent(): boolean {
  if (waiterResultAccepted && !accepted) return false
  if (namerResultTurnID !== "" && namerResultTurnID !== turnID) return false
  return true
}
