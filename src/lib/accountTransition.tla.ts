/**
 * Formal TLA-ts spec for `src/lib/accountTransition.ts`.
 *
 * Models `runAccountTransition` and `registerAccountTransitionParticipant`:
 * - Multiple mounted participants whose readiness can change while awaiting
 *   `waitUntilReady()` (e.g. a new participant mounts or an existing one starts
 *   composing, forcing the readiness loop to restart).
 * - `shouldRun()` becoming false before or after waiting.
 * - Synchronous `isolate()` failure rolling back already-isolated participants
 *   in reverse order.
 * - `restore()` idempotency and `mayRestore()` guard.
 */

let p1Mounted = true
let p1Ready = true
let p1Isolated = false

let p2Mounted = false
let p2Ready = true
let p2Isolated = false

// Transition state machine: "idle" | "waiting" | "done" | "aborted" | "failed"
let phase = "idle"
let snapshotP1 = false
let snapshotP2 = false

let shouldRunFlag = true
let mayRestoreFlag = true
let restored = false
let restoreCalls = 0
let accountChanged = false
let changeViolatedPrecondition = false

let ops = 0
const MAX_OPS = 4

export function startTransition(): void {
  if (ops >= MAX_OPS || phase !== "idle") return
  ops = ops + 1
  if (!shouldRunFlag) {
    phase = "aborted"
    return
  }
  snapshotP1 = p1Mounted
  snapshotP2 = p2Mounted
  phase = "waiting"
}

export function mountP2(): void {
  if (ops >= MAX_OPS || p2Mounted) return
  ops = ops + 1
  p2Mounted = true
  p2Ready = true
}

export function unmountP2(): void {
  if (ops >= MAX_OPS || !p2Mounted) return
  ops = ops + 1
  p2Mounted = false
  p2Isolated = false
}

export function toggleP1Ready(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  p1Ready = !p1Ready
}

export function cancelShouldRun(): void {
  if (ops >= MAX_OPS || !shouldRunFlag) return
  ops = ops + 1
  shouldRunFlag = false
}

export function disableMayRestore(): void {
  if (ops >= MAX_OPS || !mayRestoreFlag) return
  ops = ops + 1
  mayRestoreFlag = false
}

export function completeWaitSuccess(): void {
  if (phase !== "waiting") return
  // Restart loop if participant set changed or any snapshot participant is unready.
  if (
    snapshotP1 !== p1Mounted ||
    snapshotP2 !== p2Mounted ||
    (snapshotP1 && !p1Ready) ||
    (snapshotP2 && !p2Ready)
  ) {
    if (!shouldRunFlag) {
      phase = "aborted"
      return
    }
    snapshotP1 = p1Mounted
    snapshotP2 = p2Mounted
    return
  }
  if (!shouldRunFlag) {
    phase = "aborted"
    return
  }
  // Isolate all snapshot participants and apply account change.
  if (snapshotP1) p1Isolated = true
  if (snapshotP2) p2Isolated = true
  if (
    (p1Mounted && (!p1Ready || !p1Isolated)) ||
    (p2Mounted && (!p2Ready || !p2Isolated))
  ) {
    changeViolatedPrecondition = true
  }
  accountChanged = true
  phase = "done"
}

export function completeWaitChangeThrows(): void {
  if (phase !== "waiting") return
  if (
    snapshotP1 !== p1Mounted ||
    snapshotP2 !== p2Mounted ||
    (snapshotP1 && !p1Ready) ||
    (snapshotP2 && !p2Ready)
  ) {
    return
  }
  if (!shouldRunFlag) {
    phase = "aborted"
    return
  }
  if (snapshotP1) p1Isolated = true
  if (snapshotP2) p2Isolated = true
  // Synchronous failure in `change(restore)` invokes `restore()`.
  if (!restored && mayRestoreFlag) {
    restored = true
    restoreCalls = restoreCalls + 1
    if (snapshotP2) p2Isolated = false
    if (snapshotP1) p1Isolated = false
  }
  phase = "failed"
}

export function callRestoreAfterDone(): void {
  if (ops >= MAX_OPS || phase !== "done") return
  ops = ops + 1
  if (restored || !mayRestoreFlag) return
  restored = true
  restoreCalls = restoreCalls + 1
  if (snapshotP2) p2Isolated = false
  if (snapshotP1) p1Isolated = false
}

export function invNoIsolatedOnAbort(): boolean {
  return phase !== "aborted" || (!p1Isolated && !p2Isolated && !accountChanged)
}

export function invRollbackClearsIsolationWhenAllowed(): boolean {
  if (phase !== "failed" || !mayRestoreFlag) return true
  return !p1Isolated && !p2Isolated && !accountChanged
}

export function invRestoreIsIdempotent(): boolean {
  return restoreCalls <= 1
}

export function invChangeRequiresAllSnapshotParticipantsIsolated(): boolean {
  return !changeViolatedPrecondition && (phase !== "done" || accountChanged)
}
