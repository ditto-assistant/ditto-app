import { createSignal } from "solid-js"
import type { Query, QueryClient } from "@tanstack/solid-query"

/**
 * Unlock state for the viewer's locked memory subjects.
 *
 * The backend mints a short-lived unlock token (passkey, PIN or a fresh
 * sign-in). It lives in memory only: never in localStorage, the query
 * persister or a cookie, so a reload, a new tab or a closed app is locked
 * again. `fetch.ts` attaches it to Ditto API requests as
 * `X-Ditto-Subject-Unlock`; the backend refuses locked subjects without it.
 *
 * The session also ends early when the tab is hidden for a while, when the
 * person taps Lock, or when the account changes.
 */

export const SUBJECT_UNLOCK_HEADER = "X-Ditto-Subject-Unlock"

/** Query roots whose answers change with the unlock state. */
export const SUBJECT_PRIVACY_QUERY_ROOTS: ReadonlySet<string> = new Set([
  "top-subjects",
  "subject-memories",
  "subject-privacy",
  "subject-search",
])

/** How long the tab may stay hidden before locked subjects lock again. */
const HIDDEN_RELOCK_MS = 60_000

interface UnlockSession {
  token: string
  expiresAt: number
  uid: string
}

// `current` is the source of truth so non-reactive callers (fetch headers,
// the persister) see a change immediately; Solid 2 defers signal reads until
// the next flush. `version` only tells reactive readers to look again.
let current: UnlockSession | null = null
const [version, setVersion] = createSignal(0, { ownedWrite: true })
function session(): UnlockSession | null {
  version()
  return current
}
function setSession(next: UnlockSession | null): void {
  current = next
  setVersion((v) => v + 1)
}
let expiryTimer: ReturnType<typeof setTimeout> | undefined
let hiddenSince: number | undefined
let boundClient: QueryClient | undefined

/** True while this tab holds a live unlock session. */
export function subjectsUnlocked(): boolean {
  const s = session()
  return !!s && s.expiresAt > Date.now()
}

/** Non-reactive form for code outside a tracking scope. */
export function subjectsUnlockedNow(): boolean {
  return !!current && current.expiresAt > Date.now()
}

/**
 * True from the moment a session starts until its answers have been dropped
 * from the cache, including the gap between `expiresAt` passing and the
 * expiry timer clearing it. The persister uses this rather than
 * `subjectsUnlockedNow()` so data fetched while unlocked can never be written
 * to disk in that gap.
 */
export function subjectUnlockSessionHeld(): boolean {
  return current !== null
}

/** When the current unlock ends (ms since epoch), or undefined. */
export function subjectUnlockExpiresAt(): number | undefined {
  return session()?.expiresAt
}

/**
 * The header value for a Ditto API request made as `uid`, or undefined. A
 * token is never sent for a different account than the one that unlocked.
 */
export function subjectUnlockHeaderFor(
  uid: string | undefined
): string | undefined {
  const s = current
  if (!s || !uid || s.uid !== uid || s.expiresAt <= Date.now()) return undefined
  return s.token
}

export function isSubjectPrivacyQuery(query: Pick<Query, "queryKey">): boolean {
  const root = query.queryKey[0]
  return typeof root === "string" && SUBJECT_PRIVACY_QUERY_ROOTS.has(root)
}

/**
 * Lets the unlock state refresh subject queries. Called once from the app
 * root with the shared client.
 */
export function bindSubjectUnlockQueryClient(client: QueryClient): void {
  boundClient = client
}

function refreshSubjectQueries(dropCached: boolean): void {
  const client = boundClient
  if (!client) return
  if (dropCached) {
    // Locking must not leave unlocked answers in memory for the next render.
    client.removeQueries({ predicate: isSubjectPrivacyQuery })
  }
  void client.invalidateQueries({ predicate: isSubjectPrivacyQuery })
}

/**
 * Store a fresh unlock session minted by the backend. Returns false, storing
 * nothing, when the grant is unusable (no token, or already expired).
 */
export function setSubjectUnlock(
  token: string,
  expiresAt: string,
  uid: string
): boolean {
  const exp = Date.parse(expiresAt)
  if (!token || !uid || !Number.isFinite(exp) || exp <= Date.now()) return false
  const previousUid = current?.uid
  setSession({ token, expiresAt: exp, uid })
  // Reset the hidden-relock anchor so a fresh unlock after a long hidden
  // period is not cleared on return to visible
  // (TLA+ counterexample: Init -> hideTab -> tickClock -> tickClock -> unlockAsU1 -> showTab).
  hiddenSince =
    typeof document !== "undefined" && document.visibilityState === "hidden"
      ? Date.now()
      : undefined
  if (expiryTimer) clearTimeout(expiryTimer)
  expiryTimer = setTimeout(() => clearSubjectUnlock(), exp - Date.now())
  // Drop cached unlocked answers when unlocking directly for another account
  // (TLA+ counterexample: Init -> unlockAsU1 -> fetchUnlockedSubjectData -> unlockAsU2).
  refreshSubjectQueries(previousUid !== undefined && previousUid !== uid)
  return true
}

/** End the local unlock session (the server session is ended separately). */
export function clearSubjectUnlock(): void {
  if (expiryTimer) {
    clearTimeout(expiryTimer)
    expiryTimer = undefined
  }
  hiddenSince = undefined
  const had = current !== null
  setSession(null)
  if (had) refreshSubjectQueries(true)
}

/** Lock again when the account changes. */
export function syncSubjectUnlockAccount(uid: string | undefined): void {
  const s = current
  if (s && s.uid !== uid) clearSubjectUnlock()
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenSince = Date.now()
      return
    }
    if (
      hiddenSince !== undefined &&
      Date.now() - hiddenSince >= HIDDEN_RELOCK_MS
    ) {
      clearSubjectUnlock()
    }
    hiddenSince = undefined
  })
}

/**
 * "Show hidden subjects" in the Memories list. Per tab and not persisted, so
 * hidden subjects are hidden again next time the app opens.
 */
export const [showHiddenSubjects, setShowHiddenSubjects] = createSignal(false)
