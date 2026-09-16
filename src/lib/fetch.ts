import { User } from "firebase/auth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { APP_VERSION, getDeviceID } from "./deviceId"
import { getActiveAuth } from "./firebase"
import { getPlatformString } from "./platform"
import {
  parseAccountSuspensionPayload,
  reportAccountSuspension,
} from "./accountSuspension"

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

export async function fetchWithDittoHeaders(
  urlOrBuilder: string | ((userID: string) => string),
  options: RequestInit = {}
): Promise<Response> {
  const user = await waitForAuthReady()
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
  if (typeof urlOrBuilder === "function") {
    if (!user) {
      return new Response(JSON.stringify({ error: "User not logged in" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    }
    const token = await user.getIdToken()
    headers.set("Authorization", `Bearer ${token}`)
    headers.set("X-Email", user.email ?? "")
    url = `${getAPIBaseURL()}${urlOrBuilder(user.uid)}`
  } else {
    url = urlOrBuilder
    if (user) {
      const token = await user.getIdToken()
      headers.set("Authorization", `Bearer ${token}`)
      headers.set("X-Email", user.email ?? "")
    }
  }

  const response = await fetch(url, { ...options, headers })
  await detectAccountSuspension(response)
  return response
}

export async function detectAccountSuspension(response: Response) {
  if (response.status !== 423) return

  try {
    const payload: unknown = await response.clone().json()
    const suspension = parseAccountSuspensionPayload(response.status, payload)
    if (suspension) reportAccountSuspension(suspension)
  } catch {
    // Preserve the original response for its caller. A malformed 423 remains a
    // normal HTTP error rather than triggering a misleading suspension notice.
  }
}
