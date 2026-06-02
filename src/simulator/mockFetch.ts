/**
 * Simulator-mode replacement for @/lib/fetch.
 * Bypasses Firebase auth entirely — no TDZ issues.
 */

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
      mainModel: "gpt-5.4-mini",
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
    memory: {
      shortTermMemoryCount: 20,
      longTermMemoryChain: [],
    },
    enterKeyBehavior: "send",
    voice: {
      readAloudVoice: "en-US-Chirp3-HD-Charon",
    },
    reasoningEffort: "",
  },
})

function getSimulatorPlatform() {
  return typeof window !== "undefined" &&
    window.dittoDesktop?.platform === "electron"
    ? "desktop"
    : "web"
}

/** No-op — auth is always "ready" in simulator mode */
export function waitForAuthReady(): Promise<any> {
  return Promise.resolve({
    uid: SIMULATOR_USER_ID,
    email: SIMULATOR_EMAIL,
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
  headers.set("X-Platform", getSimulatorPlatform())
  headers.set("Authorization", `Bearer ${SIMULATOR_TOKEN}`)
  headers.set("X-Email", SIMULATOR_EMAIL)

  let url: string
  if (typeof urlOrFn === "function") {
    url = `${BASE_URL}${urlOrFn(SIMULATOR_USER_ID)}`
  } else if (urlOrFn.startsWith("http")) {
    url = urlOrFn
  } else {
    url = `${BASE_URL}${urlOrFn}`
  }

  const parsedURL = new URL(url)
  const path = parsedURL.pathname + parsedURL.search
  const method = options.method ?? "GET"

  if (/^\/api\/v2\/users\/[^/]+\/github\/status/.test(path)) {
    return simulatorRawResponse({ connected: false })
  }

  if (/^\/api\/v2\/users\/[^/]+\/github\/repos/.test(path)) {
    return simulatorRawResponse({ repos: [] })
  }

  if (/^\/api\/v2\/users\/[^/]+\/github\/auth-url/.test(path)) {
    return simulatorRawResponse({
      state: "simulator-github-state",
      url: "https://github.com/login/oauth/authorize",
    })
  }

  const sessionsMatch = parsedURL.pathname.match(
    /^\/api\/v3\/users\/[^/]+\/sessions(?:\/([^/]+))?$/
  )
  if (sessionsMatch) {
    if (method === "GET" && !sessionsMatch[1]) {
      return simulatorRawResponse(listSimulatorSessions())
    }
    if (method === "POST" && !sessionsMatch[1]) {
      const body = options.body ? JSON.parse(String(options.body)) : {}
      return simulatorRawResponse(createSimulatorSession(body), { status: 201 })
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
