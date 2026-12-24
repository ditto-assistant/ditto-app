import { User } from "firebase/auth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { mayCarryDittoCredentials } from "@/lib/apiBase"
import { APP_VERSION, getDeviceID } from "./deviceId"
import { getActiveAuth } from "./firebase"
import { getPlatformString } from "./platform"
import { revalidateCredential } from "./sessionRevocation"
import { abortable } from "./abortable"
import { admitPrincipal } from "./principalGate"
import { SUBJECT_UNLOCK_HEADER, subjectUnlockHeaderFor } from "./subjectUnlock"

// Promise that resolves when Firebase auth state is determined (after page refresh)
let authReadyPromise: {
  authID: string
  promise: Promise<User | null>
} | null = null

/**
 * Returns a promise that resolves when Firebase auth state is ready.
 * On page refresh, auth.currentUser is null until onAuthStateChanged fires.
 * This ensures we wait for the auth state to be determined before checking currentUser.
 */
export function waitForAuthReady(): Promise<User | null> {
  const auth = getActiveAuth()

  // If auth.currentUser is already set, auth is ready
  if (auth.currentUser) {
    return Promise.resolve(auth.currentUser)
  }

  // Create a singleton promise to avoid multiple listeners
  if (!authReadyPromise || authReadyPromise.authID !== auth.app.name) {
    const authID = auth.app.name
    authReadyPromise = {
      authID,
      promise: new Promise<User | null>((resolve) => {
        const unsubscribe = auth.onAuthStateChanged((user) => {
          unsubscribe()
          if (authReadyPromise?.authID === authID) {
            authReadyPromise = null // Reset for future calls
          }
          resolve(user)
        })
      }),
    }
  }

  return authReadyPromise.promise
}

/**
 * PUT bytes to a storage-provider presigned URL. A plain fetch on purpose: the
 * signature lives in the URL and Ditto auth headers must not be sent to the
 * bucket. It sits in the fetch layer so simulator builds can answer it too.
 */
export function fetchPresignedUpload(
  url: string,
  init: RequestInit
): Promise<Response> {
  return fetch(url, init)
}

export async function fetchWithDittoHeaders(
  urlOrBuilder: string | ((userID: string) => string),
  options: RequestInit = {}
): Promise<Response> {
  const user = await abortable(options.signal, waitForAuthReady)
  return fetchWithDittoHeadersForUser(user, urlOrBuilder, options)
}

/**
 * Fetch with an immutable auth principal captured by the caller.
 *
 * This is required for requests that do meaningful async work before or while
 * resolving their URL. Consulting the active Firebase app afterward can move
 * the request to a newly selected account or Ditto.
 */
export async function fetchWithDittoHeadersForUser(
  user: User | null,
  urlOrBuilder: string | ((userID: string) => string),
  options: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(options.headers)
  headers.set("X-Device-ID", getDeviceID())
  headers.set("X-App-Version", APP_VERSION)
  headers.set("X-Platform", getPlatformString())
  let url: string
  let credentialed = false
  if (typeof urlOrBuilder === "function") {
    if (!user) {
      return new Response(JSON.stringify({ error: "User not logged in" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    }
    await admitPrincipal(user.uid, options.signal)
    const token = await abortable(options.signal, () => user.getIdToken())
    headers.set("Authorization", `Bearer ${token}`)
    url = `${getAPIBaseURL()}${urlOrBuilder(user.uid)}`
    credentialed = true
  } else {
    url = urlOrBuilder
    // An absolute URL can come from data or a link; only Ditto's own hosts
    // ever see the user's token.
    if (user && mayCarryDittoCredentials(url)) {
      await admitPrincipal(user.uid, options.signal)
      const token = await abortable(options.signal, () => user.getIdToken())
      headers.set("Authorization", `Bearer ${token}`)
      credentialed = true
    }
  }

  // Locked memory subjects open only for the account that unlocked them, and
  // only on requests that already carry that account's Ditto credentials.
  if (credentialed) {
    const unlock = subjectUnlockHeaderFor(user?.uid)
    if (unlock) headers.set(SUBJECT_UNLOCK_HEADER, unlock)
  }

  // In particular, never dispatch a mutation whose token arrived AFTER its
  // caller timed out. A UI-only deadline would otherwise leave a live send.
  options.signal?.throwIfAborted()
  const response = await fetch(url, { ...options, headers })
  // Only a 401 to a request that carried this user's token says anything about
  // the session; another host's 401 is its own business.
  if (response.status === 401 && user && credentialed) {
    // The only place the app learns that another device revoked this session
    // (a password change there kills the tokens minted here). Fire and forget:
    // the check never replays the request, so a mutation cannot run twice, and
    // a 401 that is simply this endpoint's answer costs one token refresh.
    void revalidateCredential(user)
  }
  return response
}
