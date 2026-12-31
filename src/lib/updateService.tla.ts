/**
 * Formal TLA-ts spec for `src/lib/updateService.ts` and `src/lib/pwaActivation.ts`.
 *
 * Models the concurrent update activation state machine over
 * `FormalServiceWorker` and `FormalTimers`:
 * - Consented `applyUpdate()` with bounded draft flush, `activationAttempt`
 *   generation fencing, `ACTIVATION_TIMEOUT_MS` failure/retry, and
 *   `activateNewestWorker` multi-hop worker activation.
 * - Silent `tryAutoApply` on visibility/idle resume with `canFinishAutoUpdate`
 *   invalidation and cooldown.
 * - Outgoing worker fetch abandonment (`DITTO_ABANDON_FETCHES`) and resumption
 *   (`DITTO_RESUME_FETCHES`).
 * - Broken-build recovery (`recoverFromBrokenBuild`) with recovery budget.
 */

import { FormalServiceWorker } from "../tla/env/serviceWorker.ts"
import { FormalTimers } from "../tla/env/timers.ts"

const sw = new FormalServiceWorker(4)
const timers = new FormalTimers(4, 6)

const MAX_OPS = 6
const MAX_RECOVERY_ACTIVATIONS = 2

let ops = 0
let status: "idle" | "update-ready" | "outdated" = "idle"
let needsRefresh = false
let appBooted = true
let applying = false
let applyError = false
let activationAttempt = 0
let abandonedWorkerId = 0

// Active consent attempt state
let consentAttempt = 0
let consentPhase: "none" | "flushing" | "activating" = "none"
let consentWorkerId = 0
let consentMustLeave = false

// Stale (previously timed-out) consent attempt still awaiting worker settlement
let staleConsentPending = false
let staleConsentAttempt = 0
let staleConsentMustLeave = false

// Silent auto-apply attempt state
let autoApplying = false
let autoAttempt = 0
let autoWorkerId = 0
let autoCanFinish = true
let autoCooledDown = false

// Recovery budget & reload tracking
let recoveryCount = 0
let reloaded = false
let reloadedReason: "" | "consent" | "auto" | "recovery" = ""

function stepBudget(): boolean {
  if (ops >= MAX_OPS || reloaded) return false
  ops = ops + 1
  return true
}

function abandonOutgoing(incomingId: number): void {
  const outgoing = sw.activeId
  if (outgoing === 0 || outgoing === incomingId) return
  sw.abandonFetches(outgoing)
  abandonedWorkerId = outgoing
}

function resumeAbandoned(): void {
  const workerId = abandonedWorkerId
  abandonedWorkerId = 0
  if (workerId !== 0) {
    sw.resumeFetches(workerId)
  }
}

function failActivation(attempt: number): void {
  if (attempt !== activationAttempt || !applying) return
  activationAttempt = activationAttempt + 1
  timers.cancelTag("activation")
  resumeAbandoned()
  applyError = true
  applying = false
  if (consentPhase === "activating") {
    // The async activateNewestWorker call is still pending in the background.
    staleConsentPending = true
    staleConsentAttempt = consentAttempt
    staleConsentMustLeave = consentMustLeave
  }
  consentPhase = "none"
  consentAttempt = 0
  consentWorkerId = 0
  consentMustLeave = false
}

export function deployWaitingWorker(): void {
  if (!stepBudget()) return
  const id = sw.deployInstalling()
  if (id === 0) return
  sw.finishInstall()
  if (status === "idle" && !needsRefresh) {
    status = "update-ready"
    needsRefresh = true
  }
}

export function markOutdatedChunk(): void {
  if (!stepBudget()) return
  status = "outdated"
  needsRefresh = true
}

export function userApplyUpdate(hasUnflushedDrafts: boolean): void {
  if (!stepBudget()) return
  if (applying) return
  if (status === "idle" && !needsRefresh) return
  activationAttempt = activationAttempt + 1
  const attempt = activationAttempt
  timers.cancelTag("activation")
  applyError = false
  applying = true
  timers.schedule("activation", 1)
  consentAttempt = attempt
  consentMustLeave = status === "outdated"
  if (hasUnflushedDrafts) {
    consentPhase = "flushing"
    timers.schedule("draftFlush", 1)
    return
  }
  beginConsentActivate()
}

function beginConsentActivate(): void {
  if (consentAttempt !== activationAttempt || !applying) return
  const candidate = sw.waitingId !== 0 ? sw.waitingId : sw.installingId
  if (candidate !== 0) {
    consentPhase = "activating"
    consentWorkerId = candidate
    if (sw.stateOf(candidate) === "installed") {
      abandonOutgoing(candidate)
    }
    return
  }
  // No newer worker: check if another tab already activated a newer worker
  if (sw.activeId !== 0 && sw.activeId !== sw.runningId) {
    reloaded = true
    reloadedReason = "consent"
    return
  }
  if (consentMustLeave) {
    reloaded = true
    reloadedReason = "consent"
    return
  }
  // Fix 1 applied: resume abandoned fetches before clearing state.
  resumeAbandoned()
  status = "idle"
  needsRefresh = false
  timers.cancelTag("activation")
  applying = false
  consentPhase = "none"
  consentAttempt = 0
  consentWorkerId = 0
}

export function applyWithDrafts(): void {
  userApplyUpdate(true)
}

export function applyNoDrafts(): void {
  userApplyUpdate(false)
}

export function finishDraftFlush(): void {
  if (!stepBudget()) return
  if (consentPhase !== "flushing") return
  timers.cancelTag("draftFlush")
  beginConsentActivate()
}

export function tickClock(): void {
  if (!stepBudget()) return
  timers.tick()
}

export function fireActivationTimeout(): void {
  if (!stepBudget()) return
  if (timers.fireDue("activation") === 0) return
  failActivation(consentAttempt)
}

/**
 * The candidate worker in `activateNewestWorker` becomes redundant and no
 * replacement worker exists, so `activateNewestWorker` returns `false`.
 */
export function consentWorkerRedundantNoReplacement(): void {
  if (!stepBudget()) return
  if (consentPhase !== "activating" || consentWorkerId === 0) return
  sw.markRedundant(consentWorkerId)
  consentWorkerId = 0
  if (sw.waitingId !== 0) {
    // Next hop in activateNewestWorker picks up replacement
    consentWorkerId = sw.waitingId
    abandonOutgoing(consentWorkerId)
    return
  }
  if (sw.activeId !== 0 && sw.activeId !== sw.runningId) {
    if (consentAttempt === activationAttempt) {
      reloaded = true
      reloadedReason = "consent"
    }
    return
  }
  if (consentMustLeave) {
    if (consentAttempt === activationAttempt) {
      reloaded = true
      reloadedReason = "consent"
    }
    return
  }
  // Fix 1 applied: resume abandoned fetches before clearing state.
  // Bug 2 (missing attempt guard in staleConsentReturnsFalse) still active.
  resumeAbandoned()
  status = "idle"
  needsRefresh = false
  timers.cancelTag("activation")
  applying = false
  consentPhase = "none"
  consentAttempt = 0
}

/**
 * A previously timed-out consent attempt's `activateNewestWorker` finally
 * returns `false` after a retry attempt has started.
 */
export function staleConsentReturnsFalse(): void {
  if (!stepBudget()) return
  if (!staleConsentPending) return
  staleConsentPending = false
  if (staleConsentMustLeave) {
    // reloadIfCurrent checks attempt !== activationAttempt -> no-op
    staleConsentAttempt = 0
    staleConsentMustLeave = false
    return
  }
  // Fix 2: guard cleanup with attempt === activationAttempt so a timed-out
  // attempt cannot cancel a newer retry or wipe needsRefresh.
  if (staleConsentAttempt !== activationAttempt) {
    staleConsentAttempt = 0
    staleConsentMustLeave = false
    return
  }
  resumeAbandoned()
  status = "idle"
  needsRefresh = false
  timers.cancelTag("activation")
  applying = false
  staleConsentAttempt = 0
  staleConsentMustLeave = false
}

export function consentWorkerActivates(): void {
  if (!stepBudget()) return
  if (consentPhase !== "activating" || consentWorkerId === 0) return
  if (!sw.activateWorker(consentWorkerId)) return
  if (consentAttempt === activationAttempt) {
    reloaded = true
    reloadedReason = "consent"
  }
  consentPhase = "none"
  consentWorkerId = 0
}

export function startAutoApply(): void {
  if (!stepBudget()) return
  if (!appBooted) return
  if (status !== "update-ready" || !needsRefresh) return
  if (applying || applyError || autoApplying || autoCooledDown) return
  const hasReady =
    sw.waitingId !== 0 || (sw.activeId !== 0 && sw.activeId !== sw.runningId)
  if (!hasReady) return
  autoApplying = true
  activationAttempt = activationAttempt + 1
  autoAttempt = activationAttempt
  autoCanFinish = true
  if (sw.waitingId !== 0) {
    autoWorkerId = sw.waitingId
    abandonOutgoing(autoWorkerId)
  } else {
    autoWorkerId = sw.activeId
  }
}

export function userInterruptsAutoApply(): void {
  if (!stepBudget()) return
  if (!autoApplying) return
  autoCanFinish = false
}

export function autoWorkerActivates(): void {
  if (!stepBudget()) return
  if (!autoApplying || autoWorkerId === 0) return
  const canActivateWaiting = sw.waitingId === autoWorkerId
  const alreadyActiveNewer =
    sw.activeId === autoWorkerId && autoWorkerId !== sw.runningId
  if (!canActivateWaiting && !alreadyActiveNewer) return
  if (canActivateWaiting) {
    sw.activateWorker(autoWorkerId)
  }
  if (autoAttempt === activationAttempt && autoCanFinish) {
    autoCooledDown = true
    reloaded = true
    reloadedReason = "auto"
  }
  autoApplying = false
  autoWorkerId = 0
}

export function autoWorkerFails(): void {
  if (!stepBudget()) return
  if (!autoApplying) return
  if (autoAttempt === activationAttempt) {
    autoCooledDown = true
    resumeAbandoned()
  }
  autoApplying = false
  autoWorkerId = 0
}

export function triggerBrokenBuildRecovery(): void {
  if (!stepBudget()) return
  if (recoveryCount >= MAX_RECOVERY_ACTIVATIONS) return
  recoveryCount = recoveryCount + 1
  if (sw.waitingId !== 0) {
    abandonOutgoing(sw.waitingId)
    // Recovery either activates or resumes & reloads
    resumeAbandoned()
  }
  reloaded = true
  reloadedReason = "recovery"
}

/**
 * When idle (no activation attempt in flight and page did not reload), the
 * currently active service worker must never be left dropping fetches.
 */
export function invNoAbandonedFetchesWhenIdle(): boolean {
  if (reloaded || applying || autoApplying) return true
  return !sw.isActiveFetchesAbandoned()
}

/**
 * While a consented `applyUpdate()` attempt is actively running, its
 * activation timeout must remain armed and `needsRefresh` must not be wiped
 * by a stale earlier attempt.
 */
export function invActiveApplyHasTimeoutAndRefresh(): boolean {
  if (reloaded || !applying) return true
  return timers.hasActive("activation") && needsRefresh
}

/**
 * When a retry consent attempt is active (`consentAttempt === activationAttempt`
 * and `consentPhase !== "none"`), `applying` must not be cleared out from under
 * it by an older attempt.
 */
export function invActiveConsentNotClearedByStale(): boolean {
  if (reloaded || consentPhase === "none") return true
  return applying
}

/**
 * Silent auto-apply must never reload the page if user activity invalidated
 * `canFinishAutoUpdate` or if a consented attempt superseded it.
 */
export function invNoUnsafeAutoReload(): boolean {
  if (reloadedReason !== "auto") return true
  return autoCanFinish && autoAttempt === activationAttempt
}

/** Recovery activations are strictly capped at `MAX_RECOVERY_ACTIVATIONS`. */
export function invRecoveryBudgetBounded(): boolean {
  return recoveryCount <= MAX_RECOVERY_ACTIVATIONS
}

/** `applying` and `applyError` are mutually exclusive. */
export function invApplyErrorExclusiveWithApplying(): boolean {
  return !(applying && applyError)
}
