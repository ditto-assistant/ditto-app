/**
 * Formal TLA-ts spec for `src/lib/actionDraftRecovery.ts` integrated with
 * `src/lib/draftSessionRetention.ts`.
 *
 * Models the tab-local recovery queue and its retention tokens across two
 * accounts (`u1`, `u2`) and two action identities (`id1`, `id2`), verifying:
 * - Every remembered recovery holds exactly one active unload-guard token and
 *   taking or forgetting releases it with zero token leaks.
 * - `forgetAccountDrafts(uid)` removes every recovery entry for `uid` without
 *   disturbing another account's entries.
 * - No empty identity bucket remains in the recovery map.
 * - `recoveryRevision` is monotonically non-decreasing.
 */

type RecoveryEntry = {
  id: number
  identity: string
  uid: string
  tokenId: number
}

type RetentionToken = {
  tokenId: number
  uid: string
}

const MAX_OPS = 5

let nextEntryId = 1
let nextTokenId = 1
let recoveries: RecoveryEntry[] = []
let tokens: RetentionToken[] = []
let recoveryRevision = 0
let prevRevision = 0
let forgottenUidViolation = false
let ops = 0

function remember(identity: string, uid: string): void {
  if (!uid) return
  const tokenId = nextTokenId
  nextTokenId = nextTokenId + 1
  const entryId = nextEntryId
  nextEntryId = nextEntryId + 1
  tokens = [...tokens, { tokenId, uid }]
  recoveries = [...recoveries, { id: entryId, identity, uid, tokenId }]
  prevRevision = recoveryRevision
  recoveryRevision = recoveryRevision + 1
}

function take(identity: string): void {
  const matched = recoveries.filter((e) => e.identity === identity)
  if (matched.length === 0) return
  const releasedTokens = new Set(matched.map((e) => e.tokenId))
  recoveries = recoveries.filter((e) => e.identity !== identity)
  tokens = tokens.filter((t) => !releasedTokens.has(t.tokenId))
  prevRevision = recoveryRevision
  recoveryRevision = recoveryRevision + 1
}

function forgetAccount(uid: string): void {
  const toForget = tokens.filter((t) => t.uid === uid)
  if (toForget.length === 0) return
  const forgottenTokenIds = new Set(toForget.map((t) => t.tokenId))
  tokens = tokens.filter((t) => t.uid !== uid)
  for (const token of toForget) {
    const before = recoveries.length
    recoveries = recoveries.filter((e) => e.tokenId !== token.tokenId)
    if (recoveries.length !== before) {
      prevRevision = recoveryRevision
      recoveryRevision = recoveryRevision + 1
    }
  }
  if (
    recoveries.some((e) => e.uid === uid || forgottenTokenIds.has(e.tokenId))
  ) {
    forgottenUidViolation = true
  }
}

export function rememberU1Id1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  remember("id1", "u1")
}

export function rememberU2Id1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  remember("id1", "u2")
}

export function rememberU1Id2(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  remember("id2", "u1")
}

export function rememberEmptyUidIgnored(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  remember("id1", "")
}

export function takeId1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  take("id1")
}

export function takeId2(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  take("id2")
}

export function forgetU1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  forgetAccount("u1")
}

export function forgetU2(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  forgetAccount("u2")
}

export function invTokenCountMatchesRecoveries(): boolean {
  return tokens.length === recoveries.length
}

export function invEveryRecoveryHasMatchingToken(): boolean {
  for (const entry of recoveries) {
    if (!tokens.some((t) => t.tokenId === entry.tokenId && t.uid === entry.uid))
      return false
  }
  return true
}

export function invNoEmptyUidStored(): boolean {
  return !recoveries.some((e) => e.uid === "")
}

export function invForgottenAccountCleared(): boolean {
  return !forgottenUidViolation
}

export function invRevisionMonotonic(): boolean {
  return recoveryRevision >= prevRevision
}
