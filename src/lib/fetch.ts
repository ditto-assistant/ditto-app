import packageJson from "../../package.json"
import { getDeviceID } from "./deviceId"
import { auth } from "./firebase"
import { getPlatformString } from "./platform"

export async function fetchWithDittoHeaders(
  urlOrBuilder: string | ((userID: string) => string),
  options: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(options.headers)
  headers.set("X-Device-ID", getDeviceID())
  headers.set("X-App-Version", packageJson.version)
  headers.set("X-Platform", getPlatformString())

  let url: string

  if (typeof urlOrBuilder === "function") {
    // Callback requires authenticated user
    if (!auth.currentUser) {
      return new Response(JSON.stringify({ error: "User not logged in" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    }
    const token = await auth.currentUser.getIdToken()
    headers.set("Authorization", `Bearer ${token}`)
    headers.set("X-Email", auth.currentUser.email ?? "")
    url = urlOrBuilder(auth.currentUser.uid)
  } else {
    // Static URL - add auth if available
    url = urlOrBuilder
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken()
      headers.set("Authorization", `Bearer ${token}`)
      headers.set("X-Email", auth.currentUser.email ?? "")
    }
  }

  return fetch(url, { ...options, headers })
}
