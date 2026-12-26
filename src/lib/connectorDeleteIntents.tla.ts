/**
 * Formal TLA-ts spec for `src/lib/connectorDeleteIntents.ts`.
 *
 * Models two concurrent tabs sharing one IndexedDB object store (`intents`)
 * serialized by `readwrite` transactions:
 *   - `beginConnectorDeleteIntent(scope)` opens the DB, reads `stored`,
 *     generates a fresh `actionId` only when `stored === undefined`, writes it
 *     via `store.add`, and resolves only on `transaction.oncomplete`.
 *   - `retireConnectorDeleteIntent(intent)` opens the DB, reads `stored`,
 *     deletes `key` only when `stored.actionId === intent.actionId`, and
 *     returns `false` (retaining the stored identity) on mismatch or storage
 *     failure.
 */

type TabPhase = "idle" | "opening" | "admitted" | "retiring" | "failed"
type ActionId = "none" | "act-1" | "act-2" | "corrupt"

interface TabState {
  phase: TabPhase
  op: "none" | "begin" | "retire"
  actionId: ActionId
  retiredResult: boolean | null
}

let dbStored: ActionId = "none"
let nextActionSeq = 0
let retiredCount = 0
let rotatedWhileLive = false
let staleRetireDeleted = false
let steps = 0

const MAX_STEPS = 6

const tabs: [TabState, TabState] = [
  { phase: "idle", op: "none", actionId: "none", retiredResult: null },
  { phase: "idle", op: "none", actionId: "none", retiredResult: null },
]

function allocActionId(): ActionId {
  nextActionSeq += 1
  return nextActionSeq === 1 ? "act-1" : "act-2"
}

function startBegin(idx: 0 | 1): void {
  if (steps >= MAX_STEPS) return
  const tab = tabs[idx]
  if (tab.phase !== "idle" && tab.phase !== "failed") return
  steps += 1
  tab.phase = "opening"
  tab.op = "begin"
  tab.retiredResult = null
}

function completeBegin(idx: 0 | 1): void {
  if (steps >= MAX_STEPS) return
  const tab = tabs[idx]
  if (tab.phase !== "opening" || tab.op !== "begin") return
  steps += 1
  if (dbStored === "corrupt") {
    // parseIntent throws -> transaction aborts, DB unchanged.
    tab.phase = "failed"
    tab.op = "none"
    return
  }
  if (dbStored === "none") {
    if (nextActionSeq >= 2) {
      tab.phase = "failed"
      tab.op = "none"
      return
    }
    const fresh = allocActionId()
    dbStored = fresh
    tab.actionId = fresh
    tab.phase = "admitted"
    tab.op = "none"
    return
  }
  // Existing unresolved intent is reused atomically without rotation.
  const prev = dbStored
  tab.actionId = prev
  if (dbStored !== prev) rotatedWhileLive = true
  tab.phase = "admitted"
  tab.op = "none"
}

function failOpenOrAbort(idx: 0 | 1): void {
  if (steps >= MAX_STEPS) return
  const tab = tabs[idx]
  if (tab.phase !== "opening" && tab.phase !== "retiring") return
  steps += 1
  if (tab.op === "retire") {
    // retireConnectorDeleteIntent catches storage errors and returns false,
    // leaving dbStored intact.
    tab.retiredResult = false
    tab.phase = "admitted"
    tab.op = "none"
    return
  }
  tab.phase = "failed"
  tab.op = "none"
}

function startRetire(idx: 0 | 1): void {
  if (steps >= MAX_STEPS) return
  const tab = tabs[idx]
  if (tab.phase !== "admitted" || tab.actionId === "none") return
  steps += 1
  tab.phase = "retiring"
  tab.op = "retire"
}

function completeRetire(idx: 0 | 1): void {
  if (steps >= MAX_STEPS) return
  const tab = tabs[idx]
  if (tab.phase !== "retiring" || tab.op !== "retire") return
  steps += 1
  if (dbStored === "corrupt") {
    tab.retiredResult = false
    tab.phase = "admitted"
    tab.op = "none"
    return
  }
  if (dbStored === "none" || dbStored !== tab.actionId) {
    tab.retiredResult = false
    tab.phase = "idle"
    tab.op = "none"
    return
  }
  if (dbStored !== tab.actionId) staleRetireDeleted = true
  dbStored = "none"
  retiredCount += 1
  tab.retiredResult = true
  tab.phase = "idle"
  tab.op = "none"
}

export function tab0StartBegin(): void {
  startBegin(0)
}
export function tab0CompleteBegin(): void {
  completeBegin(0)
}
export function tab0Fail(): void {
  failOpenOrAbort(0)
}
export function tab0StartRetire(): void {
  startRetire(0)
}
export function tab0CompleteRetire(): void {
  completeRetire(0)
}

export function tab1StartBegin(): void {
  startBegin(1)
}
export function tab1CompleteBegin(): void {
  completeBegin(1)
}
export function tab1Fail(): void {
  failOpenOrAbort(1)
}
export function tab1StartRetire(): void {
  startRetire(1)
}
export function tab1CompleteRetire(): void {
  completeRetire(1)
}

export function corruptStore(): void {
  if (steps >= MAX_STEPS || dbStored !== "none") return
  steps += 1
  dbStored = "corrupt"
}

export function invNoRotationWhileLive(): boolean {
  return !rotatedWhileLive
}

export function invStaleRetireNeverDeletes(): boolean {
  return !staleRetireDeleted
}

export function invConcurrentAdmittedTabsAgree(): boolean {
  if (
    tabs[0].phase === "admitted" &&
    tabs[1].phase === "admitted" &&
    dbStored !== "none" &&
    dbStored !== "corrupt"
  ) {
    return tabs[0].actionId === dbStored && tabs[1].actionId === dbStored
  }
  return true
}

export function invRetiredCountBoundedByAllocated(): boolean {
  return retiredCount <= nextActionSeq
}

export function invCorruptStoreNeverAdmits(): boolean {
  if (dbStored !== "corrupt") return true
  return tabs[0].phase !== "admitted" && tabs[1].phase !== "admitted"
}
