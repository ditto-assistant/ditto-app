/**
 * Simulator-mode replacement for @/lib/fetch.
 * Bypasses Firebase auth entirely — no TDZ issues.
 */

import { SIMULATOR_TOKEN, SIMULATOR_USER_ID } from "./simulatorConfig"

// Use same-origin for SW interception in iframe mode,
// or localhost:4100 for standalone simulator dev mode
const BASE_URL =
  typeof window !== "undefined" && window.location.origin !== "null"
    ? window.location.origin
    : "http://localhost:4100"

/** No-op — auth is always "ready" in simulator mode */
export function waitForAuthReady(): Promise<any> {
  return Promise.resolve({
    uid: SIMULATOR_USER_ID,
    email: "alex.demo@university.edu",
    getIdToken: async () => SIMULATOR_TOKEN,
  })
}

/**
 * Simulator version of fetchWithDittoHeaders.
 * Always authenticated, always points to simulator server.
 */
export async function fetchWithDittoHeaders(
  urlOrFn: string | ((userId: string) => string),
  options: RequestInit & { headers?: Record<string, string> } = {}
): Promise<Response> {
  const headers = new Headers(options.headers)
  headers.set("X-Device-ID", "simulator-device")
  headers.set("X-App-Version", "simulator-0.1.0")
  headers.set("X-Platform", "web")
  headers.set("Authorization", `Bearer ${SIMULATOR_TOKEN}`)
  headers.set("X-Email", "alex.demo@university.edu")

  let url: string
  if (typeof urlOrFn === "function") {
    url = `${BASE_URL}${urlOrFn(SIMULATOR_USER_ID)}`
  } else if (urlOrFn.startsWith("http")) {
    url = urlOrFn
  } else {
    url = `${BASE_URL}${urlOrFn}`
  }

  return fetch(url, { ...options, headers })
}
