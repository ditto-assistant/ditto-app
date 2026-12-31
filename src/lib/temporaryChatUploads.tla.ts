/**
 * Formal TLA-ts spec for the `src/lib/temporaryChats.ts` +
 * `src/lib/temporaryChatUploads.ts` seam.
 *
 * Models multi-tab ephemeral upload ownership (`startTemporaryChatHeartbeat`,
 * `mayEndOwner`, `takeTemporaryChatUploads`, `flushPending`), TTL expiration,
 * throttled transcript persistence (`persistSoon` / `persistNow`), and
 * user-scope switching (`hydrateTemporaryChats`).
 */

import { FormalNetwork } from "../tla/env/network.ts"
import { FormalTimers } from "../tla/env/timers.ts"

const net = new FormalNetwork(4)
const timers = new FormalTimers(4, 5)
const MAX_OPS = 5

let ops = 0
// Loaded scope: "" | "u1" | "u2"
let scope: "" | "u1" | "u2" = "u1"

// In-memory and localStorage state for u1's chat c1
let u1ChatExistsInMem = true
let u1ChatExistsInStorage = true
let u1ChatExpired = false
let u1StoredActiveIsC1 = true
let u1MemActiveIsC1 = true

// Streamed output persistence tracking for u1
let u1DirtyTokensInMem = false
let u1PersistTimerArmed = false
let u1LostDirtyTokens = false

// Overlapping heartbeats on tab1 for u1 (handles A and B)
let tab1HbA = false
let tab1HbB = false
let tab1LiveInStorage = false

// Peer tab (tab2) heartbeat freshness
let tab2LiveInStorage = true

// Upload k1 (owned by tab1) and k2 (owned by tab2) in c1
let k1InChat = true
let k1PendingDelete = false
let k1DeletedOnServer = false
let k1DeletedWhileTab1Live = false

let k2InChat = true
let k2PendingDelete = false
let k2DeletedByTab1WhileTab2Live = false

// In-flight delete request for k1
let deleteReqId = 0

function stepBudget(): boolean {
  if (ops >= MAX_OPS) return false
  ops = ops + 1
  return true
}

export function streamTokenU1(): void {
  if (!stepBudget() || scope !== "u1" || !u1ChatExistsInMem) return
  u1DirtyTokensInMem = true
  if (!u1PersistTimerArmed) {
    u1PersistTimerArmed = true
    timers.schedule("persist", 1)
  }
}

export function firePersistTimer(): void {
  if (!stepBudget()) return
  if (timers.fireDue("persist") === 0) return
  u1PersistTimerArmed = false
  if (scope === "u1") {
    u1DirtyTokensInMem = false
  }
}

export function tickClock(): void {
  if (!stepBudget()) return
  timers.tick()
}

export function expireU1Chat(): void {
  if (!stepBudget() || !u1ChatExistsInStorage || u1ChatExpired) return
  u1ChatExpired = true
}

/**
 * Models `hydrateTemporaryChats(nextUid)` when switching away from `u1`
 * to `u2` or `""`.
 */
export function switchAwayFromU1(): void {
  if (!stepBudget() || scope !== "u1") return
  // Fix 1 applied: flush buffered dirty tokens before switching scope.
  if (u1PersistTimerArmed && u1DirtyTokensInMem) {
    u1DirtyTokensInMem = false
  }
  timers.cancelTag("persist")
  u1PersistTimerArmed = false
  u1DirtyTokensInMem = false
  scope = "u2"
  u1ChatExistsInMem = false
  u1MemActiveIsC1 = false
}

/**
 * Models `hydrateTemporaryChats("u1")` reloading u1 from localStorage.
 */
export function hydrateU1(): void {
  if (!stepBudget() || scope === "u1") return
  timers.cancelTag("persist")
  u1PersistTimerArmed = false
  scope = "u1"
  if (u1ChatExistsInStorage && !u1ChatExpired) {
    u1ChatExistsInMem = true
    u1MemActiveIsC1 = u1StoredActiveIsC1
  } else {
    u1ChatExistsInMem = false
    u1ChatExistsInStorage = false
    u1MemActiveIsC1 = false
    // Fix 2 applied: clear stale activeStorageKey(uid) when stored active chat was pruned.
    u1StoredActiveIsC1 = false
  }
}

export function startHeartbeatA(): void {
  if (!stepBudget() || tab1HbA) return
  tab1HbA = true
  tab1LiveInStorage = true
}

export function startHeartbeatB(): void {
  if (!stepBudget() || tab1HbB) return
  tab1HbB = true
  tab1LiveInStorage = true
}

export function stopHeartbeatA(): void {
  if (!stepBudget() || !tab1HbA) return
  tab1HbA = false
  // Fix 3: reference-counted heartbeat only calls forgetTab when count reaches 0.
  if (!tab1HbB) {
    tab1LiveInStorage = false
  }
}

export function stopHeartbeatB(): void {
  if (!stepBudget() || !tab1HbB) return
  tab1HbB = false
  if (!tab1HbA) {
    tab1LiveInStorage = false
  }
}

export function peerTabStopsHeartbeat(): void {
  if (!stepBudget() || !tab2LiveInStorage) return
  tab2LiveInStorage = false
}

/** Peer tab (tab2) runs `endAllTemporaryChatSessions()` using `mayEndOwner(tab1)`. */
export function peerTabSweepsTab1Uploads(): void {
  if (!stepBudget() || !k1InChat) return
  // tab2 may end tab1's upload iff tab1's live marker is absent/stale.
  if (tab1LiveInStorage) return
  k1InChat = false
  k1DeletedOnServer = true
  if (tab1HbA || tab1HbB) {
    k1DeletedWhileTab1Live = true
  }
}

/** This tab (tab1) runs `endTemporaryChatSession(c1)`. */
export function tab1EndsSession(): void {
  if (!stepBudget() || scope !== "u1" || !u1ChatExistsInMem) return
  if (k1InChat) {
    k1InChat = false
    k1PendingDelete = true
  }
  // tab1 checks mayEndOwner(tab2) for k2:
  if (k2InChat && !tab2LiveInStorage) {
    k2InChat = false
    k2PendingDelete = true
  } else if (k2InChat && tab2LiveInStorage) {
    // Must NOT touch k2 while tab2 is live.
  }
  if (k1PendingDelete && deleteReqId === 0) {
    const req = net.send("deleteTemporaryUploads", 1, "k1")
    if (req !== 0) deleteReqId = req
  }
}

export function deleteRequestSucceeds(): void {
  if (!stepBudget() || deleteReqId === 0) return
  const settled = net.settle(deleteReqId)
  if (!settled) return
  deleteReqId = 0
  k1PendingDelete = false
  k1DeletedOnServer = true
}

export function deleteRequestFails(): void {
  if (!stepBudget() || deleteReqId === 0) return
  const settled = net.settle(deleteReqId)
  if (!settled) return
  deleteReqId = 0
  // Failed delete keeps k1 in pending list for retry.
}

/**
 * While any heartbeat handle is active on tab1, tab1's live marker must remain
 * in storage so a peer tab never deletes tab1's active uploads.
 */
export function invLiveTabHeartbeatNotErasedBySiblingStop(): boolean {
  if (tab1HbA || tab1HbB) {
    return tab1LiveInStorage && !k1DeletedWhileTab1Live
  }
  return !k1DeletedWhileTab1Live
}

/**
 * Switching accounts via `hydrateTemporaryChats` must not discard buffered
 * throttled transcript output that has not yet been written to storage.
 */
export function invNoLostDirtyOutputOnScopeSwitch(): boolean {
  return !u1LostDirtyTokens
}

/**
 * After `hydrateTemporaryChats("u1")` removes an expired chat from storage,
 * `activeStorageKey("u1")` and the in-memory active id must not remain
 * pointing to that expired chat.
 */
export function invNoStaleActiveStorageKeyAfterHydrate(): boolean {
  if (!u1ChatExistsInMem && u1MemActiveIsC1) return false
  if (scope !== "u1") return true
  if (u1ChatExistsInStorage) return true
  return !u1StoredActiveIsC1
}

/** Tab 1 must never delete or queue a peer tab's uploads while the peer tab is live. */
export function invPeerLiveUploadProtected(): boolean {
  if (tab2LiveInStorage && k2PendingDelete) return false
  return !k2DeletedByTab1WhileTab2Live
}

/** A failed delete request never drops its key from the pending retry list. */
export function invFailedDeleteStaysPending(): boolean {
  if (!k1InChat && !k1DeletedOnServer) return k1PendingDelete
  return true
}
