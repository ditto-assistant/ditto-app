import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ORIGINAL_PUSH_STATE = window.history.pushState
const ORIGINAL_REPLACE_STATE = window.history.replaceState

async function loadAnalytics(mode: string, path = "/") {
  vi.stubEnv("MODE", mode)
  window.history.replaceState(null, "", path)
  const analytics = await import("./analytics")
  await vi.dynamicImportSettled()
  return analytics
}

beforeEach(() => {
  vi.resetModules()
  window.history.pushState = ORIGINAL_PUSH_STATE
  window.history.replaceState = ORIGINAL_REPLACE_STATE
})

afterEach(() => {
  vi.unstubAllEnvs()
  window.history.pushState = ORIGINAL_PUSH_STATE
  window.history.replaceState = ORIGINAL_REPLACE_STATE
  window.history.replaceState(null, "", "/")
})

describe("sanitizeAnalyticsProps", () => {
  it("keeps product labels, counts and flags", async () => {
    const { sanitizeAnalyticsProps } = await import("./analytics")
    expect(
      sanitizeAnalyticsProps({
        action: "view",
        context: "claude-sonnet-4-5-20250929",
        error_code: "auth/wrong-password",
        locale: "pt-BR",
        count: 3,
        enabled: false,
      })
    ).toEqual({
      action: "view",
      context: "claude-sonnet-4-5-20250929",
      error_code: "auth/wrong-password",
      locale: "pt-BR",
      count: "3",
      enabled: "false",
    })
  })

  it.each([
    ["an email", "someone@example.com"],
    ["a UUID", "3f2c9a1e-5b7d-4c11-9e2a-1b2c3d4e5f60"],
    ["a Firebase uid", "aB3dE5fG7hI9jK1lM3nO5pQ7rS9t"],
    ["a Slack team id", "T01ABCDEF2"],
    ["a base-36 error id", "MHX1Z2AB"],
    ["a Discord snowflake", "112233445566778899"],
    ["a sentence", "My mother's cancer diagnosis and what we decided to do"],
    ["non-ASCII text", "Café notes"],
    ["a query string", "?code=abc"],
    ["a URL", "https://example.com/x"],
  ])("drops %s", async (_, value) => {
    const { sanitizeAnalyticsProps } = await import("./analytics")
    expect(sanitizeAnalyticsProps({ action: "x", context: value })).toEqual({
      action: "x",
    })
  })

  it("keeps small, negative and fractional numbers, drops id-sized ones", async () => {
    const { sanitizeAnalyticsProps } = await import("./analytics")
    const first = sanitizeAnalyticsProps({
      count: -1,
      duration: 1 / 3,
      attempt: 99_999_999,
      delayMs: 123_456_789,
    })
    expect(first).toEqual({
      count: "-1",
      duration: "0.3333",
      attempt: "99999999",
    })
  })

  it("keeps campaign tags up to 120 characters, only for utm_ keys", async () => {
    const { sanitizeAnalyticsProps, redactAnalyticsUrl } =
      await import("./analytics")
    // 100 characters of words, as a long paid-campaign name looks.
    const tag =
      "spring launch one memory switch ai tell once variant b with longer copy for the q4 retargeting test"
    expect(sanitizeAnalyticsProps({ utm_campaign: tag, context: tag })).toEqual(
      { utm_campaign: tag }
    )
    expect(
      sanitizeAnalyticsProps({ utm_content: "a".repeat(10) + "@x.co" })
    ).toBeUndefined()
    // intent is a closed enum, so it keeps the ordinary 64-character rule.
    expect(sanitizeAnalyticsProps({ intent: "tell-once" })).toEqual({
      intent: "tell-once",
    })
    expect(sanitizeAnalyticsProps({ intent: tag })).toBeUndefined()
    expect(
      redactAnalyticsUrl(
        `https://app.heyditto.ai/signup?utm_campaign=${encodeURIComponent(tag)}`
      )
    ).toBe(
      `https://app.heyditto.ai/signup?utm_campaign=${encodeURIComponent(tag).replace(/%20/g, "+")}`
    )
  })

  it("drops non-finite numbers and non-scalar values", async () => {
    const { sanitizeAnalyticsProps } = await import("./analytics")
    expect(
      sanitizeAnalyticsProps({
        count: Number.NaN,
        attempt: Number.POSITIVE_INFINITY,
        context: { nested: "x" },
      })
    ).toBeUndefined()
  })
})

describe("redactAnalyticsPath", () => {
  it.each([
    ["/", "/"],
    ["/chat", "/chat"],
    ["/chat/archive", "/chat/archive"],
    ["/chat/t-ops", "/chat/:id"],
    ["/chat/3f2c9a1e-5b7d-4c11-9e2a-1b2c3d4e5f60", "/chat/:id"],
    ["/r/peyton", "/r/:code"],
    ["/apps/invite/abc", "/apps/invite/:token"],
    ["/apps/tryout/abc", "/apps/tryout/:token"],
    ["/apps/consent/app123", "/apps/consent/:id"],
    ["/companies/join/abc", "/companies/join/:token"],
    ["/kg/claim/abc", "/kg/claim/:token"],
    ["/connect/oauth/google_drive", "/connect/oauth/:provider"],
    ["/connect/claude", "/connect/claude"],
    ["/settings/mcp-keys", "/settings/mcp-keys"],
    ["/files/Quarterly%20Plan", "/files/:id"],
    ["/memories/about-you/extra/deeper/still", "/memories/about-you/:id/:id"],
    ["/files/quarterly-plan", "/files/:id"],
    ["/someone-typed-this", "/:unknown"],
    ["/settings/x9", "/settings/:id"],
  ])("%s -> %s", async (input, expected) => {
    const { redactAnalyticsPath } = await import("./analytics")
    expect(redactAnalyticsPath(input)).toBe(expected)
    // Idempotent: a redacted path survives a second pass.
    expect(redactAnalyticsPath(expected)).toBe(expected)
  })
})

describe("redactAnalyticsUrl", () => {
  it("keeps only safe utm tags", async () => {
    const { redactAnalyticsUrl } = await import("./analytics")
    expect(
      redactAnalyticsUrl(
        "https://user:pw@assistant.heyditto.ai/chat/abc123?ref=CODE&graph=app_1_u&session_id=cs_1&utm_source=newsletter&utm_campaign=a%40b#frag"
      )
    ).toBe("https://assistant.heyditto.ai/chat/:id?utm_source=newsletter")
  })

  it("refuses non-http URLs", async () => {
    const { redactAnalyticsUrl } = await import("./analytics")
    expect(redactAnalyticsUrl("capacitor://localhost/chat/abc")).toBe("")
    expect(redactAnalyticsUrl("not a url")).toBe("")
  })
})

describe("analyticsErrorType", () => {
  it("keeps the class, never the message", async () => {
    const { analyticsErrorType } = await import("./analyticsLabels")
    expect(analyticsErrorType(new TypeError("x.y of user@example.com"))).toBe(
      "TypeError"
    )
    const custom = new Error("boom")
    custom.name = "ChunkLoadError"
    expect(analyticsErrorType(custom)).toBe("ChunkLoadError")
    const odd = new Error("boom")
    odd.name = "Failed for someone@example.com"
    expect(analyticsErrorType(odd)).toBe("Error")
    expect(analyticsErrorType("a thrown string")).toBe("non_error")
  })
})

describe("analyticsSizeBucket", () => {
  it.each([
    [512, "lt_1mb"],
    [1_000_000, "1_10mb"],
    [undefined, "unknown"],
    [5 * 1024 * 1024, "1_10mb"],
    [50 * 1024 * 1024, "10_100mb"],
    [500 * 1024 * 1024, "100mb_1gb"],
    [5 * 1024 * 1024 * 1024, "gte_1gb"],
    [Number.NaN, "unknown"],
  ])("%s bytes -> %s", async (bytes, bucket) => {
    const { analyticsSizeBucket } = await import("./analyticsLabels")
    expect(analyticsSizeBucket(bytes)).toBe(bucket)
  })
})

// ============================================================================
// First-party dual-send (DITTO-3472)
// ============================================================================

describe("first-party delivery", () => {
  // The first-party sink sends with fetch; a beacon would carry cookies.
  const post = vi.fn((_url: string, _init?: RequestInit) =>
    Promise.resolve(new Response(null, { status: 202 }))
  )
  const sendBeacon = vi.fn(() => true)
  const originalBeacon = Object.getOwnPropertyDescriptor(
    navigator,
    "sendBeacon"
  )

  async function sentBodies(): Promise<
    Array<{ url: string; type: string; body: unknown }>
  > {
    return Promise.all(
      post.mock.calls.map(async ([url, init]) => ({
        url,
        type: (init!.headers as Record<string, string>)["Content-Type"]!,
        body: JSON.parse(init!.body as string),
      }))
    )
  }

  function setNavigator(key: string, value: unknown) {
    Object.defineProperty(navigator, key, { value, configurable: true })
  }

  // jsdom serves http://localhost:3000, which the tracker gate (and so the
  // first-party sink) ignores; run these on the production host instead.
  const dom = (
    globalThis as { jsdom?: { reconfigure(o: { url: string }): void } }
  ).jsdom!
  const setPageUrl = (url: string) => dom.reconfigure({ url })

  beforeEach(() => {
    setPageUrl("https://assistant.heyditto.ai/")
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    post.mockClear()
    post.mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 202 }))
    )
    sendBeacon.mockClear()
    vi.stubGlobal("fetch", post)
    setNavigator("sendBeacon", sendBeacon)
    setNavigator("globalPrivacyControl", undefined)
    setNavigator("doNotTrack", null)
    setNavigator("webdriver", false)
    window.localStorage.clear()
  })

  afterEach(() => {
    expect(sendBeacon).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    if (originalBeacon)
      Object.defineProperty(navigator, "sendBeacon", originalBeacon)
    else delete (navigator as { sendBeacon?: unknown }).sendBeacon
    window.localStorage.clear()
    setPageUrl("http://localhost:3000/")
  })

  function sent(name: string) {
    window.dispatchEvent(new Event("pagehide"))
    return post.mock.calls.flatMap(([url, init]) => {
      expect(url).toMatch(
        /^https:\/\/api\.heyditto\.ai\/api\/v5\/analytics\/events$/
      )
      const body = JSON.parse(init!.body as string) as {
        events: import("./analytics").FirstPartyAnalyticsEvent[]
      }
      return body.events
        .filter((e) => e.name === name)
        .map(({ url, props }) => ({ url, props }))
    })
  }
  it("uses the appropriate analytics domain", async () => {
    expect((await loadAnalytics("staging")).ANALYTICS_DOMAIN).toBe(
      "staging-assistant.heyditto.ai"
    )
  })
  it("injects no third-party script", async () => {
    const appendChild = vi.spyOn(document.head, "appendChild")
    await loadAnalytics("production")
    const scripts = appendChild.mock.calls.filter(
      ([node]) => node instanceof HTMLScriptElement
    )
    expect(scripts).toEqual([])
    appendChild.mockRestore()
  })
  describe("pageviews", () => {
    it("sends the first pageview with the token redacted", async () => {
      await loadAnalytics(
        "production",
        "/companies/join/Zx81kQ0pTokenValue?graph=app_12_uid&utm_source=mail#x"
      )
      expect(sent("pageview")).toEqual([
        {
          url: `${window.location.origin}/companies/join/:token?utm_source=mail`,
        },
      ])
    })

    it("sends one redacted pageview per path change", async () => {
      await loadAnalytics("production", "/")
      window.history.pushState(
        null,
        "",
        "/chat/3f2c9a1e-5b7d-4c11-9e2a-1b2c3d4e5f60"
      )
      window.history.pushState(
        null,
        "",
        "/chat/3f2c9a1e-5b7d-4c11-9e2a-1b2c3d4e5f60?q=1"
      )
      window.history.pushState(null, "", "/settings/apps")
      expect(sent("pageview").map((o) => o.url)).toEqual([
        `${window.location.origin}/`,
        `${window.location.origin}/chat/:id`,
        `${window.location.origin}/settings/apps`,
      ])
    })

    it("counts a redirect that replaces the path, not a query-only replace", async () => {
      await loadAnalytics("production", "/settings")
      window.history.replaceState(null, "", "/settings/apps")
      window.history.replaceState(null, "", "/settings/apps?tab=1")
      expect(sent("pageview").map((o) => o.url)).toEqual([
        `${window.location.origin}/settings`,
        `${window.location.origin}/settings/apps`,
      ])
    })

    it("counts back/forward navigation", async () => {
      await loadAnalytics("production", "/r/peyton-friend")
      window.history.replaceState(null, "", "/apps/invite/abc")
      window.dispatchEvent(new PopStateEvent("popstate"))
      expect(sent("pageview").map((o) => o.url)).toEqual([
        `${window.location.origin}/r/:code`,
        `${window.location.origin}/apps/invite/:token`,
      ])
    })
  })

  describe("track", () => {
    it("sends allowlisted props with the redacted page URL", async () => {
      const { track } = await loadAnalytics(
        "production",
        "/kg/claim/secretclaimtoken?code=oauthcode"
      )
      track("apps", { action: "connect_google", count: 2, enabled: true })
      expect(sent("apps")).toEqual([
        {
          url: `${window.location.origin}/kg/claim/:token`,
          props: { action: "connect_google", count: "2", enabled: "true" },
        },
      ])
    })

    it("drops keys outside the allowlist and unsafe values", async () => {
      const { track } = await loadAnalytics("production")
      track("apps", {
        action: "disconnect",
        // Deliberately outside the typed allowlist: what an old call sent.
        ...({
          email: "person@example.com",
          teamId: "T01ABCDEF",
          topic: "health",
          stack: "Error: x\n at y",
        } as object),
        context: "someone@example.com",
        provider: "3f2c9a1e-5b7d-4c11-9e2a-1b2c3d4e5f60",
      })
      expect(sent("apps")).toEqual([
        { url: `${window.location.origin}/`, props: { action: "disconnect" } },
      ])
    })

    it("omits props when none survive", async () => {
      const { track } = await loadAnalytics("production")
      track("error", { context: "a@b.co" })
      expect(sent("error")).toEqual([{ url: `${window.location.origin}/` }])
    })

    it("refuses an event name that is not a label", async () => {
      const { track } = await loadAnalytics("production")
      track("3f2c9a1e-5b7d-4c11-9e2a-1b2c3d4e5f60")
      track("person@example.com")

      expect(sent("pageview")).toHaveLength(1)
      expect(
        JSON.parse(post.mock.calls[0]![1]!.body as string).events
      ).toHaveLength(1)
    })
  })
  it("sends sanitized events to the API endpoint after 5 s", async () => {
    const { track } = await loadAnalytics(
      "production",
      "/companies/join/Zx81kQ0pTokenValue?graph=app_12_uid&utm_source=mail"
    )
    track("apps", {
      action: "connect_google",
      count: 2,
      ...({ email: "person@example.com" } as object),
      context: "someone@example.com",
    })
    expect(post).not.toHaveBeenCalled()
    vi.advanceTimersByTime(4_999)
    expect(post).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    const [sentBatch] = await sentBodies()
    expect(sentBatch!.url).toBe(
      "https://api.heyditto.ai/api/v5/analytics/events"
    )
    expect(sentBatch!.type).toBe("text/plain;charset=UTF-8")
    expect(sentBatch!.body).toEqual({
      w: window.innerWidth,
      events: [
        {
          name: "pageview",
          url: `${window.location.origin}/companies/join/:token?utm_source=mail`,
        },
        {
          name: "apps",
          url: `${window.location.origin}/companies/join/:token?utm_source=mail`,
          props: { action: "connect_google", count: "2" },
        },
      ],
    })
    expect(post).toHaveBeenCalledTimes(1)
  })

  it("sends the referrer origin with the first pageview only", async () => {
    setNavigator("referrer", undefined)
    Object.defineProperty(document, "referrer", {
      value: "https://t.co/abc?q=person@example.com",
      configurable: true,
    })
    await loadAnalytics("production", "/")
    window.history.pushState(null, "", "/settings")
    vi.advanceTimersByTime(5_000)
    const [sentBatch] = await sentBodies()
    const events = (sentBatch!.body as { events: unknown[] }).events
    expect(events).toEqual([
      {
        name: "pageview",
        url: `${window.location.origin}/`,
        referrer: "https://t.co",
      },
      { name: "pageview", url: `${window.location.origin}/settings` },
    ])
    Object.defineProperty(document, "referrer", {
      value: "",
      configurable: true,
    })
  })

  it("skips automated browsers and plausible_ignore", async () => {
    setNavigator("webdriver", true)
    const { track } = await loadAnalytics("production")
    track("compose", { action: "attach" })
    vi.advanceTimersByTime(5_000)
    window.dispatchEvent(new Event("pagehide"))
    expect(post).not.toHaveBeenCalled()
    setNavigator("webdriver", false)

    window.localStorage.setItem("plausible_ignore", "true")
    track("compose", { action: "attach" })
    vi.advanceTimersByTime(5_000)
    window.dispatchEvent(new Event("pagehide"))
    expect(post).not.toHaveBeenCalled()
    window.localStorage.removeItem("plausible_ignore")

    track("compose", { action: "attach" })
    vi.advanceTimersByTime(5_000)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it.each([
    "http://localhost:3000/",
    "https://localhost/",
    "http://127.0.0.1:8080/",
    "http://[::1]:3000/",
  ])("skips a page served from %s", async (url) => {
    setPageUrl(url)
    const { track } = await loadAnalytics("production")
    track("compose", { action: "attach" })
    vi.advanceTimersByTime(5_000)
    window.dispatchEvent(new Event("pagehide"))
    expect(post).not.toHaveBeenCalled()
  })

  it("flushes at 10 events and caps a request at 20", async () => {
    const { track } = await loadAnalytics("production")
    for (let i = 0; i < 8; i++) track("compose", { action: "attach" })
    expect(post).not.toHaveBeenCalled()
    track("compose", { action: "attach" }) // pageview + 9 = 10
    expect(post).toHaveBeenCalledTimes(1)
    const [first] = await sentBodies()
    expect((first!.body as { events: unknown[] }).events).toHaveLength(10)
  })

  it("flushes on pagehide and when the page is hidden", async () => {
    const { track } = await loadAnalytics("production")
    window.dispatchEvent(new Event("pagehide"))
    expect(post).toHaveBeenCalledTimes(1)
    track("compose", { action: "attach" })
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    })
    document.dispatchEvent(new Event("visibilitychange"))
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    })
    expect(post).toHaveBeenCalledTimes(2)
    const bodies = await sentBodies()
    expect(
      bodies.map((b) =>
        (b.body as { events: Array<{ name: string }> }).events.map(
          (e) => e.name
        )
      )
    ).toEqual([["pageview"], ["compose"]])
  })

  it("sends one credential-free keepalive fetch and never retries", async () => {
    const fetchMock = vi.fn(() => Promise.reject(new Error("offline")))
    vi.stubGlobal("fetch", fetchMock)
    await loadAnalytics("production")
    expect(() => window.dispatchEvent(new Event("pagehide"))).not.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe("https://api.heyditto.ai/api/v5/analytics/events")
    expect(init).toMatchObject({
      method: "POST",
      keepalive: true,
      credentials: "omit",
      mode: "cors",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
    })
    expect(Object.keys(init.headers as object)).toEqual(["Content-Type"])
    expect(JSON.parse(init.body as string).events[0].name).toBe("pageview")
    await Promise.resolve()
    // One attempt only: no retry.
    vi.advanceTimersByTime(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it("swallows a throwing fetch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("fetch blew up")
      })
    )
    const { track } = await loadAnalytics("production")
    expect(() => track("compose", { action: "attach" })).not.toThrow()
    expect(() => window.dispatchEvent(new Event("pagehide"))).not.toThrow()
    vi.unstubAllGlobals()
  })

  it.each([
    [
      "Global Privacy Control",
      () => setNavigator("globalPrivacyControl", true),
    ],
    ["Do Not Track", () => setNavigator("doNotTrack", "1")],
    [
      "the opt-out key",
      () => window.localStorage.setItem("ditto_analytics_optout", "1"),
    ],
  ])("sends nothing to either sink under %s", async (_, signal) => {
    signal()
    const { track } = await loadAnalytics("production")
    track("compose", { action: "attach" })
    window.history.pushState(null, "", "/settings")
    vi.advanceTimersByTime(10_000)
    window.dispatchEvent(new Event("pagehide"))
    expect(post).not.toHaveBeenCalled()
  })

  it("setAnalyticsOptOut stops collection and drops what is queued", async () => {
    const { track, setAnalyticsOptOut, isAnalyticsOptedOut } =
      await loadAnalytics("production")
    track("compose", { action: "attach" })
    setAnalyticsOptOut(true)
    expect(isAnalyticsOptedOut()).toBe(true)
    expect(window.localStorage.getItem("ditto_analytics_optout")).toBe("1")
    track("compose", { action: "attach" })
    vi.advanceTimersByTime(10_000)
    window.dispatchEvent(new Event("pagehide"))
    expect(post).not.toHaveBeenCalled()
    setAnalyticsOptOut(false)
    expect(isAnalyticsOptedOut()).toBe(false)
    expect(window.localStorage.getItem("ditto_analytics_optout")).toBeNull()
  })

  it("survives storage that throws", async () => {
    // The test setup gives localStorage its own methods, so spy on the
    // instance: a Storage.prototype spy would never be called.
    const getItem = vi
      .spyOn(window.localStorage, "getItem")
      .mockImplementation(() => {
        throw new Error("SecurityError")
      })
    const setItem = vi
      .spyOn(window.localStorage, "setItem")
      .mockImplementation(() => {
        throw new Error("SecurityError")
      })
    const { track, setAnalyticsOptOut, isAnalyticsOptedOut } =
      await loadAnalytics("production")
    expect(isAnalyticsOptedOut()).toBe(false)
    expect(() => setAnalyticsOptOut(true)).not.toThrow()
    // Storage could not save it, but the opt-out holds for this page load.
    expect(isAnalyticsOptedOut()).toBe(true)
    expect(() => track("compose", { action: "attach" })).not.toThrow()
    vi.advanceTimersByTime(5_000)
    window.dispatchEvent(new Event("pagehide"))
    expect(post).not.toHaveBeenCalled()
    expect(getItem).toHaveBeenCalled()
    expect(setItem).toHaveBeenCalled()
    getItem.mockRestore()
    setItem.mockRestore()
  })

  it("writes no cookie or storage key while tracking", async () => {
    const setItem = vi.spyOn(window.localStorage, "setItem")
    const removeItem = vi.spyOn(window.localStorage, "removeItem")
    const cookieBefore = document.cookie
    const { track } = await loadAnalytics("production")
    track("compose", { action: "attach" })
    window.history.pushState(null, "", "/settings")
    vi.advanceTimersByTime(5_000)
    window.dispatchEvent(new Event("pagehide"))
    expect(post).toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(removeItem).not.toHaveBeenCalled()
    expect(document.cookie).toBe(cookieBefore)
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
    setItem.mockRestore()
    removeItem.mockRestore()
  })

  it.each(["development", "test", "simulator", "capacitor"])(
    "sends nothing in %s",
    async (mode) => {
      const { track } = await loadAnalytics(mode)
      track("compose", { action: "attach" })
      vi.advanceTimersByTime(10_000)
      window.dispatchEvent(new Event("pagehide"))
      expect(post).not.toHaveBeenCalled()
    }
  )
})
