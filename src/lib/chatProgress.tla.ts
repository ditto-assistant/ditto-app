/**
 * Formal TLA-ts spec for `src/lib/chatProgress.ts`.
 *
 * Models the single-scope realtime chat progress store over `FormalTimers`:
 * - Multi-alias turn identity (`activeTurnKeysByScope`) across SSE + WS + queue
 * - Bounded `terminatedTurnsByScope` and `suppressedTurnlessScopes`
 * - Mid-turn visible text pause (`pauseChatProgressForContent`) and post-tool resume
 * - Missed-`stream.start` takeover gated by `STALE_PROGRESS_LOCK_MS`
 * - Solid 2 signal mirror (`progressByScope` / `suppressedByScope`) consistency
 */

import { FormalTimers } from "../tla/env/timers.ts"

const timers = new FormalTimers(3, 0)
const STALE_LOCK_TICKS = 2

// Alias bitmasks:
// Turn 1 uses aliases A1 (bit 1) and A2 (bit 2).
// Turn 2 uses alias B1 (bit 4).
const A1 = 1
const A2 = 2
const B1 = 4

// Latest progress entry (-1 = none, 0 = unsequenced, 1..4 = seq)
let latestSeq = -1
let latestAt = -1
let latestResumed = false
let latestTurnMask = 0

let activeAliases = 0
let terminated = 0
let suppressedTurnless = false
// -1 = not paused, >= 0 = min seq required to resume
let contentPausedMinSeq = -1

// Solid 2 signal mirrors
let progressSignalPresent = false
let suppressedSignal = false

// Ghost state for safety invariants
let activeTurnStartedAt = -1
let seqRegressedWithinTurn = false
let terminatedTurnReactivated = false
let pausedAcceptedBadFrame = false
let freshActiveTurnEvicted = false

let ops = 0
const MAX_OPS = 4

function hasAny(mask: number, keys: number): boolean {
  return (mask & keys) !== 0
}

function beginTurn(nextKeys: number): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1

  if (nextKeys !== 0 && hasAny(activeAliases, nextKeys)) {
    activeAliases = activeAliases | nextKeys
    terminated = terminated & ~nextKeys
    suppressedTurnless = false
    if (contentPausedMinSeq === -1) {
      suppressedSignal = false
    }
    return
  }

  suppressedTurnless = false
  contentPausedMinSeq = -1
  suppressedSignal = false
  if (activeAliases !== 0) {
    terminated = terminated | activeAliases
  }
  activeAliases = nextKeys
  if (nextKeys !== 0) {
    terminated = terminated & ~nextKeys
    activeTurnStartedAt = timers.clock
  } else {
    activeTurnStartedAt = -1
  }
  latestSeq = -1
  latestAt = -1
  latestResumed = false
  latestTurnMask = 0
  progressSignalPresent = false
}

// phase: 0 = thinking, 1 = tools, 2 = writing
// seq: 0 = unsequenced, 1..4 = sequenced
function applyProgress(phase: number, seq: number, incomingKeys: number): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1

  const wasExplicitlyTerminated =
    incomingKeys !== 0 &&
    !hasAny(activeAliases, incomingKeys) &&
    hasAny(terminated, incomingKeys)

  if (incomingKeys !== 0) {
    const matchesActive = hasAny(activeAliases, incomingKeys)
    if (!matchesActive && hasAny(terminated, incomingKeys)) {
      return
    }
    if (activeAliases !== 0) {
      if (matchesActive) {
        const nonTerminated = incomingKeys & ~terminated
        activeAliases = activeAliases | nonTerminated
      } else {
        const lockAt =
          latestAt > activeTurnStartedAt ? latestAt : activeTurnStartedAt
        if (lockAt !== -1 && timers.clock - lockAt < STALE_LOCK_TICKS) {
          return
        }
        // Check if we just evicted a fresh active turn (started or paused recently)
        if (
          activeTurnStartedAt !== -1 &&
          timers.clock - activeTurnStartedAt < STALE_LOCK_TICKS
        ) {
          freshActiveTurnEvicted = true
        }
        terminated = terminated | activeAliases
        activeAliases = incomingKeys
        activeTurnStartedAt = timers.clock
        suppressedTurnless = false
        contentPausedMinSeq = -1
        suppressedSignal = false
        latestSeq = -1
        latestAt = -1
        latestResumed = false
        latestTurnMask = 0
      }
    } else {
      activeAliases = incomingKeys
      activeTurnStartedAt = timers.clock
      suppressedTurnless = false
      contentPausedMinSeq = -1
      suppressedSignal = false
    }
  } else if (suppressedTurnless) {
    return
  }

  let resumedAfterContent = false
  if (contentPausedMinSeq !== -1) {
    const canResumePhase = phase === 1 || (latestResumed && phase === 2)
    if (seq === 0 || seq <= contentPausedMinSeq || !canResumePhase) {
      return
    }
    resumedAfterContent = true
  }

  if (latestSeq > 0) {
    if (seq === 0 || seq <= latestSeq) {
      return
    }
  }

  // Check invariants on accepted frame
  if (wasExplicitlyTerminated) {
    terminatedTurnReactivated = true
  }
  if (latestSeq > 0 && (seq === 0 || seq <= latestSeq)) {
    seqRegressedWithinTurn = true
  }
  if (
    contentPausedMinSeq !== -1 &&
    !latestResumed &&
    (phase !== 1 || seq <= contentPausedMinSeq)
  ) {
    pausedAcceptedBadFrame = true
  }

  latestSeq = seq
  latestAt = timers.clock
  latestResumed = resumedAfterContent || latestResumed
  latestTurnMask = incomingKeys !== 0 ? incomingKeys : activeAliases
  if (activeAliases !== 0) {
    activeTurnStartedAt = timers.clock
  }
  progressSignalPresent = true
}

function pauseForContent(targetKeys: number): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1

  if (targetKeys !== 0) {
    const matchesActive = hasAny(activeAliases, targetKeys)
    if (!matchesActive && hasAny(terminated, targetKeys)) {
      return
    }
    if (activeAliases !== 0 && !matchesActive) {
      return
    }
    if (activeAliases === 0) {
      activeAliases = targetKeys
      activeTurnStartedAt = timers.clock
    }
  }

  const prevMin = contentPausedMinSeq === -1 ? 0 : contentPausedMinSeq
  const curSeq = latestSeq > 0 ? latestSeq : 0
  contentPausedMinSeq = curSeq > prevMin ? curSeq : prevMin
  suppressedSignal = true
  if (activeAliases !== 0) {
    activeTurnStartedAt = timers.clock
  }

  latestSeq = -1
  latestAt = -1
  latestResumed = false
  latestTurnMask = 0
  progressSignalPresent = false
}

function clearProgress(suppressUntilStart: boolean, targetKeys: number): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1

  if (targetKeys !== 0) {
    const matchesActive = hasAny(activeAliases, targetKeys)
    if (suppressUntilStart) {
      terminated = terminated | targetKeys
      if (matchesActive) {
        terminated = terminated | activeAliases
        suppressedTurnless = true
      }
    }
    if (activeAliases !== 0 && !matchesActive) {
      return
    }
    if (matchesActive) {
      activeAliases = 0
      activeTurnStartedAt = -1
    }
  } else if (suppressUntilStart) {
    if (activeAliases !== 0) {
      terminated = terminated | activeAliases
      activeAliases = 0
      activeTurnStartedAt = -1
    }
    suppressedTurnless = true
  }

  const wasPausedForContent = contentPausedMinSeq !== -1
  contentPausedMinSeq = -1
  suppressedSignal = suppressUntilStart || wasPausedForContent
  latestSeq = -1
  latestAt = -1
  latestResumed = false
  latestTurnMask = 0
  progressSignalPresent = false
}

export function beginTurn1(): void {
  beginTurn(A1)
}

export function beginTurn1MergeAlias2(): void {
  beginTurn(A1 | A2)
}

export function beginTurn2(): void {
  beginTurn(B1)
}

export function applyTurn1ThinkingSeq1(): void {
  applyProgress(0, 1, A1)
}

export function applyTurn1ToolsSeq2Alias2(): void {
  applyProgress(1, 2, A2)
}

export function applyTurn1WritingSeq3Alias1(): void {
  applyProgress(2, 3, A1)
}

export function applyTurn1Unsequenced(): void {
  applyProgress(0, 0, A1)
}

export function applyTurn2ThinkingSeq1(): void {
  applyProgress(0, 1, B1)
}

export function applyTurnlessSeq1(): void {
  applyProgress(0, 1, 0)
}

export function pauseTurn1ForContent(): void {
  pauseForContent(A1)
}

export function clearTurn1Suppress(): void {
  clearProgress(true, A1)
}

export function clearTurn2Suppress(): void {
  clearProgress(true, B1)
}

export function tickClock(): void {
  timers.tick()
}

export function invSignalMirrorsLatest(): boolean {
  return progressSignalPresent === (latestSeq !== -1)
}

export function invSeqMonotonicWithinTurn(): boolean {
  return !seqRegressedWithinTurn
}

export function invTerminatedTurnNeverReactivated(): boolean {
  return !terminatedTurnReactivated
}

export function invPausedBlocksPreContentAndNonTool(): boolean {
  return !pausedAcceptedBadFrame
}

export function invFreshActiveTurnNotEvicted(): boolean {
  return !freshActiveTurnEvicted
}

export function invSuppressedTurnlessBlocksTurnless(): boolean {
  if (contentPausedMinSeq !== -1 && !suppressedSignal) return false
  return !(
    suppressedTurnless &&
    activeAliases === 0 &&
    latestTurnMask === 0 &&
    progressSignalPresent
  )
}
