import { mockPersonalPR } from "./mockPersonalPR"
import {
  benchmarkSpaceForPath,
  LARGE_SPACE_SPECS,
  largeSpaceMemoryCount,
  largeSpaceSubject,
} from "./scenarios/largeSpace"
/**
 * Simulator-mode replacement for @/lib/fetch.
 * Bypasses Firebase auth entirely — no TDZ issues.
 */

import { applySimulatorUploadFault } from "./simulatorUploadFaults"
import { handleMockChatSidebar } from "./mockChatSidebar"
import {
  handleMockAgentSettings,
  isMockAgentSettingsPath,
} from "./mockAgentSettings"
import { matchSimulatorOverride } from "./simulatorOverrides"
import {
  associateSimulatorResponse,
  awaitSimulatorLatency,
  beginSimulatorRequest,
  discardSimulatorRequest,
  finishSimulatorRequest,
  simulatorRequestPath,
  simulatorResponseBodyBytes,
  simulatorWireOptions,
} from "./simulatorLatency"
import {
  SIMULATOR_EMAIL,
  SIMULATOR_TOKEN,
  SIMULATOR_USER_ID,
} from "./simulatorConfig"
import {
  createSimulatorSession,
  deleteSimulatorSession,
  listSimulatorSessions,
  searchSimulatorSubjects,
  simulatorRawResponse,
  simulatorTopSubjects,
  updateSimulatorSession,
} from "./mockChatState"
import { setSimulatorProfileAvatarUploaded } from "./mockProfileState"
import { updateSimulatorGoogleStatus } from "./mockGoogleState"
import { isNewUserScenario } from "./simulatorScenario"
import { handleSimulatorRoutes } from "./routes"
import {
  applySimulatorSubjectEdits,
  isSimulatorPairDeleted,
} from "./routes/memoryFixtures"
import {
  demoMemoryPersonaActive,
  demoPersonaSubjects,
} from "./demoMemoryPersona"
import { simulatorArtifactContentResponse } from "./routes/agentsArtifactContent"
import { recordSimulatorUpload, SIMULATOR_UPLOAD_ORIGIN } from "./mockUploads"
import { mockPromptSuggestions } from "./mockPromptSuggestions"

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
    "Product designer using Ditto to keep research, decisions and design work connected.",
  profileLinks: [
    { title: "Website", url: "https://heyditto.ai" },
    { title: "Portfolio", url: "https://example.com/portfolio" },
  ],
  subscriptionStatus: "active",
  cancelAtPeriodEnd: false,
  planTier: 2,
  preferences: {
    preferredModels: {
      mainModel: "openai/gpt-6-luna",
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

// --- Slack / Discord bot installs ---
// The workspace/server side of a chat app (the /ditto bot), as opposed to the
// history-sync connector mocked in mockFetchDittoAPI. Slack starts with one
// workspace installed and Discord with none, so Settings → Apps shows a
// connected app and an unconnected one side by side.
type SimulatorSlackInstall = {
  id: string
  provider: "slack"
  teamId: string
  teamName: string
  status: string
  defaultKgId: string
  settings: Record<string, unknown>
  createdAt: string
}

let simulatorSlackInstalls: SimulatorSlackInstall[] = isNewUserScenario()
  ? []
  : [
      {
        id: "sim-slack-install-1",
        provider: "slack",
        teamId: "T0SIMULATOR",
        teamName: "Omni Aura",
        status: "active",
        defaultKgId: "",
        settings: { responseMode: "mention", memorySavesEnabled: true },
        createdAt: "2026-01-05T17:20:00.000Z",
      },
    ]

let simulatorDiscordInstalls: {
  settings?: { discordAuthor: import("@/api/discord").DiscordAuthor }
  id: string
  provider: "discord"
  teamId: string
  teamName: string
  status: string
  createdAt: string
  botIdentity?: "canonical" | "byob"
  botApplicationId?: string
  commandName?: string
}[] = []

const simulatorSlackStatus = () => ({
  connected: simulatorSlackInstalls.length > 0,
  installs: simulatorSlackInstalls,
})

const simulatorDiscordStatus = () => ({
  connected: simulatorDiscordInstalls.length > 0,
  installs: simulatorDiscordInstalls,
})

const deleteSimulatorSlackInstall = (id: string) => {
  simulatorSlackInstalls = simulatorSlackInstalls.filter(
    (install) => install.id !== id
  )
}

const updateSimulatorSlackInstall = (
  id: string,
  patch: { settings?: Record<string, unknown>; defaultKgId?: string }
) => {
  const next = simulatorSlackInstalls.find((install) => install.id === id)
  if (!next) return null
  const updated: SimulatorSlackInstall = {
    ...next,
    defaultKgId: patch.defaultKgId ?? next.defaultKgId,
    settings: { ...next.settings, ...(patch.settings ?? {}) },
  }
  simulatorSlackInstalls = simulatorSlackInstalls.map((install) =>
    install.id === id ? updated : install
  )
  return updated
}

const deleteSimulatorDiscordInstall = (id: string) => {
  simulatorDiscordInstalls = simulatorDiscordInstalls.filter(
    (install) => install.id !== id
  )
}

/** A finished bot-install OAuth round trip (routes/connectionsApps.ts). */
export const addSimulatorSlackInstall = (
  install: SimulatorSlackInstall
): SimulatorSlackInstall => {
  const existing = simulatorSlackInstalls.find(
    (candidate) => candidate.teamId === install.teamId
  )
  if (existing) return existing
  simulatorSlackInstalls = [...simulatorSlackInstalls, install]
  return install
}

export const addSimulatorDiscordInstall = (
  install: (typeof simulatorDiscordInstalls)[number]
): (typeof simulatorDiscordInstalls)[number] => {
  const existing = simulatorDiscordInstalls.find(
    (candidate) => candidate.teamId === install.teamId
  )
  if (existing) {
    if (install.settings) existing.settings = install.settings
    return existing
  }
  simulatorDiscordInstalls = [...simulatorDiscordInstalls, install]
  return install
}

/**
 * The command each own bot last registered, by application id. Like the
 * command on Discord, it outlives the bot's installs: deleting the last one
 * and connecting again without a choice keeps it, as the backend does.
 */
const simulatorDiscordCommands = new Map<string, string>()

/** Clears simulated Discord installs and remembered commands (tests). */
export function resetSimulatorDiscordInstalls(): void {
  simulatorDiscordInstalls = []
  simulatorDiscordCommands.clear()
}

/** The command an own bot answers to now (DITTO-3532); undefined if none. */
export const simulatorDiscordCommand = (applicationId: string) =>
  simulatorDiscordInstalls.find(
    (install) =>
      install.botIdentity === "byob" &&
      install.botApplicationId === applicationId &&
      install.commandName
  )?.commandName ?? simulatorDiscordCommands.get(applicationId)

/**
 * Records an own bot's command on every server it is connected to, as the
 * backend does: the command belongs to the bot, not the server.
 */
export const setSimulatorDiscordCommand = (
  applicationId: string,
  commandName: string
) => {
  simulatorDiscordCommands.set(applicationId, commandName)
  simulatorDiscordInstalls = simulatorDiscordInstalls.map((install) =>
    install.botIdentity === "byob" && install.botApplicationId === applicationId
      ? { ...install, commandName }
      : install
  )
}

export const findSimulatorDiscordInstall = (id: string) =>
  simulatorDiscordInstalls.find((install) => install.id === id)

/**
 * Paths the legacy handlers in `fetchWithDittoHeadersForUser` below answer
 * before the route table. mockFetchDittoAPI consults the route table early
 * (synchronously, for timing parity with its own handlers) and must defer
 * these so a broad route such as `/kg/subjects/:subjectId` never shadows the
 * specific `/kg/subjects/top` answered here. Keep in step with the handlers;
 * mockFetch.test.ts checks every entry is really answered locally.
 */
export const MOCK_FETCH_LEGACY_PATHS: ReadonlyArray<{
  method: string
  pattern: RegExp
}> = [
  {
    method: "GET",
    pattern: /^\/api\/v5\/users\/[^/]+\/connectors\/groupme\/avatar$/,
  },
  {
    method: "GET",
    pattern:
      /^\/api\/v5\/users\/[^/]+\/connectors\/(telegram|whatsapp)\/avatars\/[^/]+\/?$/,
  },
  { method: "PATCH", pattern: /^\/api\/v4\/users\/[^/]+\/google\/settings$/ },
  { method: "*", pattern: /^\/api\/v3\/users\/[^/]+\/sessions(?:\/[^/]+)?$/ },
  {
    method: "*",
    pattern: /^\/api\/v4\/users\/[^/]+\/kg\/subjects\/(top|search)$/,
  },
  {
    method: "*",
    pattern: /^\/api\/v4\/users\/[^/]+\/memories\/search-with-details$/,
  },
  { method: "POST", pattern: /^\/api\/v2\/users\/[^/]+\/profile\/avatar$/ },
  {
    method: "DELETE",
    pattern: /^\/api\/v2\/users\/[^/]+\/(slack|discord)\/installs\/[^/]+$/,
  },
  {
    method: "PATCH",
    pattern: /^\/api\/v2\/users\/[^/]+\/slack\/installs\/[^/]+$/,
  },
  {
    method: "GET",
    pattern: /^\/api\/v2\/users\/[^/]+\/(slack|discord|github)\/status$/,
  },
  { method: "GET", pattern: /^\/api\/v2\/users\/[^/]+\/github\/repos$/ },
]

export const answeredByMockFetchLegacy = (
  pathname: string,
  method: string
): boolean =>
  MOCK_FETCH_LEGACY_PATHS.some(
    (entry) =>
      (entry.method === "*" || entry.method === method.toUpperCase()) &&
      entry.pattern.test(pathname)
  )

/**
 * Simulator presigned upload: the simulator's presign handlers hand out
 * `SIMULATOR_UPLOAD_ORIGIN` URLs, so the bytes stay in the page (kept as an
 * object URL for later previews) instead of reaching a real bucket.
 */
export async function fetchPresignedUpload(
  url: string,
  init: RequestInit
): Promise<Response> {
  if (url.startsWith(SIMULATOR_UPLOAD_ORIGIN)) {
    recordSimulatorUpload(url, init.body)
    return new Response(null, { status: 200 })
  }
  return simulatorRawResponse(
    { error: "Uploads to external storage are disabled in the simulator" },
    { status: 400 }
  )
}

/** No-op — auth is always "ready" in simulator mode */
export function waitForAuthReady(): Promise<any> {
  return Promise.resolve({
    uid: SIMULATOR_USER_ID,
    email: SIMULATOR_EMAIL,
    getIdToken: async () => SIMULATOR_TOKEN,
  })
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
  options: RequestInit & {
    headers?: Record<string, string>
    simulatorLatencyWaitedMs?: number
  } = {}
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
  {
    simulatorLatencyWaitedMs = 0,
    ...options
  }: RequestInit & {
    headers?: Record<string, string>
    /** Latency fetchDittoAPI already waited for this round trip, when it forwards. */
    simulatorLatencyWaitedMs?: number
  } = {}
): Promise<Response> {
  const raw =
    typeof urlOrFn === "function"
      ? urlOrFn(user?.uid ?? SIMULATOR_USER_ID)
      : urlOrFn
  const parsed = new URL(raw, "https://simulator.local")
  const path = simulatorRequestPath(raw)
  const record = beginSimulatorRequest(path, options.method ?? "GET")
  // Under the benchmark transport the answer is built after the request's
  // latency, as a server's is (DITTO-3065). A forwarded request waits only
  // what its own latency exceeds the time already waited, so the round trip
  // is waited once and a slower path's simSlow rule still applies.
  await awaitSimulatorLatency(record, options.signal, simulatorLatencyWaitedMs)
  let response: Response
  try {
    response =
      (await applySimulatorUploadFault(
        parsed.pathname,
        options.method ?? "GET",
        options.body,
        options.signal
      )) ?? (await answerSimulatorRequest(user, urlOrFn, options))
  } catch (error) {
    // A failed request (an unmocked path the recorder blocked, an abort) is
    // no longer in flight; leaving it logged would stall __dittoSim.ready().
    discardSimulatorRequest(record)
    throw error
  }
  if (
    record &&
    simulatorWireOptions(record).enabled &&
    response.headers.get("content-type")?.includes("application/json")
  ) {
    // This path already uses a real Response; instrument its actual json()
    // decoder and the logical encoded body instead of adding a second parse.
    const bodyBytes = simulatorResponseBodyBytes(response)
    if (bodyBytes === undefined)
      record.measurementError = "JSON response has no byte-count metadata"
    else record.bodyBytes = bodyBytes
    const json = response.json.bind(response)
    response.json = async () => {
      const start = performance.now()
      const body = await json()
      record.jsonParseMs = performance.now() - start
      return body
    }
  }
  associateSimulatorResponse(response, record)
  await finishSimulatorRequest(record, options.signal)
  return response
}

async function answerSimulatorRequest(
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
  if (
    parsedURL.pathname === "/api/v5/prompt-suggestions" &&
    method === "POST"
  ) {
    const override = matchSimulatorOverride(path, method)
    if (override) {
      if (override.delayMs)
        await new Promise((resolve) => setTimeout(resolve, override.delayMs))
      return simulatorRawResponse(override.body, { status: override.status })
    }
    return mockPromptSuggestions(options)
  }
  if (isMockAgentSettingsPath(path)) {
    const override = matchSimulatorOverride(path, method)
    if (override) {
      if (override.delayMs)
        await new Promise((resolve) => setTimeout(resolve, override.delayMs))
      return simulatorRawResponse(override.body, { status: override.status })
    }
    const settings = handleMockAgentSettings(path, options)
    if (settings)
      return simulatorRawResponse(settings.body, { status: settings.status })
  }
  const sidebar = handleMockChatSidebar(path, options)
  if (sidebar) {
    return simulatorRawResponse(sidebar.body, { status: sidebar.status })
  }
  if (
    method === "GET" &&
    /^\/api\/v5\/users\/[^/]+\/connectors\/groupme\/avatar$/.test(
      parsedURL.pathname
    )
  ) {
    const png = atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg=="
    )
    return new Response(
      Uint8Array.from(png, (c) => c.charCodeAt(0)),
      { headers: { "Content-Type": "image/png" } }
    )
  }
  // Sender avatars (#2760) resolve through fetchWithDittoHeaders, which in
  // simulator builds is THIS module — not the fetchDittoAPI alias where the
  // same route is already answered (mockFetchDittoAPI.ts). The simulator API
  // server has no avatar route, so without this the request hits the real
  // network and every connector-chat scenario logs page errors. 404 is the
  // production answer for a peer with no cached photo; the caller renders the
  // initials fallback.
  if (
    method === "GET" &&
    /^\/api\/v5\/users\/[^/]+\/connectors\/telegram\/avatars\/[^/]+\/?$/.test(
      parsedURL.pathname
    )
  ) {
    if (new URLSearchParams(window.location.search).has("telegramAvatarQA")) {
      return new Response(
        '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="128" r="128" fill="#1f9bd1"/><text x="128" y="168" text-anchor="middle" font-size="128" fill="white">T</text></svg>',
        { headers: { "Content-Type": "image/svg+xml" } }
      )
    }
    return simulatorRawResponse({ error: "not found" }, { status: 404 })
  }
  if (
    method === "GET" &&
    /^\/api\/v5\/users\/[^/]+\/connectors\/whatsapp\/avatars\/[^/]+\/?$/.test(
      parsedURL.pathname
    )
  ) {
    if (new URLSearchParams(window.location.search).has("whatsappQA")) {
      const png = atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg=="
      )
      return new Response(
        Uint8Array.from(png, (char) => char.charCodeAt(0)),
        {
          status: 200,
          headers: { "Content-Type": "image/png" },
        }
      )
    }
    return simulatorRawResponse({ error: "not found" }, { status: 404 })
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
    const override = matchSimulatorOverride(path, method)
    if (override) {
      if (override.delayMs)
        await new Promise((resolve) => setTimeout(resolve, override.delayMs))
      return simulatorRawResponse(override.body, { status: override.status })
    }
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

  // Subject lookups behind the V2 "New agent" sheet's context picker. Without
  // these the sheet falls through to a real backend from inside the simulator.
  if (/^\/api\/v4\/users\/[^/]+\/kg\/subjects\/top$/.test(parsedURL.pathname)) {
    const scenario = benchmarkSpaceForPath(
      parsedURL.pathname + parsedURL.search
    )
    const limit = Math.max(
      1,
      Math.floor(Number(parsedURL.searchParams.get("limit")) || 15)
    )
    const offset = Math.max(
      0,
      Math.floor(Number(parsedURL.searchParams.get("offset")) || 0)
    )
    if (scenario) {
      const totalCount = Math.ceil(
        largeSpaceMemoryCount(LARGE_SPACE_SPECS[scenario]) / 10
      )
      const results = Array.from(
        { length: Math.min(limit, Math.max(0, totalCount - offset)) },
        (_, i) =>
          applySimulatorSubjectEdits(largeSpaceSubject(scenario, offset + i)!)
      ).map((node) => ({
        id: node.id,
        subjectText: node.title,
        description: node.description,
        pairCount: node.pairCount,
        isKeySubject: false,
      }))
      return simulatorRawResponse({
        results,
        metadata: { limit, offset, totalCount },
      })
    }
    if (demoMemoryPersonaActive()) {
      const subjects = demoPersonaSubjects(isSimulatorPairDeleted)
      return simulatorRawResponse({
        results: subjects.slice(offset, offset + limit),
        metadata: { limit, offset, totalCount: subjects.length },
      })
    }
    return simulatorRawResponse({
      results: simulatorTopSubjects(),
      metadata: { limit, offset, totalCount: simulatorTopSubjects().length },
    })
  }

  if (
    /^\/api\/v4\/users\/[^/]+\/kg\/subjects\/search$/.test(parsedURL.pathname)
  ) {
    const query = parsedURL.searchParams.get("query") ?? ""
    const term = query.trim().toLowerCase()
    return simulatorRawResponse({
      results: demoMemoryPersonaActive()
        ? demoPersonaSubjects(isSimulatorPairDeleted).filter(
            (subject) =>
              term && subject.subjectText.toLowerCase().includes(term)
          )
        : searchSimulatorSubjects(query),
      metadata: {
        query,
        topK: Number(parsedURL.searchParams.get("topK") ?? 5),
        minSimilarity: Number(parsedURL.searchParams.get("minSimilarity") ?? 0),
      },
    })
  }

  // The simulator has no memory graph, so memory search resolves empty rather
  // than reaching the network. Subject seeding is what the sheet exercises.
  if (
    /^\/api\/v4\/users\/[^/]+\/memories\/search-with-details$/.test(
      parsedURL.pathname
    )
  ) {
    return simulatorRawResponse({
      memories: [],
      details: {},
      externalMemories: [],
    })
  }

  if (/^\/api\/v2\/users\/[^/]+\/profile\/avatar$/.test(path)) {
    if (method === "POST") {
      return simulatorRawResponse(simulatorProfileUploadResponse())
    }
  }

  // Slack/Discord bot installs behind Settings → Apps. The connector
  // half of each app is mocked in mockFetchDittoAPI; without these the bot half
  // falls through to the network and the tab renders a permanent spinner.
  const slackInstallMatch = parsedURL.pathname.match(
    /^\/api\/v2\/users\/[^/]+\/slack\/installs\/([^/]+)$/
  )
  if (slackInstallMatch && (method === "DELETE" || method === "PATCH")) {
    if (method === "DELETE") {
      deleteSimulatorSlackInstall(decodeURIComponent(slackInstallMatch[1]))
      return simulatorRawResponse({ ok: true })
    }
    const body = options.body ? JSON.parse(String(options.body)) : {}
    const updated = updateSimulatorSlackInstall(
      decodeURIComponent(slackInstallMatch[1]),
      body
    )
    return updated
      ? simulatorRawResponse(updated)
      : simulatorRawResponse({ error: "install not found" }, { status: 404 })
  }
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/slack\/status$/.test(parsedURL.pathname)
  ) {
    return simulatorRawResponse(simulatorSlackStatus())
  }
  const discordInstallMatch = parsedURL.pathname.match(
    /^\/api\/v2\/users\/[^/]+\/discord\/installs\/([^/]+)$/
  )
  if (method === "DELETE" && discordInstallMatch) {
    deleteSimulatorDiscordInstall(decodeURIComponent(discordInstallMatch[1]))
    return simulatorRawResponse({ ok: true })
  }
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/discord\/status$/.test(parsedURL.pathname)
  ) {
    return simulatorRawResponse(simulatorDiscordStatus())
  }

  const pr = mockPersonalPR(parsedURL, method)
  if (pr) return pr
  // GitHub, connected with an app installation. github.ts reaches the network
  // through this same helper, so Settings → Apps renders its connected branch
  // (login, repo picker, tool preferences) in the simulator instead of a
  // permanently disconnected panel.
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/github\/status$/.test(parsedURL.pathname)
  ) {
    return simulatorRawResponse({
      connected: true,
      reauthorizationRequired: false,
      connection: {
        id: "sim-github-connection",
        githubLogin: "mayarivera",
        githubUserId: 4242,
        avatarUrl: "",
        installationId: 99001,
        createdAt: "2026-02-11T09:14:00.000Z",
      },
      dittoAccounts: [{ username: "mayarivera", current: true }],
    })
  }
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/github\/repos$/.test(parsedURL.pathname)
  ) {
    return simulatorRawResponse({
      repos: [
        {
          id: 1,
          name: "ditto-app",
          fullName: "omniaura/ditto-app",
          private: false,
          description: "The Ditto web app.",
          htmlUrl: "https://github.com/omniaura/ditto-app",
          cloneUrl: "https://github.com/omniaura/ditto-app.git",
          language: "TypeScript",
          defaultBranch: "main",
        },
        {
          id: 2,
          name: "backend",
          fullName: "omniaura/backend",
          private: true,
          description: "Ditto's Go backend.",
          htmlUrl: "https://github.com/omniaura/backend",
          cloneUrl: "https://github.com/omniaura/backend.git",
          language: "Go",
          defaultBranch: "main",
        },
      ],
    })
  }

  // Connector sender avatars reach the network through this raw authenticated
  // helper, not fetchDittoAPI. The simulator has no cached peer photos, so use
  // the product's initials fallback without contacting the absent backend.
  if (
    method === "GET" &&
    /^\/api\/v5\/users\/[^/]+\/connectors\/telegram\/avatars\/[^/?]+$/.test(
      parsedURL.pathname
    )
  ) {
    return simulatorRawResponse({ error: "not found" }, { status: 404 })
  }

  // Artifact bytes are not JSON, so they bypass the JSON route table.
  const artifactContent = await simulatorArtifactContentResponse(
    parsedURL,
    method
  )
  if (artifactContent) return artifactContent

  // Routes no legacy handler answers (src/simulator/routes/). Consulted last
  // so the specialised handlers above keep precedence; fetchDittoAPI falls
  // back to this helper, so both fetch layers reach the same table.
  const routed = handleSimulatorRoutes(
    path,
    method,
    options.body,
    options.headers
  )
  if (routed) {
    return simulatorRawResponse(
      routed.status === 204 ? undefined : routed.body,
      {
        status: routed.status,
      }
    )
  }

  return fetch(url, { ...options, headers })
}
