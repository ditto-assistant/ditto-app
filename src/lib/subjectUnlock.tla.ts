/**
 * Formal TLA-ts spec for `src/lib/subjectUnlock.ts`.
 *
 * Models the in-memory locked-subject unlock session over `FormalTimers` and
 * `FormalDomSurface` (visibilitychange hidden-relock), verifying:
 *   - Unlock header is strictly scoped to the unlocking account and unexpired
 *   - Unlocked subject query answers are never persisted to disk, including
 *     during the expiry-timer gap before cleanup runs
 *   - Switching unlock directly to a different account never leaves the
 *     previous account's unlocked query answers in memory
 *   - A fresh unlock minted after or during a prior hidden period is not
 *     immediately destroyed by stale `hiddenSince` when the tab becomes visible
 *   - A session held across `>= HIDDEN_RELOCK_MS` while hidden relocks on return
 *   - Locked state holds no expiry timer and no cached unlocked answers
 */

import { FormalDomSurface } from "../tla/env/dom.ts"
import { FormalTimers } from "../tla/env/timers.ts"

const timers = new FormalTimers(4, 4)
const dom = new FormalDomSurface()

const HIDDEN_RELOCK_TICKS = 2
const GRANT_TTL_TICKS = 2
const MAX_OPS = 5

type AccountUid = "" | "u1" | "u2"

let currentUid: AccountUid = ""
let currentToken = 0
let currentExpiresAt = 0
let expiryTimerId = 0
let hiddenSince = -1
let unlockedAt = -1
let nextToken = 0

let activeUid: AccountUid = "u1"
let cachedUnlockedUid: AccountUid = ""
let persistedUnlocked = false
let freshUnlockWipedByStaleHidden = false
let missedHiddenRelock = false
let ops = 0

function headerFor(uid: AccountUid): number {
  if (
    currentToken === 0 ||
    !uid ||
    currentUid !== uid ||
    currentExpiresAt <= timers.clock
  ) {
    return 0
  }
  return currentToken
}

function sessionHeld(): boolean {
  return currentToken !== 0
}

function refreshSubjectQueries(dropCached: boolean): void {
  if (dropCached) {
    cachedUnlockedUid = ""
  }
}

function doClearSubjectUnlock(): void {
  if (expiryTimerId !== 0) {
    timers.cancel(expiryTimerId)
    expiryTimerId = 0
  }
  hiddenSince = -1
  const had = currentToken !== 0
  currentUid = ""
  currentToken = 0
  currentExpiresAt = 0
  unlockedAt = -1
  if (had) {
    refreshSubjectQueries(true)
  }
}

function doSetSubjectUnlock(uid: AccountUid, expiresAt: number): boolean {
  if (!uid || expiresAt <= timers.clock) return false
  if (nextToken >= 3) return false
  const previousUid = currentUid
  nextToken += 1
  currentUid = uid
  currentToken = nextToken
  currentExpiresAt = expiresAt
  unlockedAt = timers.clock
  hiddenSince = dom.visibilityState === "hidden" ? timers.clock : -1
  if (expiryTimerId !== 0) {
    timers.cancel(expiryTimerId)
    expiryTimerId = 0
  }
  const id = timers.schedule("expiry", expiresAt - timers.clock)
  expiryTimerId = id
  refreshSubjectQueries(previousUid !== "" && previousUid !== uid)
  return true
}

export function unlockAsU1(): void {
  if (ops >= MAX_OPS) return
  if (timers.scheduledCount >= timers.maxTimers) return
  if (nextToken >= 3) return
  ops += 1
  doSetSubjectUnlock("u1", timers.clock + GRANT_TTL_TICKS)
}

export function unlockAsU2(): void {
  if (ops >= MAX_OPS) return
  if (timers.scheduledCount >= timers.maxTimers) return
  if (nextToken >= 3) return
  ops += 1
  doSetSubjectUnlock("u2", timers.clock + GRANT_TTL_TICKS)
}

export function unlockExpiredAsU1(): void {
  if (ops >= MAX_OPS) return
  ops += 1
  doSetSubjectUnlock("u1", timers.clock)
}

export function fetchUnlockedSubjectData(): void {
  if (ops >= MAX_OPS) return
  if (headerFor(activeUid) === 0) return
  if (cachedUnlockedUid === activeUid) return
  ops += 1
  cachedUnlockedUid = activeUid
}

export function clearUnlock(): void {
  if (ops >= MAX_OPS || currentToken === 0) return
  ops += 1
  doClearSubjectUnlock()
}

export function switchAccountToU2(): void {
  if (ops >= MAX_OPS || activeUid === "u2") return
  ops += 1
  activeUid = "u2"
  if (currentToken !== 0 && currentUid !== activeUid) {
    doClearSubjectUnlock()
  }
}

export function switchAccountToU1(): void {
  if (ops >= MAX_OPS || activeUid === "u1") return
  ops += 1
  activeUid = "u1"
  if (currentToken !== 0 && currentUid !== activeUid) {
    doClearSubjectUnlock()
  }
}

export function hideTab(): void {
  if (ops >= MAX_OPS || dom.visibilityState === "hidden") return
  ops += 1
  dom.setVisibility("hidden")
  hiddenSince = timers.clock
}

export function showTab(): void {
  if (ops >= MAX_OPS || dom.visibilityState === "visible") return
  ops += 1
  dom.setVisibility("visible")
  const effectiveHiddenStart =
    hiddenSince >= 0 && unlockedAt >= 0 && unlockedAt > hiddenSince
      ? unlockedAt
      : hiddenSince
  const elapsedSinceUnlockHidden =
    effectiveHiddenStart >= 0 ? timers.clock - effectiveHiddenStart : 0
  const shouldRelock =
    currentToken !== 0 &&
    effectiveHiddenStart >= 0 &&
    elapsedSinceUnlockHidden >= HIDDEN_RELOCK_TICKS
  if (hiddenSince >= 0 && timers.clock - hiddenSince >= HIDDEN_RELOCK_TICKS) {
    if (currentToken !== 0 && !shouldRelock) {
      freshUnlockWipedByStaleHidden = true
    }
    doClearSubjectUnlock()
  } else if (shouldRelock) {
    missedHiddenRelock = true
  }
  hiddenSince = -1
}

export function tickClock(): void {
  if (timers.clock >= timers.maxClock) return
  timers.tick()
}

export function fireExpiryTimer(): void {
  const fired = timers.fireDue("expiry")
  if (fired === 0) return
  if (fired === expiryTimerId) {
    expiryTimerId = 0
    doClearSubjectUnlock()
  }
}

export function persisterRuns(): void {
  // Models queryClient.shouldPersistQuery: blocks subject-privacy queries
  // whenever subjectUnlockSessionHeld() is true.
  if (!sessionHeld() && cachedUnlockedUid !== "") {
    persistedUnlocked = true
  }
}

export function invHeaderScopedAndUnexpired(): boolean {
  if (currentToken === 0) {
    return headerFor("u1") === 0 && headerFor("u2") === 0
  }
  if (timers.clock >= currentExpiresAt) {
    return headerFor("u1") === 0 && headerFor("u2") === 0
  }
  if (currentUid === "u1") {
    return headerFor("u1") === currentToken && headerFor("u2") === 0
  }
  return headerFor("u2") === currentToken && headerFor("u1") === 0
}

export function invNeverPersistUnlockedCache(): boolean {
  return !persistedUnlocked
}

export function invNoCrossAccountUnlockedCache(): boolean {
  if (currentUid === "") return cachedUnlockedUid === ""
  return cachedUnlockedUid === "" || cachedUnlockedUid === currentUid
}

export function invFreshUnlockSurvivesPriorHiddenTime(): boolean {
  return !freshUnlockWipedByStaleHidden
}

export function invHiddenRelockEnforced(): boolean {
  return !missedHiddenRelock
}

export function invLockedHasNoTimerOrUnlockedCache(): boolean {
  if (currentToken !== 0) return true
  return (
    expiryTimerId === 0 &&
    !timers.hasActive("expiry") &&
    cachedUnlockedUid === ""
  )
}
