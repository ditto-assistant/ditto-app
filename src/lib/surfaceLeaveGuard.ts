import { carryNavigationCommand } from "@/lib/surfaceNavigation"

/** A mounted editor may finish a draft before a signal-based destination change. */
interface SurfaceLeaveGuard {
  shouldBlock: () => boolean
  beforeLeave: () => Promise<boolean>
}

type Registration = SurfaceLeaveGuard
interface LeaveTransaction {
  intent: () => void
  after?: (() => void)[]
  onCancel?: (() => void)[]
  onSuperseded?: (() => void)[]
  approved: Set<Registration>
  waiting?: Registration
}

// A Files pane and a main-surface editor can both be mounted. Neither may
// silently replace the other's dirty-state protection.
const registrations = new Set<Registration>()
let pending: LeaveTransaction | undefined
let replaying = false

function cancelTransaction(transaction: LeaveTransaction): void {
  if (pending !== transaction) return
  pending = undefined
  for (const hook of transaction.onCancel ?? []) hook()
}

export function registerSurfaceLeaveGuard(
  guard: SurfaceLeaveGuard
): () => void {
  const registration = { ...guard }
  registrations.add(registration)
  return () => {
    registrations.delete(registration)
    // A completion from an unmounted editor must never navigate a newer one.
    if (pending?.waiting === registration) cancelTransaction(pending)
  }
}

async function finishLeave(transaction: LeaveTransaction): Promise<void> {
  try {
    while (pending === transaction) {
      // The most recently mounted editor asks first. Re-evaluate the registry
      // after each acknowledgment so a second dirty editor cannot be skipped.
      const guard = [...registrations]
        .reverse()
        .find(
          (candidate) =>
            !transaction.approved.has(candidate) && candidate.shouldBlock()
        )
      if (!guard) break
      transaction.waiting = guard
      const allowed = await guard.beforeLeave()
      if (pending !== transaction) return
      if (!allowed || !registrations.has(guard)) {
        cancelTransaction(transaction)
        return
      }
      transaction.approved.add(guard)
      transaction.waiting = undefined
    }
    if (pending !== transaction) return
    pending = undefined
    // Nested coordinator/home/router operations belong to this one approved
    // navigation; none should start another prompt halfway through its writes.
    replaying = true
    try {
      try {
        transaction.intent()
        for (const hook of transaction.after ?? []) hook()
      } catch {
        for (const hook of transaction.onCancel ?? []) hook()
      }
    } finally {
      replaying = false
    }
  } catch {
    // Failed saves and synchronously throwing guards keep every selection put.
    cancelTransaction(transaction)
  }
}

export function hasPendingSurfaceLeaveTransaction(): boolean {
  return pending !== undefined
}

/**
 * Run a follow-up after the currently pending leave transaction is approved
 * and its primary intent finishes, without replacing that intent. Optional
 * `onCancel` runs if the transaction cancels (denied, unmounted, or errored).
 * Both callbacks are discarded if a newer navigation replaces the intent;
 * `onSuperseded` runs then instead, for a caller holding something open.
 */
export function afterPendingSurfaceLeave(
  action: () => void,
  onCancel?: () => void,
  onSuperseded?: () => void
): boolean {
  if (!pending) return false
  pending.after ??= []
  pending.after.push(action)
  if (onCancel) {
    pending.onCancel ??= []
    pending.onCancel.push(onCancel)
  }
  if (onSuperseded) {
    pending.onSuperseded ??= []
    pending.onSuperseded.push(onSuperseded)
  }
  return true
}

export function hasBlockingSurfaceLeaveGuard(): boolean {
  if (replaying) return false
  return (
    pending !== undefined ||
    [...registrations].some((guard) => guard.shouldBlock())
  )
}

/** Returns true when the caller must defer its entire navigation operation. */
export function deferSurfaceLeave(action: () => void): boolean {
  if (replaying) return false
  if (pending) {
    // A later destination replaces the old intent while the same saves finish.
    // Discard follow-ups bound to the superseded intent.
    const superseded = pending.onSuperseded
    pending.intent = carryNavigationCommand(action)
    pending.after = undefined
    pending.onCancel = undefined
    pending.onSuperseded = undefined
    for (const hook of superseded ?? []) hook()
    return true
  }
  if (![...registrations].some((guard) => guard.shouldBlock())) return false
  // A deferred navigation command announces when (and only if) it replays.
  const transaction: LeaveTransaction = {
    intent: carryNavigationCommand(action),
    approved: new Set(),
  }
  pending = transaction
  void finishLeave(transaction)
  return true
}

export function runAfterSurfaceLeave(action: () => void): void {
  if (!deferSurfaceLeave(action)) action()
}

/** Apply a destination already accepted by Router's before-leave transaction.
 * Router commits asynchronously, after the original approval callback returns;
 * re-enter the approved scope so signal writers do not ask the same editor twice.
 * This is for incoming URL hydration only, not user navigation commands.
 */
export function applyApprovedSurfaceNavigation(action: () => void): void {
  const wasReplaying = replaying
  replaying = true
  try {
    action()
  } finally {
    replaying = wasReplaying
  }
}
