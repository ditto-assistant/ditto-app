/**
 * Simulator-mode replacement for @/lib/fetch.
 * Bypasses Firebase auth entirely — no TDZ issues.
 */

import { handleMockChatSidebar } from "./mockChatSidebar"
import {
  SIMULATOR_EMAIL,
  SIMULATOR_TOKEN,
  SIMULATOR_USER_ID,
} from "./simulatorConfig"
import {
  createSimulatorSession,
  deleteSimulatorSession,
  listSimulatorSessions,
  simulatorRawResponse,
  updateSimulatorSession,
} from "./mockChatState"
import { setSimulatorProfileAvatarUploaded } from "./mockProfileState"
import { updateSimulatorGoogleStatus } from "./mockGoogleState"

const BASE_URL =
  import.meta.env.VITE_SIMULATOR_API_URL || "http://localhost:4100"

const simulatorProfileUploadResponse = () => ({
  balance: 2500,
  email: SIMULATOR_EMAIL,
  firstName: "Maya",
  lastName: "Rivera",
  username: "mayarivera",
  avatarURL: setSimulatorProfileAvatarUploaded(),
  profileDescription:
    "Product-minded founder using Ditto to keep launch decisions and research connected.",
  profileLinks: [
    { title: "Website", url: "https://heyditto.ai" },
    { title: "Demo notes", url: "https://example.com/ditto-demo" },
  ],
  subscriptionStatus: "active",
  cancelAtPeriodEnd: false,
  planTier: 2,
  preferences: {
    preferredModels: {
      mainModel: "openai/gpt-5.6-luna",
      programmerModel: "gpt-5.4-mini",
      imageModel: "gpt-image-1",
      imageModelSize: "1024x1024",
    },
    theme: "dark",
    tools: {
      imageGeneration: true,
      googleSearch: true,
      readLinks: true,
    },
    enterKeyBehavior: "send",
    voice: {
      readAloudVoice: "en-US-Chirp3-HD-Charon",
      realtimeModel: "smart",
    },
    reasoningEffort: "medium",
  },
})

/** No-op — auth is always "ready" in simulator mode */
export function waitForAuthReady(): Promise<any> {
  return Promise.resolve({
    uid: SIMULATOR_USER_ID,
    email: SIMULATOR_EMAIL,
    getIdToken: async () => SIMULATOR_TOKEN,
  })
}

/** Simulator responses are local fixtures and never represent account state. */
export function detectAccountSuspension(_response: Response): Promise<void> {
  return Promise.resolve()
}

type SimulatorAuthUser = {
  uid: string
  email: string | null
  getIdToken: () => Promise<string>
}

/**
 * Simulator version of fetchWithDittoHeaders.
 * Always authenticated, always points to simulator server.
 */
export async function fetchWithDittoHeaders(
  urlOrFn: string | ((userId: string) => string),
  options: RequestInit & { headers?: Record<string, string> } = {}
): Promise<Response> {
  return fetchWithDittoHeadersForUser(
    await waitForAuthReady(),
    urlOrFn,
    options
  )
}

/**
 * Simulator counterpart to the production account-pinned fetch helper.
 * Keeping this export in the alias preserves simulator-build coverage for
 * callers that intentionally capture an immutable auth principal.
 */
export async function fetchWithDittoHeadersForUser(
  user: SimulatorAuthUser | null,
  urlOrFn: string | ((userId: string) => string),
  options: RequestInit & { headers?: Record<string, string> } = {}
): Promise<Response> {
  const headers = new Headers(options.headers)
  headers.set("X-Device-ID", "simulator-device")
  headers.set("X-App-Version", "simulator-0.1.0")
  headers.set("X-Platform", "web")
  if (user) {
    headers.set("Authorization", `Bearer ${await user.getIdToken()}`)
    headers.set("X-Email", user.email ?? "")
  }

  let url: string
  if (typeof urlOrFn === "function") {
    if (!user) {
      return simulatorRawResponse(
        { error: "User not logged in" },
        { status: 401 }
      )
    }
    url = `${BASE_URL}${urlOrFn(user.uid)}`
  } else if (urlOrFn.startsWith("http")) {
    url = urlOrFn
  } else {
    url = `${BASE_URL}${urlOrFn}`
  }

  const parsedURL = new URL(url)
  const path = parsedURL.pathname + parsedURL.search
  const method = options.method ?? "GET"
  const sidebar = handleMockChatSidebar(path, options)
  if (sidebar) {
    return simulatorRawResponse(sidebar.body, { status: sidebar.status })
  }
  const sessionsMatch = parsedURL.pathname.match(
    /^\/api\/v3\/users\/[^/]+\/sessions(?:\/([^/]+))?$/
  )
  if (
    method === "PATCH" &&
    /^\/api\/v4\/users\/[^/]+\/google\/settings$/.test(parsedURL.pathname)
  ) {
    const body = options.body ? JSON.parse(String(options.body)) : {}
    return simulatorRawResponse(updateSimulatorGoogleStatus(body))
  }

  if (sessionsMatch) {
    if (method === "GET" && !sessionsMatch[1]) {
      return simulatorRawResponse(listSimulatorSessions())
    }
    if (method === "POST" && !sessionsMatch[1]) {
      const body = options.body ? JSON.parse(String(options.body)) : {}
      return simulatorRawResponse(createSimulatorSession(body), {
        status: 201,
      })
    }
    if (method === "PATCH" && sessionsMatch[1]) {
      const body = options.body ? JSON.parse(String(options.body)) : {}
      const updated = updateSimulatorSession(
        decodeURIComponent(sessionsMatch[1]),
        body
      )
      return updated
        ? simulatorRawResponse(updated)
        : simulatorRawResponse({ error: "session not found" }, { status: 404 })
    }
    if (method === "DELETE" && sessionsMatch[1]) {
      const deleted = deleteSimulatorSession(
        decodeURIComponent(sessionsMatch[1])
      )
      return deleted
        ? simulatorRawResponse(undefined, { status: 204 })
        : simulatorRawResponse({ error: "session not found" }, { status: 404 })
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/thought-trains/.test(path)) {
    return simulatorRawResponse(
      method === "POST" ? { id: Date.now() } : { thought_trains: [] },
      { status: method === "POST" ? 201 : 200 }
    )
  }

  if (/^\/api\/v2\/users\/[^/]+\/profile\/avatar$/.test(path)) {
    if (method === "POST") {
      return simulatorRawResponse(simulatorProfileUploadResponse())
    }
  }

  return fetch(url, { ...options, headers })
}
