import { User } from "firebase/auth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { APP_VERSION, getDeviceID } from "./deviceId"
import { getActiveAuth } from "./firebase"
import { getPlatformString } from "./platform"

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
  const headers = new Headers(options.headers)
  headers.set("X-Device-ID", getDeviceID())
  headers.set("X-App-Version", APP_VERSION)
  headers.set("X-Platform", getPlatformString())
  const user = await waitForAuthReady()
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

  return fetch(url, { ...options, headers })
}
