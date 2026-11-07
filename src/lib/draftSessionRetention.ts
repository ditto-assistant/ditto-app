import type { DraftRecord, DraftScope } from "./composerDrafts"

/** Namespace for mirrored drafts; bump on an incompatible shape change. */
export const DRAFT_KEY_PREFIX = "ditto:composer-draft:v1:"

// Unsynced drafts leave disk while another account is active, but remain in
// this tab until their owner returns or the account is removed.
export const retainedDirtyDrafts = new Map<string, DraftRecord>()
const transitionInputs = new Map<string, { uid: string; value: string }>()
let activeOwner: { uid: string; accountVersion: number } | null = null

export const setActiveDraftOwner = (owner: typeof activeOwner) => {
  activeOwner = owner
}

export const isActiveDraftOwner = (
  scope: Pick<DraftScope, "uid" | "accountVersion">
) =>
  activeOwner?.uid === scope.uid &&
  activeOwner.accountVersion === scope.accountVersion

export const retainedDraftKey = (
  scope: Pick<DraftScope, "uid" | "agentID" | "kgID">
) => JSON.stringify([scope.uid, scope.agentID, scope.kgID ?? ""])

export type TransitionInputScope = {
  uid: string
  kgID: string
  graphAlias: string
  graphReady: boolean
  agentID: string
  surface: "chat" | "temporary" | "code"
}

const transitionInputKey = (scope: TransitionInputScope) =>
  JSON.stringify([
    scope.uid,
    scope.graphAlias,
    scope.graphReady ? scope.kgID : null,
    scope.agentID,
    scope.surface,
  ])

export function rememberTransitionInput(
  scope: TransitionInputScope,
  value: string
) {
  transitionInputs.set(transitionInputKey(scope), { uid: scope.uid, value })
}

export function takeTransitionInput(
  scope: TransitionInputScope
): string | undefined {
  const key = transitionInputKey(scope)
  let input = transitionInputs.get(key)
  // A graph alias is known before its kgID resolves. Only adopt that buffered
  // text after the same user's same alias and surface have resolved.
  const unresolvedKey = transitionInputKey({ ...scope, graphReady: false })
  if (scope.graphReady) {
    input ??= transitionInputs.get(unresolvedKey)
    transitionInputs.delete(unresolvedKey)
  }
  if (!input) return undefined
  transitionInputs.delete(key)
  return input.value
}

export function clearTransitionInputs() {
  transitionInputs.clear()
}

/** Forget a removed account's session copies and any remaining disk mirrors. */
export function forgetAccountDrafts(uid: string): void {
  if (!uid) return
  if (activeOwner?.uid === uid) activeOwner = null
  for (const [key, input] of transitionInputs) {
    if (input.uid === uid) transitionInputs.delete(key)
  }
  for (const key of retainedDirtyDrafts.keys()) {
    const [owner] = JSON.parse(key) as [string, string, string]
    if (owner === uid) retainedDirtyDrafts.delete(key)
  }
  try {
    if (typeof localStorage === "undefined") return
    const doomed: string[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (!key?.startsWith(DRAFT_KEY_PREFIX)) continue
      try {
        const parts: unknown = JSON.parse(key.slice(DRAFT_KEY_PREFIX.length))
        if (Array.isArray(parts) && parts.length === 4 && parts[1] === uid)
          doomed.push(key)
      } catch {
        // An unreadable key does not establish ownership.
      }
    }
    for (const key of doomed) localStorage.removeItem(key)
  } catch {
    // Blocked storage cannot be cleared synchronously.
  }
}
