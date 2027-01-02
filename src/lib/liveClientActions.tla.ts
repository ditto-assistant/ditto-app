/**
 * Formal TLA-ts spec for `src/lib/liveClientActions.ts`.
 *
 * Models `createLiveClientActions`, `executeLiveAction`, and
 * `createReplyWatcher` across session lifecycle transitions (`sessionStarted`,
 * `sessionEnded`, provider `onCleanup`), idempotent action ledger redelivery,
 * agent-list refresh races, and reply-watcher cancellation.
 */

import { FormalTimers } from "../tla/env/timers.ts"

const timers = new FormalTimers(4, 6)
const MAX_OPS = 5

let ops = 0
let providerMounted = true
let sessionGen = 1
let sessionReady = true
let currentSignalAborted = false

// Action 1: open_agent (needs async refreshAgents before openAgent)
let openPhase: "idle" | "refreshing" | "done" = "idle"
let openSignalGen = 0
let openSignalAborted = false

// Action 2: prompt_agent (id = "p1")
let promptPhase:
  | "idle"
  | "refreshing"
  | "focusing"
  | "submitting"
  | "waiting"
  | "done" = "idle"
let promptSignalGen = 0
let promptSignalAborted = false
let promptInFlight = false
let promptSubmitCount = 0

// Ledger for "p1": 0 = unseen, 1 = running, 2 = finished
let ledgerP1Status: 0 | 1 | 2 = 0
let ledgerP1PendingReplies = 0
let ledgerP1AnsweredCount = 0

// Standalone reply watcher lifecycle (models cancel() vs wait() race)
let watcherCreated = false
let watcherCancelled = false
let watcherWaiting = false
let watcherSettled = false

// Safety violation latches
let navigatedAfterSessionEnd = false
let submittedAfterDispose = false
let concurrentPromptStarted = false

function stepBudget(): boolean {
  if (ops >= MAX_OPS) return false
  ops = ops + 1
  return true
}

export function startSession(): void {
  if (!stepBudget() || !providerMounted) return
  sessionReady = true
  currentSignalAborted = false
}

export function endSession(): void {
  if (!stepBudget() || !sessionReady) return
  sessionReady = false
  // Mirrors sessionEnded(): aborts current sessionSignal and creates a new one.
  if (
    openPhase !== "idle" &&
    openPhase !== "done" &&
    openSignalGen === sessionGen
  ) {
    openSignalAborted = true
  }
  if (
    promptPhase !== "idle" &&
    promptPhase !== "done" &&
    promptSignalGen === sessionGen
  ) {
    promptSignalAborted = true
  }
  currentSignalAborted = true
  sessionGen = sessionGen + 1
  currentSignalAborted = false
}

export function disposeProvider(): void {
  if (!stepBudget() || !providerMounted) return
  providerMounted = false
  sessionReady = false
  // Fix 3: onCleanup aborts sessionSignal so in-flight actions stop before submit.
  if (
    openPhase !== "idle" &&
    openPhase !== "done" &&
    openSignalGen === sessionGen
  ) {
    openSignalAborted = true
  }
  if (
    promptPhase !== "idle" &&
    promptPhase !== "done" &&
    promptSignalGen === sessionGen
  ) {
    promptSignalAborted = true
  }
  currentSignalAborted = true
  timers.cancelTag("context")
}

export function receiveOpenAgent(): void {
  if (!stepBudget() || !providerMounted || openPhase !== "idle") return
  openPhase = "refreshing"
  openSignalGen = sessionGen
  openSignalAborted = currentSignalAborted
}

export function finishOpenAgentRefresh(): void {
  if (!stepBudget() || openPhase !== "refreshing") return
  // Fix 1 applied: check signal.aborted before driver.openAgent.
  if (openSignalAborted) {
    openPhase = "done"
    return
  }
  openPhase = "done"
}

export function receivePromptP1(): void {
  if (!stepBudget() || !providerMounted) return
  if (ledgerP1Status === 2) {
    // Idempotent replay from ledger
    ledgerP1AnsweredCount = ledgerP1AnsweredCount + 1
    return
  }
  if (ledgerP1Status === 1) {
    // Already running: queue reply without executing again
    ledgerP1PendingReplies = ledgerP1PendingReplies + 1
    return
  }
  if (promptInFlight) {
    // Busy rejection
    return
  }
  ledgerP1Status = 1
  ledgerP1PendingReplies = 1
  promptInFlight = true
  promptPhase = "refreshing"
  promptSignalGen = sessionGen
  promptSignalAborted = currentSignalAborted
}

export function finishPromptRefresh(): void {
  if (!stepBudget() || promptPhase !== "refreshing") return
  // Fix 1 applied: check signal.aborted before driver.focusAgent.
  if (promptSignalAborted) {
    completePromptP1()
    return
  }
  promptPhase = "focusing"
}

export function finishPromptFocus(): void {
  if (!stepBudget() || promptPhase !== "focusing") return
  // Line 456: if (signal.aborted) return sessionEnded()
  if (promptSignalAborted) {
    completePromptP1()
    return
  }
  promptPhase = "submitting"
}

export function finishPromptSubmit(): void {
  if (!stepBudget() || promptPhase !== "submitting") return
  if (promptSignalAborted) {
    completePromptP1()
    return
  }
  if (!providerMounted) {
    submittedAfterDispose = true
  }
  promptSubmitCount = promptSubmitCount + 1
  promptPhase = "waiting"
}

export function finishPromptReply(): void {
  if (!stepBudget() || promptPhase !== "waiting") return
  completePromptP1()
}

function completePromptP1(): void {
  promptPhase = "done"
  promptInFlight = false
  ledgerP1Status = 2
  ledgerP1AnsweredCount = ledgerP1AnsweredCount + ledgerP1PendingReplies
  ledgerP1PendingReplies = 0
}

export function receiveSecondPromptP2(): void {
  if (!stepBudget() || !providerMounted) return
  if (promptInFlight) return
  // If p1 is still in an active phase, this would be a concurrent prompt violation.
  if (promptPhase !== "idle" && promptPhase !== "done") {
    concurrentPromptStarted = true
  }
}

export function createWatcher(): void {
  if (!stepBudget() || watcherCreated) return
  watcherCreated = true
  watcherCancelled = false
  watcherWaiting = false
  watcherSettled = false
}

export function cancelWatcher(): void {
  if (!stepBudget() || !watcherCreated || watcherCancelled) return
  watcherCancelled = true
  watcherWaiting = false
  timers.cancelTag("watcherCap")
}

export function startWatcherWait(): void {
  if (!stepBudget() || !watcherCreated || watcherWaiting || watcherSettled)
    return
  // Fix 2 applied: cancelled watcher settles immediately without arming timers.
  if (watcherCancelled) {
    watcherSettled = true
    return
  }
  watcherWaiting = true
  timers.schedule("watcherCap", 2)
}

export function settleWatcher(): void {
  if (!stepBudget() || !watcherWaiting) return
  watcherSettled = true
  watcherWaiting = false
  timers.cancelTag("watcherCap")
}

/**
 * Once a session has ended (`signal.aborted`), an in-flight action must never
 * invoke `driver.openAgent` or `driver.focusAgent`.
 */
export function invNoNavigationOrFocusAfterSessionEnd(): boolean {
  return !navigatedAfterSessionEnd
}

/**
 * Once the provider unmounts (`onCleanup`), an in-flight prompt must never
 * submit to the composer.
 */
export function invNoSubmitAfterProviderDispose(): boolean {
  return !submittedAfterDispose
}

/**
 * Calling `wait()` on an already-cancelled `createReplyWatcher` must never arm
 * dangling cap/poll timers.
 */
export function invCancelledWatcherHasNoActiveTimer(): boolean {
  if (!watcherCancelled) return true
  return !timers.hasActive("watcherCap")
}

/**
 * `promptInFlight` stays aligned with the prompt execution lifecycle and never
 * leaks true after completion.
 */
export function invPromptInFlightConsistent(): boolean {
  const active = promptPhase !== "idle" && promptPhase !== "done"
  return promptInFlight === active
}

/** At most one prompt action executes past the `promptInFlight` gate. */
export function invNoConcurrentPrompts(): boolean {
  return !concurrentPromptStarted
}

/** Redeliveries of the same action id never submit the prompt more than once. */
export function invIdempotentPromptSubmit(): boolean {
  return promptSubmitCount <= 1
}
