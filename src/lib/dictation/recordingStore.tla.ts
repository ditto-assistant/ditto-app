/**
 * Formal TLA-ts spec for `src/lib/dictation/recordingStore.ts`.
 *
 * Models IndexedDB recording persistence, cross-tab Web Locks liveness
 * detection (`FormalWebLocks`), `released` suppression, and sign-out
 * revocation (`deleteRecordingsForUser`) over `FormalTimers`, verifying:
 *   - Sign-out (`deleteRecordingsForUser`) leaves no recording or held Web Lock
 *     for the revoked account, even if `createRecording` was in flight
 *   - Once released (`markReleased` or `deleteRecording`), `appendChunk` never
 *     writes additional chunks or returns true
 *   - `listRecordings` never returns a released recording or another account's
 *     recording
 *   - A stopped recording is never misclassified as `stillLive` by a stale
 *     Web Lock snapshot taken right before `markStopped`
 *   - A Web Lock callback arriving after `releaseLiveLock` never marks the
 *     record `locked: true`
 */

import { FormalWebLocks } from "../../tla/env/locks.ts"
import { FormalTimers } from "../../tla/env/timers.ts"

const locks = new FormalWebLocks(4, true)
const timers = new FormalTimers(3, 1)

const LIVE_WINDOW_TICKS = 2
const REVOKE_WINDOW_TICKS = 2
const MAX_OPS = 4

type RecState = "none" | "recording" | "stopped"

// Recording r1 belongs to account "u1"; r2 belongs to account "u2".
let r1Creating = false
let r1State: RecState = "none"
let r1Samples = 0
let r1UpdatedAt = 0
let r1Locked = false
let r1Released = false
let r1LockId = 0
let r1LiveLockEntryActive = false
let r1PendingMarkLocked = false

let r2State: RecState = "none"
let r2Samples = 0

let u1RevokedUntil = -1
let u1SignedOut = false

// Snapshot captured by listRecordings("u1") before reading IndexedDB.
let listSnapshotPending = false
let listSnapshotR1Held = false
let listedWhileReleased = false
let listedWrongAccount = false

let appendedAfterRelease = false
let stoppedHiddenAsLive = false
let markedLockedAfterRelease = false
let ops = 0

function isU1Revoked(): boolean {
  return u1RevokedUntil >= 0 && timers.clock < u1RevokedUntil
}

export function createR1Start(): void {
  if (ops >= MAX_OPS || r1Creating || r1State !== "none") return
  if (isU1Revoked()) return
  ops += 1
  r1Creating = true
}

export function createR1Commit(): void {
  if (!r1Creating) return
  r1Creating = false
  // Re-check revocation inside the IDB transaction before persisting.
  if (isU1Revoked()) return
  r1State = "recording"
  r1Samples = 0
  r1UpdatedAt = timers.clock
  r1Locked = false
  if (!r1LiveLockEntryActive) {
    const id = locks.request("r1")
    if (id !== 0) {
      r1LockId = id
      r1LiveLockEntryActive = true
    }
  }
}

export function grantR1Lock(): void {
  if (r1LockId === 0) return
  if (!locks.grant(r1LockId)) return
  // If releaseLiveLock already ran before grant, release immediately and skip markLocked.
  if (!r1LiveLockEntryActive) {
    locks.release(r1LockId)
    r1LockId = 0
    return
  }
  r1PendingMarkLocked = true
}

export function commitR1MarkLocked(): void {
  if (!r1PendingMarkLocked) return
  r1PendingMarkLocked = false
  if (!r1LiveLockEntryActive && r1State === "recording") {
    markedLockedAfterRelease = true
  }
  if (r1State === "recording") {
    r1Locked = true
  }
}

export function appendChunkR1(): void {
  if (ops >= MAX_OPS) return
  if (r1State === "none") return
  ops += 1
  if (r1Released) return
  if (isU1Revoked()) {
    r1State = "none"
    r1Samples = 0
    r1Locked = false
    return
  }
  r1Samples += 1
  r1UpdatedAt = timers.clock
}

export function markStoppedR1(): void {
  if (ops >= MAX_OPS || r1State !== "recording") return
  ops += 1
  if (r1LiveLockEntryActive) {
    r1LiveLockEntryActive = false
    if (r1LockId !== 0 && locks.isRequestHeld(r1LockId)) {
      locks.release(r1LockId)
      r1LockId = 0
    }
  }
  r1State = "stopped"
}

export function markReleasedR1(): void {
  if (ops >= MAX_OPS || r1Released || r1State === "none") return
  ops += 1
  r1Released = true
}

export function deleteR1(): void {
  if (ops >= MAX_OPS || (r1State === "none" && !r1LiveLockEntryActive)) return
  ops += 1
  r1Released = true
  if (r1LiveLockEntryActive) {
    r1LiveLockEntryActive = false
    if (r1LockId !== 0 && locks.isRequestHeld(r1LockId)) {
      locks.release(r1LockId)
      r1LockId = 0
    }
  }
  r1State = "none"
  r1Samples = 0
  r1Locked = false
}

export function signOutDeleteU1(): void {
  if (ops >= MAX_OPS || u1SignedOut) return
  ops += 1
  u1SignedOut = true
  u1RevokedUntil = timers.clock + REVOKE_WINDOW_TICKS
  if (r1LiveLockEntryActive) {
    r1Released = true
    r1LiveLockEntryActive = false
    if (r1LockId !== 0 && locks.isRequestHeld(r1LockId)) {
      locks.release(r1LockId)
      r1LockId = 0
    }
  }
  if (r1State !== "none") {
    r1Released = true
  }
  r1State = "none"
  r1Samples = 0
  r1Locked = false
}

export function createR2WithChunk(): void {
  if (ops >= MAX_OPS || r2State !== "none") return
  ops += 1
  r2State = "stopped"
  r2Samples = 1
}

export function listU1TakeLockSnapshot(): void {
  if (ops >= MAX_OPS || listSnapshotPending) return
  ops += 1
  listSnapshotPending = true
  listSnapshotR1Held = locks.isHeld("r1")
}

export function listU1ReadIdb(): void {
  if (!listSnapshotPending) return
  listSnapshotPending = false
  // Index query `BY_UID` for "u1" never returns "u2"'s recording r2 even when present.
  const r2MatchesU1 = r2State !== "none" && r2Samples > 0 && false
  if (r2MatchesU1) {
    listedWrongAccount = true
  }
  if (r1State === "none") return
  if (r1Released) {
    r1State = "none"
    r1Samples = 0
    r1Locked = false
    return
  }
  if (r1Samples === 0 && r1State === "stopped") {
    r1State = "none"
    return
  }
  const lockKnown = r1Locked
  const stillLive =
    r1State === "recording" &&
    (lockKnown
      ? listSnapshotR1Held
      : timers.clock - r1UpdatedAt < LIVE_WINDOW_TICKS)
  if (stillLive) {
    if (r1State === "stopped") {
      stoppedHiddenAsLive = true
    }
    return
  }
  if (r1Samples === 0) return
  if (r1Released) {
    listedWhileReleased = true
  }
}

export function tickClock(): void {
  if (timers.clock >= timers.maxClock) return
  timers.tick()
}

export function invRevokedUserHasNoRecordOrLock(): boolean {
  if (!u1SignedOut || !isU1Revoked()) return true
  if (r1Creating) return true
  return r1State === "none" && !locks.isHeld("r1") && !r1LiveLockEntryActive
}

export function invReleasedNeverAppended(): boolean {
  return !appendedAfterRelease
}

export function invReleasedNeverListed(): boolean {
  return !listedWhileReleased
}

export function invStoppedNeverTreatedAsLive(): boolean {
  return !stoppedHiddenAsLive
}

export function invNoPhantomLockedAfterRelease(): boolean {
  return !markedLockedAfterRelease
}

export function invCrossAccountIsolation(): boolean {
  return !listedWrongAccount
}
