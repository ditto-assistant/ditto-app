import { afterEach, describe, expect, it, vi } from "vitest"
import {
  answeredByMockFetchLegacy,
  fetchWithDittoHeadersForUser,
  MOCK_FETCH_LEGACY_PATHS,
} from "./mockFetch"
import {
  clearSimulatorOverrides,
  setSimulatorOverride,
} from "./simulatorOverrides"
import { resetSimulatorLatencyCache } from "./simulatorLatency"

describe("benchmark raw response coverage", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    window.sessionStorage.clear()
    window.history.replaceState({}, "", "/")
    resetSimulatorLatencyCache()
    delete window.__dittoSimRequests
  })

  it("preserves unregistered JSON HTTP errors and marks their missing measurements", async () => {
    window.history.replaceState({}, "", "/?simWire=1&simLatency=0")
    resetSimulatorLatencyCache()
    window.__dittoSimRequests = []
    const response = new Response(
      JSON.stringify({ error: "synthetic missing route" }),
      {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }
    )
    const clone = vi.spyOn(response, "clone")
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response))
    const result = await fetchWithDittoHeadersForUser(
      { uid: "u", email: null, getIdToken: async () => "synthetic-token" },
      "/api/v5/users/u/content"
    )
    expect(result).toBe(response)
    expect(result.status).toBe(503)
    expect(await result.json()).toEqual({ error: "synthetic missing route" })
    const request = window.__dittoSimRequests[0]
    expect(request.measurementError).toBe(
      "JSON response has no byte-count metadata"
    )
    expect(request.bodyBytes).toBeUndefined()
    expect(request.end).toBeGreaterThanOrEqual(request.start)
    expect(request.jsonParseMs).toBeGreaterThanOrEqual(0)
    expect(clone).not.toHaveBeenCalled()
  })
})

describe("simulator account-pinned fetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("keeps pilot capability discovery and denied credit grants off the network", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("Network escaped"))
    vi.stubGlobal("fetch", fetchMock)
    const user = {
      uid: "sim-user-001",
      email: "simulator@example.com",
      getIdToken: async () => "simulator-token",
    }
    const status = await fetchWithDittoHeadersForUser(
      user,
      `/api/v2/users/${user.uid}/orchestration?kgID=workspace`
    )
    expect(status.status).toBe(200)
    expect(await status.json()).toMatchObject({
      enabled: false,
      ready: false,
      canCreatePreviewCredits: false,
    })
    const grant = await fetchWithDittoHeadersForUser(
      user,
      `/api/v2/users/${user.uid}/orchestration/preview-credits`,
      { method: "POST" }
    )
    expect(grant.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("uses the captured principal for URL and auth headers", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal("fetch", fetchMock)

    await fetchWithDittoHeadersForUser(
      {
        uid: "captured-user",
        email: "captured@example.com",
        getIdToken: async () => "captured-token",
      },
      (uid) => `/api/v5/users/${uid}/content`
    )

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    const headers = options.headers as Headers
    expect(url).toContain("/api/v5/users/captured-user/content")
    expect(headers.get("Authorization")).toBe("Bearer captured-token")
    expect(headers.get("X-Email")).toBeNull()
  })

  it.each(["user:8673243716", "chat:5152192324", "channel:4449218883"])(
    "keeps connector avatar %s inside the simulator",
    async (peer) => {
      const fetchMock = vi.fn().mockRejectedValue(new Error("Network escaped"))
      vi.stubGlobal("fetch", fetchMock)
      const user = {
        uid: "captured-user",
        email: "captured@example.com",
        getIdToken: async () => "captured-token",
      }

      for (const url of [
        `/api/v5/users/${user.uid}/connectors/telegram/avatars/${peer}`,
        (uid: string) =>
          `/api/v5/users/${uid}/connectors/telegram/avatars/${encodeURIComponent(peer)}`,
      ]) {
        const response = await fetchWithDittoHeadersForUser(user, url)
        expect(response.status).toBe(404)
        expect(await response.json()).toEqual({ error: "not found" })
      }

      expect(fetchMock).not.toHaveBeenCalled()
    }
  )

  it("fails closed when a user-scoped URL has no captured principal", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const response = await fetchWithDittoHeadersForUser(
      null,
      (uid) => `/api/v5/users/${uid}/content`
    )

    expect(response.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("legacy mockFetch paths", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // mockFetchDittoAPI defers these to mockFetch; each one must really be
  // answered here, or deferring would send it to the network.
  const samples: Array<[string, string]> = [
    [
      "GET",
      "/api/v5/users/u/connectors/groupme/avatar?url=https%3A%2F%2Fi.groupme.com%2Ffixture",
    ],
    ["GET", "/api/v5/users/u/connectors/telegram/avatars/user:1"],
    ["GET", "/api/v5/users/u/connectors/whatsapp/avatars/peer"],
    ["PATCH", "/api/v4/users/u/google/settings"],
    ["GET", "/api/v3/users/u/sessions"],
    ["GET", "/api/v4/users/u/kg/subjects/top"],
    ["GET", "/api/v4/users/u/kg/subjects/search?query=launch"],
    ["GET", "/api/v4/users/u/memories/search-with-details?query=x"],
    ["POST", "/api/v2/users/u/profile/avatar"],
    ["DELETE", "/api/v2/users/u/discord/installs/i"],
    ["PATCH", "/api/v2/users/u/slack/installs/sim-slack-install-1"],
    ["GET", "/api/v2/users/u/slack/status"],
    ["GET", "/api/v2/users/u/discord/status"],
    ["GET", "/api/v2/users/u/github/status"],
    ["GET", "/api/v2/users/u/github/repos"],
  ]

  it.each(samples)(
    "%s %s is predicted and answered locally",
    async (method, url) => {
      expect(
        answeredByMockFetchLegacy(new URL(url, "https://x").pathname, method)
      ).toBe(true)
      const fetchMock = vi.fn().mockRejectedValue(new Error("Network escaped"))
      vi.stubGlobal("fetch", fetchMock)
      const response = await fetchWithDittoHeadersForUser(
        { uid: "u", email: "u@example.com", getIdToken: async () => "t" },
        url,
        { method, body: method === "GET" ? undefined : "{}" }
      )
      expect(response).toBeInstanceOf(Response)
      expect(fetchMock).not.toHaveBeenCalled()
    }
  )

  it("covers every predicate entry with a sample", () => {
    for (const entry of MOCK_FETCH_LEGACY_PATHS) {
      expect(
        samples.some(
          ([method, url]) =>
            (entry.method === "*" || entry.method === method) &&
            entry.pattern.test(new URL(url, "https://x").pathname)
        )
      ).toBe(true)
    }
  })
})

describe("prompt-suggestion simulator overrides", () => {
  afterEach(() => {
    clearSimulatorOverrides()
    vi.useRealTimers()
  })

  it("honors a successful custom response and its delay instead of consuming it into the canned stream", async () => {
    vi.useFakeTimers()
    const body = { testResponse: "custom successful override" }
    setSimulatorOverride("/api/v5/prompt-suggestions", {
      status: 200,
      body,
      method: "POST",
      delayMs: 120,
    })
    let settled = false
    const response = fetchWithDittoHeadersForUser(
      { uid: "u", email: "u@example.com", getIdToken: async () => "token" },
      "/api/v5/prompt-suggestions",
      {
        method: "POST",
        body: JSON.stringify({
          mode: "autocomplete",
          agentId: "main",
          prefix: "Draft",
        }),
      }
    ).then((value) => {
      settled = true
      return value
    })
    await vi.advanceTimersByTimeAsync(119)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const result = await response
    expect(result.status).toBe(200)
    expect(await result.json()).toEqual(body)
  })
})
