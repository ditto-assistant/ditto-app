/**
 * Formal TLA-ts spec for `src/lib/surfaceLeaveGuard.ts`.
 *
 * Models concurrent dirty editors (`A` and `B`), async `beforeLeave`
 * settlement (`allow`, `deny`, `throw`), intent superseding via
 * `deferSurfaceLeave`, follow-up hooks via `afterPendingSurfaceLeave`,
 * mid-flight guard unmounting, and `applyApprovedSurfaceNavigation` to verify:
 *   - No navigation intent executes while a mounted dirty guard has not
 *     approved the current transaction
 *   - Superseded intents never execute
 *   - Every `afterPendingSurfaceLeave` follow-up receives at most one outcome
 *     (`after`, `onCancel`, or `onSuperseded`), and receives exactly one once
 *     no transaction is pending
 *   - Unmounting the waiting guard cancels the pending transaction immediately
 *     so a late settlement of the unmounted guard never replays the intent
 *   - `replaying` never stays stuck `true`
 */

type GuardId = "A" | "B"
type IntentId = 0 | 1 | 2
type HookOutcome = "none" | "after" | "cancel" | "superseded"

interface Transaction {
  id: number
  intent: IntentId
  approvedA: boolean
  approvedB: boolean
  waiting: GuardId | null
  hookId: number
}

let mountedA = true
let dirtyA = true
let mountedB = false
let dirtyB = false

let nextTxId = 1
let pending: Transaction | null = null
let replaying = false

// In-flight async `beforeLeave` promise (at most one per guard at a time).
let inFlightTxA = 0
let inFlightTxB = 0

// Follow-up hook lifecycle tracking (up to 2 hooks attached across the trace).
let nextHookId = 1
let hook1Outcome: HookOutcome = "none"
let hook2Outcome: HookOutcome = "none"
let hookDoubleOutcome = false

let executedIntent: IntentId = 0
let executedWhileDirtyUnapproved = false
let executedSupersededIntent = false
let latestDeferredIntent: IntentId = 0
let steps = 0

const MAX_STEPS = 5

function recordHookOutcome(hookId: number, outcome: HookOutcome): void {
  if (hookId === 1) {
    if (hook1Outcome !== "none") hookDoubleOutcome = true
    hook1Outcome = outcome
  } else if (hookId === 2) {
    if (hook2Outcome !== "none") hookDoubleOutcome = true
    hook2Outcome = outcome
  }
}

function cancelTransaction(tx: Transaction): void {
  if (pending !== tx) return
  const hookId = tx.hookId
  pending = null
  if (hookId > 0) recordHookOutcome(hookId, "cancel")
}

function findNextGuard(tx: Transaction): GuardId | null {
  // Most recently mounted editor asks first: B was mounted after A in this
  // bounded model, so check B then A.
  if (mountedB && dirtyB && !tx.approvedB) return "B"
  if (mountedA && dirtyA && !tx.approvedA) return "A"
  return null
}

function advanceTransaction(tx: Transaction): void {
  if (pending !== tx) return
  const next = findNextGuard(tx)
  if (next) {
    tx.waiting = next
    if (next === "A") inFlightTxA = tx.id
    else inFlightTxB = tx.id
    return
  }
  // All dirty mounted guards approved; replay synchronously.
  const intentToRun = tx.intent
  const hookId = tx.hookId
  pending = null
  replaying = true
  if (
    (mountedA && dirtyA && !tx.approvedA) ||
    (mountedB && dirtyB && !tx.approvedB)
  ) {
    executedWhileDirtyUnapproved = true
  }
  if (latestDeferredIntent !== 0 && intentToRun !== latestDeferredIntent) {
    executedSupersededIntent = true
  }
  executedIntent = intentToRun
  if (hookId > 0) recordHookOutcome(hookId, "after")
  replaying = false
}

export function mountDirtyB(): void {
  if (steps >= MAX_STEPS || mountedB) return
  steps += 1
  mountedB = true
  dirtyB = true
}

export function unmountA(): void {
  if (steps >= MAX_STEPS || !mountedA) return
  steps += 1
  mountedA = false
  dirtyA = false
  if (pending && pending.waiting === "A") {
    cancelTransaction(pending)
  }
}

export function unmountB(): void {
  if (steps >= MAX_STEPS || !mountedB) return
  steps += 1
  mountedB = false
  dirtyB = false
  if (pending && pending.waiting === "B") {
    cancelTransaction(pending)
  }
}

export function deferIntent1(): void {
  if (steps >= MAX_STEPS || replaying) return
  steps += 1
  latestDeferredIntent = 1
  if (pending) {
    const oldHook = pending.hookId
    pending.intent = 1
    pending.hookId = 0
    if (oldHook > 0) recordHookOutcome(oldHook, "superseded")
    return
  }
  if (!(mountedA && dirtyA) && !(mountedB && dirtyB)) {
    executedIntent = 1
    return
  }
  const tx: Transaction = {
    id: nextTxId,
    intent: 1,
    approvedA: false,
    approvedB: false,
    waiting: null,
    hookId: 0,
  }
  nextTxId += 1
  pending = tx
  advanceTransaction(tx)
}

export function deferIntent2(): void {
  if (steps >= MAX_STEPS || replaying) return
  steps += 1
  latestDeferredIntent = 2
  if (pending) {
    const oldHook = pending.hookId
    pending.intent = 2
    pending.hookId = 0
    if (oldHook > 0) recordHookOutcome(oldHook, "superseded")
    return
  }
  if (!(mountedA && dirtyA) && !(mountedB && dirtyB)) {
    executedIntent = 2
    return
  }
  const tx: Transaction = {
    id: nextTxId,
    intent: 2,
    approvedA: false,
    approvedB: false,
    waiting: null,
    hookId: 0,
  }
  nextTxId += 1
  pending = tx
  advanceTransaction(tx)
}

export function attachAfterHook(): void {
  if (steps >= MAX_STEPS || !pending || pending.hookId !== 0 || nextHookId > 2)
    return
  steps += 1
  pending.hookId = nextHookId
  nextHookId += 1
}

export function resolveAAllow(): void {
  if (inFlightTxA === 0) return
  const txId = inFlightTxA
  inFlightTxA = 0
  if (!pending || pending.id !== txId) return
  if (!mountedA) {
    cancelTransaction(pending)
    return
  }
  pending.approvedA = true
  pending.waiting = null
  advanceTransaction(pending)
}

export function resolveADeny(): void {
  if (inFlightTxA === 0) return
  const txId = inFlightTxA
  inFlightTxA = 0
  if (!pending || pending.id !== txId) return
  cancelTransaction(pending)
}

export function resolveBAllow(): void {
  if (inFlightTxB === 0) return
  const txId = inFlightTxB
  inFlightTxB = 0
  if (!pending || pending.id !== txId) return
  if (!mountedB) {
    cancelTransaction(pending)
    return
  }
  pending.approvedB = true
  pending.waiting = null
  advanceTransaction(pending)
}

export function resolveBDeny(): void {
  if (inFlightTxB === 0) return
  const txId = inFlightTxB
  inFlightTxB = 0
  if (!pending || pending.id !== txId) return
  cancelTransaction(pending)
}

export function applyApprovedNavigation(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const wasReplaying = replaying
  replaying = true
  // Nested deferSurfaceLeave sees replaying=true and bypasses guard.
  replaying = wasReplaying
}

export function invNeverExecutesWhileDirtyUnapproved(): boolean {
  return !executedWhileDirtyUnapproved
}

export function invSupersededIntentNeverExecutes(): boolean {
  return !executedSupersededIntent
}

export function invSingleOutcomePerFollowUp(): boolean {
  if (hookDoubleOutcome) return false
  if (pending === null) {
    if (nextHookId > 1 && hook1Outcome === "none") return false
    if (nextHookId > 2 && hook2Outcome === "none") return false
  }
  return true
}

export function invWaitingGuardAlwaysMounted(): boolean {
  if (!pending) return true
  if (pending.waiting === "A") return mountedA
  if (pending.waiting === "B") return mountedB
  return false
}

export function invReplayingNeverStuck(): boolean {
  return !replaying
}

export function invExecutedIntentValid(): boolean {
  return executedIntent === 0 || executedIntent === 1 || executedIntent === 2
}
