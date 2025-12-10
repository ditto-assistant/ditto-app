import { getDeviceID } from "./deviceId"
import { getPlatformString } from "./platform"
import { auth } from "./firebase"
import { User } from "firebase/auth"
import packageJson from "../../package.json"

// Promise that resolves when Firebase auth state is determined (after page refresh)
let authReadyPromise: Promise<User | null> | null = null

/**
 * Returns a promise that resolves when Firebase auth state is ready.
 * On page refresh, auth.currentUser is null until onAuthStateChanged fires.
 * This ensures we wait for the auth state to be determined before checking currentUser.
 */
export function waitForAuthReady(): Promise<User | null> {
  // If auth.currentUser is already set, auth is ready
  if (auth.currentUser) {
    return Promise.resolve(auth.currentUser)
  }

  // Create a singleton promise to avoid multiple listeners
  if (!authReadyPromise) {
    authReadyPromise = new Promise<User | null>((resolve) => {
      const unsubscribe = auth.onAuthStateChanged((user) => {
        unsubscribe()
        authReadyPromise = null // Reset for future calls
        resolve(user)
      })
    })
  }

  return authReadyPromise
}

export async function fetchWithDittoHeaders(
  urlOrBuilder: string | ((userID: string) => string),
  options: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(options.headers)
  headers.set("X-Device-ID", getDeviceID())
  headers.set("X-App-Version", packageJson.version)
  headers.set("X-Platform", getPlatformString())

  // Wait for auth state to be determined (handles page refresh case)
  const user = await waitForAuthReady()

  let url: string

  if (typeof urlOrBuilder === "function") {
    // Callback requires authenticated user
    if (!user) {
      return new Response(JSON.stringify({ error: "User not logged in" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    }
    const token = await user.getIdToken()
    headers.set("Authorization", `Bearer ${token}`)
    headers.set("X-Email", user.email ?? "")
    url = urlOrBuilder(user.uid)
  } else {
    // Static URL - add auth if available
    url = urlOrBuilder
    if (user) {
      const token = await user.getIdToken()
      headers.set("Authorization", `Bearer ${token}`)
      headers.set("X-Email", user.email ?? "")
    }
  }

  return fetch(url, { ...options, headers })
}
