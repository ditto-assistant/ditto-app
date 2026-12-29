import { Capacitor } from "@capacitor/core"
import type { User } from "firebase/auth"
import { getAPIBaseURL } from "@/lib/apiBase"
import { isBlockedAccountError } from "@/lib/blockedAccount"
import { getActiveAuth } from "@/lib/firebase"

/**
 * Mirrors the app's Firebase accounts into the first-party session cookies
 * shared by admin.heyditto.ai, developer.heyditto.ai and share.heyditto.ai.
 *
 * The backend keeps one active `__session` cookie plus a roster cookie per
 * signed-in account (see /api/v5/auth/session). Every call here is best
 * effort: the app's own Firebase sessions remain the source of truth, and a
 * failed mirror never blocks sign-in or switching.
 */

export interface SharedSessionAccount {
  userID: string
  email: string
  displayName?: string
  photoURL?: string
  emailVerified: boolean
  active: boolean
}

export interface SharedSession {
  /** Empty when no account is active but the roster still holds accounts. */
  userID: string
  email: string
  emailVerified: boolean
  accounts: SharedSessionAccount[]
}

/**
 * Only a sign-in this recent can be promoted into a durable session cookie
 * (the backend enforces five minutes on the token's auth_time). Reloads with
 * an old sign-in skip the mirror instead of failing it.
 */
const RECENT_SIGN_IN_WINDOW_MS = 4 * 60_000

const FIRST_PARTY_HOSTS = ["heyditto.ai", "localhost", "127.0.0.1"]

/**
 * Production cookies and environment-specific preview cookies support first-party origins. Only those origins can
 * carry it. Native shells keep their own Firebase sessions and preview hosts
 * on other domains cannot receive the cookie at all.
 */
export function sharedSessionSupported(): boolean {
  if (typeof window === "undefined" || typeof fetch !== "function") return false
  if (import.meta.env.VITE_SIMULATOR === "true") return false
  if (Capacitor.isNativePlatform()) return false
  const host = window.location.hostname.toLowerCase()
  return FIRST_PARTY_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  )
}

async function sessionFetch(path: string, init: RequestInit = {}) {
  return fetch(`${getAPIBaseURL()}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(init.headers ?? {}),
    },
  })
}

function warn(action: string, error: unknown) {
  console.warn(`[sharedSession] ${action} failed`, error)
}

/**
 * Reads the shared session. An empty roster when nothing is signed in (the
 * backend's 401); null when it could not be read at all, which is not the
 * same thing and must not be treated as an empty roster.
 */
export async function readSharedSession(): Promise<SharedSession | null> {
  if (!sharedSessionSupported()) return null
  try {
    const response = await sessionFetch("/api/v5/auth/session")
    const signedOut = {
      userID: "",
      email: "",
      emailVerified: false,
      accounts: [],
    }
    if (response.status === 401) return signedOut
    if (!response.ok)
      return isBlockedAccountError(await response.json().catch(() => null))
        ? signedOut
        : null
    const body = (await response.json()) as Partial<SharedSession>
    return {
      userID: body.userID ?? "",
      email: body.email ?? "",
      emailVerified: Boolean(body.emailVerified),
      accounts: Array.isArray(body.accounts) ? body.accounts : [],
    }
  } catch (error) {
    warn("read", error)
    return null
  }
}

function signedInRecently(user: User, now = Date.now()) {
  const lastSignIn = user.metadata?.lastSignInTime
  if (!lastSignIn) return false
  const at = Date.parse(lastSignIn)
  return Number.isFinite(at) && now - at <= RECENT_SIGN_IN_WINDOW_MS
}

/**
 * Files a freshly signed-in account into the shared roster and makes it the
 * active cookie session. Silently skipped for stale sign-ins (page reloads).
 */
export async function mirrorSignIn(user: User): Promise<boolean> {
  if (!sharedSessionSupported() || !signedInRecently(user)) return false
  try {
    const token = await user.getIdToken()
    const response = await sessionFetch("/api/v5/auth/session", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    })
    return response.ok
  } catch (error) {
    warn("sign-in mirror", error)
    return false
  }
}

/**
 * Re-mints this browser's shared session cookie after a credential change.
 *
 * Changing a password revokes every token minted before it — including the
 * `__session` cookie held right here, which the backend verifies with
 * `VerifySessionCookieAndCheckRevoked`. Without this, the user who changes
 * their own password is quietly signed out of the consoles and share pages on
 * the very browser they did it from, while the app itself carries on because
 * the Firebase SDK refreshed its own tokens.
 *
 * Takes a fresh ID token so the backend's recent-sign-in gate sees the
 * re-authentication that just happened; `forceRefresh: false` is for callers
 * that have already forced one and would otherwise pay for a second round
 * trip. Best effort like the rest of this module: a failure here never turns a
 * successful password change into a failed one.
 */
export async function remintActiveSession(
  user: User,
  options: { forceRefresh?: boolean } = {}
): Promise<boolean> {
  if (!sharedSessionSupported()) return false
  try {
    if (getActiveAuth().currentUser !== user) return false
    const token = await user.getIdToken(options.forceRefresh ?? true)
    // Refreshing may outlive an account switch; never reactivate its old cookie.
    if (getActiveAuth().currentUser !== user) return false
    const response = await sessionFetch("/api/v5/auth/session", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    })
    return response.ok
  } catch (error) {
    warn("session re-mint", error)
    return false
  }
}

/**
 * What an enroll attempt told the caller. Only `failed` is usually about this
 * account alone: its token could not be refreshed, or the backend answered
 * 401, as it does for an expired or revoked token. The backend also answers
 * 401 when it cannot verify the token or mint the session cookie on
 * Firebase's side; that repeats for every account, but the caller cannot
 * tell it apart, so it costs one request per held account. The rest would be
 * the same for every account.
 * `rosterFull` is the backend's 409: this browser's roster already holds as
 * many accounts as it allows. `refused` is any other answer, such as an
 * untrusted origin (403), a rate limit (429), a cookie jar refused with a
 * readable 431, or the session service being down (5xx). `unreachable` is a
 * request that never got an answer (offline, or an edge 431 the browser
 * reports as a CORS failure).
 */
export type EnrollOutcome =
  | "enrolled"
  | "rosterFull"
  | "refused"
  | "unreachable"
  | "failed"

/**
 * Files an account the app already holds into the shared roster, however old
 * its sign-in. The backend keeps the current active session unless none is
 * active. Used on load to bring pre-existing accounts along to the consoles.
 */
export async function enrollAccount(user: User): Promise<EnrollOutcome> {
  if (!sharedSessionSupported()) return "failed"
  let token: string
  try {
    token = await user.getIdToken()
  } catch (error) {
    warn("enroll", error)
    return "failed"
  }
  try {
    const response = await sessionFetch("/api/v5/auth/session/enroll", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.ok) return "enrolled"
    if (response.status === 409) return "rosterFull"
    return response.status === 401 ? "failed" : "refused"
  } catch (error) {
    warn("enroll", error)
    return "unreachable"
  }
}

/** Makes `userID` the active cookie session on every HeyDitto site. */
export async function mirrorSwitch(userID: string): Promise<boolean> {
  if (!sharedSessionSupported() || !userID) return false
  try {
    const response = await sessionFetch("/api/v5/auth/session/switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userID }),
    })
    return response.ok
  } catch (error) {
    warn("switch mirror", error)
    return false
  }
}

/** Removes one account from the shared roster. */
export async function mirrorRemove(userID: string): Promise<boolean> {
  if (!sharedSessionSupported() || !userID) return false
  try {
    const response = await sessionFetch(
      `/api/v5/auth/session?userID=${encodeURIComponent(userID)}`,
      { method: "DELETE" }
    )
    return response.ok
  } catch (error) {
    warn("remove mirror", error)
    return false
  }
}

/**
 * Asks the backend for a Firebase custom token for an account that is signed
 * in on this browser (roster cookie) but not yet in the app. Null when the
 * account is unknown or the host cannot share cookies.
 */
export async function requestHandoff(userID: string): Promise<string | null> {
  if (!sharedSessionSupported() || !userID) return null
  try {
    const response = await sessionFetch("/api/v5/auth/session/handoff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userID }),
    })
    if (!response.ok) return null
    const body = (await response.json()) as { customToken?: string }
    return typeof body.customToken === "string" && body.customToken
      ? body.customToken
      : null
  } catch (error) {
    warn("handoff", error)
    return null
  }
}
