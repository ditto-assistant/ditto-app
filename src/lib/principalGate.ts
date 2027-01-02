import type { User } from "firebase/auth"
import { getActiveAuth } from "./firebase"

/**
 * Holds credentialed work while the account the UI shows is not Firebase's
 * real principal.
 *
 * Firebase's cross-tab storage path changes `currentUser` without running the
 * before-auth middleware. The auth provider then waits for an open IME
 * composition to finish before publishing the new user, so for that window the
 * screen still belongs to the old account while Firebase already holds another
 * (or none). Nothing started from that screen may run as either principal
 * until the transition settles: a request waits, then runs only if the
 * published account did not change and its principal is that account.
 */

/**
 * Thrown when a held request's account changed before it could run. It always
 * means that nothing was sent: whoever started it may keep what they wrote.
 */
export class AccountTransitionPendingError extends DOMException {
  constructor() {
    // Callers already treat an aborted request as a quiet cancellation, and
    // several recognise one only as a DOMException named AbortError.
    super("Account changed while this action was waiting", "AbortError")
  }
}

/**
 * For an action that names who started it. Nobody did (`null`): whoever signs in
 * meanwhile must not finish it. Only an account that was never named may mean
 * the current one.
 */
export function requireAccount(user: User | null): asserts user is User {
  if (!user) throw new AccountTransitionPendingError()
}

/** As requireAccount, and that account is still the one signed in. */
export function requireCurrentAccount(user: User | null): asserts user is User {
  requireAccount(user)
  if (getActiveAuth().currentUser?.uid !== user.uid)
    throw new AccountTransitionPendingError()
}

let publishedPrincipal: (() => string | null) | undefined
let holds = 0
// A transition that ended without publishing Firebase's principal (it failed,
// or a newer change superseded it) keeps the gate held until they agree.
let stranded = false
const waiters = new Set<() => void>()

const principalMismatched = () => {
  const published = publishedPrincipal?.()
  if (!published) return false
  return (getActiveAuth().currentUser?.uid ?? null) !== published
}

/**
 * The auth provider holds the gate while it defers publishing a principal
 * Firebase already changed. Returns the release; releasing twice is a no-op.
 */
export function holdPrincipal() {
  holds++
  let released = false
  return () => {
    if (released) return
    released = true
    holds--
    if (principalMismatched()) stranded = true
    notifyPrincipalChanged()
  }
}

/** The auth provider binds the account it publishes to the UI. */
export function bindPublishedPrincipal(read: () => string | null) {
  publishedPrincipal = read
  notifyPrincipalChanged()
  return () => {
    if (publishedPrincipal === read) publishedPrincipal = undefined
    notifyPrincipalChanged()
  }
}

/** Re-checks held work after the published or real principal changed. */
export function notifyPrincipalChanged() {
  if (stranded && !principalMismatched()) stranded = false
  for (const wake of [...waiters]) wake()
}

/**
 * True while a deferred transition leaves a published account on screen but
 * Firebase's principal is a different user or nobody. A sign-in from no
 * published account is not held.
 */
export function principalTransitionPending() {
  if (holds === 0 && !stranded) return false
  return principalMismatched()
}

/**
 * Admit a credentialed request or token for `uid`. Outside a transition this
 * returns at once; during one it waits for the transition to settle and
 * throws unless the same account is still published, `uid` is that account
 * and Firebase's principal is `uid` too. A mismatch no transition is left to
 * settle is refused at once rather than waited on.
 */
export async function admitPrincipal(
  uid: string,
  signal?: AbortSignal | null
): Promise<void> {
  if (!principalTransitionPending()) return
  const startedFor = publishedPrincipal?.() ?? null
  await new Promise<void>((resolve, reject) => {
    const done = () => {
      waiters.delete(check)
      signal?.removeEventListener("abort", aborted)
    }
    const check = () => {
      // With no transition left to settle (one failed or was superseded), the
      // mismatch has no end to wait for: refuse instead of hanging.
      if (principalTransitionPending() && holds > 0) return
      done()
      resolve()
    }
    const aborted = () => {
      done()
      reject(signal?.reason)
    }
    if (signal?.aborted) return aborted()
    waiters.add(check)
    signal?.addEventListener("abort", aborted, { once: true })
    check()
  })
  // The published signal can lag its write, so also require Firebase's
  // principal: a held request never runs as an account that has left.
  const published = publishedPrincipal?.() ?? null
  const current = getActiveAuth().currentUser?.uid ?? null
  if (published !== startedFor || uid !== published || uid !== current)
    throw new AccountTransitionPendingError()
}
