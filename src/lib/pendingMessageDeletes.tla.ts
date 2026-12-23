/**
 * Formal TLA-ts spec for `src/lib/pendingMessageDeletes.ts`.
 *
 * Models tombstones across `sending-` -> `remote-` -> saved pair renames,
 * host registration/unregistration, account switches, and bounded retry timers.
 */

import { FormalTimers } from "../tla/env/timers.ts"

const timers = new FormalTimers(2, 2)

let activeUid = 1
let hasHostCancel = false
let hasTombstone = false
let hasRemote = false
let hasPair = false
let pairDeleted = false
let startedCancel1 = false
let startedDelete1 = false
let deleteInFlight = false
let deleteRetriesLeft = 0
let lastDeleteAttemptUid = 0

export function registerHost(): void {
  if (hasHostCancel) return
  hasHostCancel = true
  if (
    activeUid === 1 &&
    hasTombstone &&
    !hasPair &&
    hasRemote &&
    !startedCancel1
  ) {
    startedCancel1 = true
  }
}

export function unregisterHost(): void {
  if (!hasHostCancel) return
  hasHostCancel = false
}

export function switchToUid2(): void {
  if (activeUid === 2) return
  activeUid = 2
}

export function switchToUid1(): void {
  if (activeUid === 1) return
  activeUid = 1
  if (hasTombstone) {
    if (hasPair && !pairDeleted && !startedDelete1) {
      startedDelete1 = true
      deleteInFlight = true
      deleteRetriesLeft = 1
    }
    if (!hasPair && hasRemote && hasHostCancel && !startedCancel1) {
      startedCancel1 = true
    }
  }
}

export function requestDeleteSending(): void {
  if (activeUid !== 1 || hasTombstone) return
  hasTombstone = true
}

export function linkRemote(): void {
  if (activeUid !== 1 || !hasTombstone || hasRemote) return
  hasRemote = true
  if (hasHostCancel && !startedCancel1) {
    startedCancel1 = true
  }
}

export function linkPair(): void {
  if (activeUid !== 1 || !hasTombstone || hasPair) return
  hasPair = true
  if (!pairDeleted && !startedDelete1) {
    startedDelete1 = true
    deleteInFlight = true
    deleteRetriesLeft = 1
  }
}

export function advanceClock(): void {
  timers.tick()
}

export function deleteAttemptSucceed(): void {
  if (!deleteInFlight) return
  if (activeUid !== 1) {
    startedDelete1 = false
    deleteInFlight = false
    return
  }
  lastDeleteAttemptUid = activeUid
  pairDeleted = true
  deleteInFlight = false
}

export function deleteAttemptFail(): void {
  if (!deleteInFlight) return
  if (activeUid !== 1) {
    startedDelete1 = false
    deleteInFlight = false
    return
  }
  lastDeleteAttemptUid = activeUid
  if (deleteRetriesLeft > 0) {
    deleteRetriesLeft = deleteRetriesLeft - 1
    timers.schedule("retry-delete", 1)
  } else {
    startedDelete1 = false
    deleteInFlight = false
  }
}

export function retryTimerFire(): void {
  if (timers.fireDue("retry-delete") === 0) return
  if (!deleteInFlight) return
  if (activeUid !== 1) {
    startedDelete1 = false
    deleteInFlight = false
    return
  }
  lastDeleteAttemptUid = activeUid
}

export function rememberDeleted(): void {
  if (activeUid !== 1) return
  if (hasTombstone && hasPair) {
    pairDeleted = true
  } else if (!hasTombstone) {
    hasTombstone = true
    hasPair = true
    pairDeleted = true
  }
}

export function invNoDeleteWithoutPair(): boolean {
  return !(deleteInFlight && !hasPair)
}

export function invNoDuplicateDeleteClaim(): boolean {
  return !(pairDeleted && deleteInFlight && !startedDelete1)
}

export function invNoCrossAccountAction(): boolean {
  return lastDeleteAttemptUid === 0 || lastDeleteAttemptUid === 1
}
