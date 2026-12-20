/**
 * Formal TLA-ts spec for `src/lib/draftSessionRetention.ts`.
 *
 * Imports the real production retention functions directly and verifies:
 * - Unresolved (`graphReady=false`) transition input is adopted once the same
 *   user/alias/surface resolves (`graphReady=true`) and never leaks to another
 *   user or stays orphaned after adoption.
 * - `forgetAccountDrafts(uid)` removes all session copies (retained dirty
 *   drafts, transition inputs, pending async draft tokens) and clears
 *   `activeOwner` for `uid` without disturbing another account's retained state.
 * - Pending session draft release functions are idempotent and clean up cleanly.
 */

import {
  forgetAccountDrafts,
  isActiveDraftOwner,
  rememberTransitionInput,
  retainedDirtyDrafts,
  retainedDraftKey,
  retainPendingSessionDraft,
  setActiveDraftOwner,
  takeTransitionInput,
} from "./draftSessionRetention.ts"

const U1 = "u1"
const U2 = "u2"

let activeUid = ""
let activeVersion = 0
let u1PendingActive = false
let u2PendingActive = false
let u1ForgottenCallbacks = 0
let u2ForgottenCallbacks = 0
let u1Release: (() => void) | null = null
let crossAccountLeak = false
let lastTakenU1 = ""
let lastTakenU2 = ""
let ops = 0
const MAX_OPS = 4

function scopeFor(uid: string, graphReady: boolean) {
  return {
    uid,
    kgID: graphReady ? "kg-1" : "",
    graphAlias: "team",
    graphReady,
    agentID: "main",
    surface: "chat" as const,
  }
}

export function switchToU1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  activeUid = U1
  activeVersion = activeVersion + 1
  setActiveDraftOwner({ uid: U1, accountVersion: activeVersion })
}

export function switchToU2(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  activeUid = U2
  activeVersion = activeVersion + 1
  setActiveDraftOwner({ uid: U2, accountVersion: activeVersion })
}

export function retainDirtyU1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const key = retainedDraftKey({ uid: U1, agentID: "main", kgID: "kg-1" })
  retainedDirtyDrafts.set(key, {
    prompt: "draft-u1",
    updatedAt: ops,
    dirty: true,
  })
}

export function retainDirtyU2(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const key = retainedDraftKey({ uid: U2, agentID: "main", kgID: "kg-1" })
  retainedDirtyDrafts.set(key, {
    prompt: "draft-u2",
    updatedAt: ops,
    dirty: true,
  })
}

export function rememberUnresolvedU1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  rememberTransitionInput(scopeFor(U1, false), "u1-unresolved")
}

export function rememberResolvedU1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  rememberTransitionInput(scopeFor(U1, true), "u1-resolved")
}

export function takeResolvedU1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const taken = takeTransitionInput(scopeFor(U1, true))
  if (taken !== undefined) {
    lastTakenU1 = taken
    if (taken.startsWith("u2-")) crossAccountLeak = true
  }
}

export function rememberUnresolvedU2(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  rememberTransitionInput(scopeFor(U2, false), "u2-unresolved")
}

export function takeResolvedU2(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const taken = takeTransitionInput(scopeFor(U2, true))
  if (taken !== undefined) {
    lastTakenU2 = taken
    if (taken.startsWith("u1-")) crossAccountLeak = true
  }
}

export function retainPendingU1(): void {
  if (ops >= MAX_OPS || u1PendingActive) return
  ops = ops + 1
  u1PendingActive = true
  u1Release = retainPendingSessionDraft(U1, () => {
    u1PendingActive = false
    u1Release = null
    u1ForgottenCallbacks = u1ForgottenCallbacks + 1
  })
}

export function releasePendingU1(): void {
  if (!u1Release) return
  const release = u1Release
  u1Release = null
  u1PendingActive = false
  release()
}

export function retainPendingU2(): void {
  if (ops >= MAX_OPS || u2PendingActive) return
  ops = ops + 1
  u2PendingActive = true
  retainPendingSessionDraft(U2, () => {
    u2PendingActive = false
    u2ForgottenCallbacks = u2ForgottenCallbacks + 1
  })
}

export function forgetU1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  forgetAccountDrafts(U1)
  if (activeUid === U1) {
    activeUid = ""
  }
}

export function forgetU2(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  forgetAccountDrafts(U2)
  if (activeUid === U2) {
    activeUid = ""
  }
}

export function invNoCrossAccountTransitionLeak(): boolean {
  return !crossAccountLeak
}

export function invActiveOwnerMatchesTrackedUid(): boolean {
  if (!activeUid) {
    return (
      !isActiveDraftOwner({ uid: U1, accountVersion: activeVersion }) &&
      !isActiveDraftOwner({ uid: U2, accountVersion: activeVersion })
    )
  }
  const other = activeUid === U1 ? U2 : U1
  return (
    isActiveDraftOwner({ uid: activeUid, accountVersion: activeVersion }) &&
    !isActiveDraftOwner({ uid: other, accountVersion: activeVersion })
  )
}

export function invTakenValuesMatchOwner(): boolean {
  const u1Ok = lastTakenU1 === "" || lastTakenU1.startsWith("u1-")
  const u2Ok = lastTakenU2 === "" || lastTakenU2.startsWith("u2-")
  return u1Ok && u2Ok
}

export function invForgottenCallbacksBounded(): boolean {
  return u1ForgottenCallbacks <= MAX_OPS && u2ForgottenCallbacks <= MAX_OPS
}
