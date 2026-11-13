import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// ============================================================================
// Tests for analytics.ts
//
// analytics.ts resolves its domain and starts the tracker at module load, so
// each test resets modules and imports it again under the MODE it needs. The
// npm tracker is mocked: these tests assert what the app HANDS it (URL and
// props) and the transformRequest it installs, which is what reaches
// plausible.io.
// ============================================================================

const tracker = vi.hoisted(() => ({
  init: vi.fn(),
  track: vi.fn(),
  /** When set, the tracker module does not finish loading until it resolves. */
  gate: null as Promise<void> | null,
}))

vi.mock("@plausible-analytics/tracker", async () => {
  if (tracker.gate) await tracker.gate
  return { init: tracker.init, track: tracker.track }
})

const ORIGINAL_PUSH_STATE = window.history.pushState
const ORIGINAL_REPLACE_STATE = window.history.replaceState

async function loadAnalytics(mode: string, path = "/") {
  vi.stubEnv("MODE", mode)
  window.history.replaceState(null, "", path)
  const analytics = await import("./analytics")
  await vi.dynamicImportSettled()
  return analytics
}

function sent(eventName: string) {
  return tracker.track.mock.calls
    .filter(([name]) => name === eventName)
    .map(([, options]) => options)
}

beforeEach(() => {
  vi.resetModules()
  tracker.init.mockReset()
  tracker.track.mockReset()
  tracker.gate = null
  window.history.pushState = ORIGINAL_PUSH_STATE
  window.history.replaceState = ORIGINAL_REPLACE_STATE
})

afterEach(() => {
  vi.unstubAllEnvs()
  window.history.pushState = ORIGINAL_PUSH_STATE
  window.history.replaceState = ORIGINAL_REPLACE_STATE
  window.history.replaceState(null, "", "/")
})

describe("tracker setup", () => {
  it("initializes the production domain in production", async () => {
    await loadAnalytics("production")
    expect(tracker.init).toHaveBeenCalledTimes(1)
    expect(tracker.init.mock.calls[0]![0].domain).toBe("assistant.heyditto.ai")
  })

  it("initializes the staging domain in staging", async () => {
    await loadAnalytics("staging")
    expect(tracker.init.mock.calls[0]![0].domain).toBe(
      "staging-assistant.heyditto.ai"
    )
  })

  // Native apps build with `vite build --mode capacitor` (cap:build*), so
  // they never load the tracker or send an event.
  it.each(["development", "test", "simulator", "capacitor"])(
    "does not load the tracker in %s",
    async (mode) => {
      const { track } = await loadAnalytics(mode)
      track("should_not_fire", { action: "x" })
      expect(tracker.init).not.toHaveBeenCalled()
      expect(tracker.track).not.toHaveBeenCalled()
    }
  )

  it("uses manual pageviews and sanitizes every request", async () => {
    const { sanitizeAnalyticsPayload } = await loadAnalytics("production")
    const config = tracker.init.mock.calls[0]![0]
    expect(config.autoCapturePageviews).toBe(false)
    expect(config.bindToWindow).toBe(false)
    expect(config.transformRequest).toBe(sanitizeAnalyticsPayload)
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
    expect(tracker.track).not.toHaveBeenCalledWith(
      "3f2c9a1e-5b7d-4c11-9e2a-1b2c3d4e5f60",
      expect.anything()
    )
    track("person@example.com")
    expect(tracker.track).not.toHaveBeenCalledWith(
      "person@example.com",
      expect.anything()
    )
  })

  it("queues events fired before the tracker loads", async () => {
    let release!: () => void
    tracker.gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.stubEnv("MODE", "production")
    const { track } = await import("./analytics")
    track("compose", { action: "attach" })
    expect(tracker.init).not.toHaveBeenCalled()
    expect(tracker.track).not.toHaveBeenCalled()
    release()
    await vi.dynamicImportSettled()
    expect(tracker.track.mock.calls.map(([name]) => name)).toEqual([
      "pageview",
      "compose",
    ])
    expect(sent("compose")).toEqual([
      { url: `${window.location.origin}/`, props: { action: "attach" } },
    ])
  })

  /**
   * track() is called from inside error-boundary fallbacks, including the
   * app-root one. A throw from the third-party tracker there would escape the
   * outermost boundary: a white screen caused by the very telemetry meant to
   * make white screens visible. A dropped event is always the better trade.
   */
  it("never throws when the tracker does", async () => {
    const { track } = await loadAnalytics("production")
    tracker.track.mockImplementation(() => {
      throw new Error("plausible blew up")
    })
    expect(() => track("error", { component: "AppRoot" })).not.toThrow()
  })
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
    const { sanitizeAnalyticsProps, sanitizeAnalyticsPayload } =
      await import("./analytics")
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
    // The transformRequest pass sees those values as strings and keeps them.
    expect(
      sanitizeAnalyticsPayload({
        n: "x",
        u: "https://assistant.heyditto.ai/",
        d: "assistant.heyditto.ai",
        p: first,
      })?.p
    ).toEqual(first)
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
    // The onboarding intent is a slug of up to 80 characters.
    const intent =
      "spring-launch-one-memory-switch-ai-tell-once-variant-b-longer-copy-q4"
    expect(intent.length).toBeGreaterThan(64)
    expect(sanitizeAnalyticsProps({ intent })).toEqual({ intent })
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

describe("sanitizeAnalyticsPayload", () => {
  it("redacts the URL, cuts the referrer to its origin and filters props", async () => {
    const { sanitizeAnalyticsPayload } = await import("./analytics")
    expect(
      sanitizeAnalyticsPayload({
        n: "engagement",
        u: "https://assistant.heyditto.ai/companies/join/tok123?x=1",
        d: "assistant.heyditto.ai",
        r: "https://mail.example.com/inbox/thread/123?q=me@example.com",
        p: { action: "view", email: "me@example.com" },
        v: 36,
      })
    ).toEqual({
      n: "engagement",
      u: "https://assistant.heyditto.ai/companies/join/:token",
      d: "assistant.heyditto.ai",
      r: "https://mail.example.com",
      p: { action: "view" },
      v: 36,
    })
  })

  it("drops an event whose URL cannot be made safe", async () => {
    const { sanitizeAnalyticsPayload } = await import("./analytics")
    expect(
      sanitizeAnalyticsPayload({
        n: "pageview",
        u: "capacitor://localhost/",
        d: "assistant.heyditto.ai",
      })
    ).toBeNull()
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
