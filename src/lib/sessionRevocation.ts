import type { User } from "firebase/auth"
import { hasFirebaseErrorCode } from "@/lib/firebaseErrors"

/**
 * Noticing that Firebase has revoked this browser's credential.
 *
 * Changing a password revokes every refresh token minted before it, and the
 * backend rejects the stale ID tokens that go with them — every verify there
 * runs `VerifyIDTokenAndCheckRevoked`. What neither side does on its own is
 * tell the *other* browser. `getIdToken()` returns the cached ID token until
 * it is within five minutes of expiring, so that tab keeps sending a token the
 * API already refuses, and keeps rendering a signed-in shell, for up to an
 * hour before the SDK finally attempts a refresh and fails.
 *
 * A 401 is the first evidence available, so we act on it: force one token
 * refresh, which is the only call that actually reaches Firebase's token
 * endpoint, and turn "revoked an hour ago" into an error code the app can
 * respond to now.
 */

/**
 * Refresh failures that mean the credential is gone for good.
 *
 * Everything else — `auth/network-request-failed` above all — is a failure to
 * ask the question, not an answer to it, and must never sign anyone out.
 */
const REVOKED_CREDENTIAL_CODES = [
  "auth/user-token-expired",
  "auth/invalid-user-token",
  "auth/user-disabled",
  "auth/user-not-found",
  "auth/invalid-refresh-token",
] as const

export function isRevokedCredentialError(error: unknown): boolean {
  return hasFirebaseErrorCode(error, ...REVOKED_CREDENTIAL_CODES)
}

/** Called with the uid whose credential Firebase has revoked, and its answer. */
export type RevokedCredentialHandler = (uid: string, error: unknown) => void

const handlers = new Set<RevokedCredentialHandler>()

/**
 * Registers a listener for confirmed revocations; returns an unsubscribe.
 *
 * Kept as a registry rather than a direct import so the fetch layer stays free
 * of any dependency on the auth provider that owns signing out.
 */
export function onCredentialRevoked(
  handler: RevokedCredentialHandler
): () => void {
  handlers.add(handler)
  return () => {
    handlers.delete(handler)
  }
}

// One check per account at a time. A screen full of queries all 401ing at once
// must not become a screen full of token refreshes.
const inFlight = new Map<string, Promise<boolean>>()

/**
 * Asks Firebase whether this account's session is still alive.
 *
 * Returns true while the credential is good, and true as well when the check
 * could not be completed — an unreachable network is not a revocation. Returns
 * false only once revocation is confirmed, after notifying listeners.
 *
 * Never retries the caller's request: a 401 on a mutation that did go through
 * must not replay it.
 */
export function revalidateCredential(user: User): Promise<boolean> {
  const existing = inFlight.get(user.uid)
  if (existing) return existing

  const check = (async () => {
    try {
      await user.getIdToken(true)
      return true
    } catch (error) {
      if (!isRevokedCredentialError(error)) {
        console.warn("[auth] could not revalidate credential", error)
        return true
      }
      for (const handler of [...handlers]) {
        try {
          handler(user.uid, error)
        } catch (handlerError) {
          console.error("[auth] revocation handler failed", handlerError)
        }
      }
      return false
    } finally {
      inFlight.delete(user.uid)
    }
  })()

  inFlight.set(user.uid, check)
  return check
}
