/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  isNative: false,
  isDesktop: false,
  apiBase: "https://api.heyditto.ai",
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => mocks.isNative },
}))
vi.mock("@/lib/platform", () => ({
  isDesktopApp: () => mocks.isDesktop,
}))
vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => mocks.apiBase,
}))

const {
  buildAuthPortalLoginURL,
  consumeAuthPortalReturnPending,
  fetchAuthPortalRedirectEnabled,
  markAuthPortalReturnPending,
  resetAuthPortalRedirectCache,
  resolveAuthPortalOrigin,
  safeAppReturnPath,
  shouldRedirectToAuthPortal,
} = await import("./authPortalRedirect")

describe("authPortalRedirect", () => {
  beforeEach(() => {
    mocks.isNative = false
    mocks.isDesktop = false
    mocks.apiBase = "https://api.heyditto.ai"
    resetAuthPortalRedirectCache()
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("maps only paired first-party app origins to their auth portal origin", () => {
    expect(resolveAuthPortalOrigin("https://app.heyditto.ai")).toBe(
      "https://auth.heyditto.ai"
    )
    expect(resolveAuthPortalOrigin("https://v2.heyditto.ai")).toBe(
      "https://auth.heyditto.ai"
    )
    expect(resolveAuthPortalOrigin("https://staging-app.heyditto.ai")).toBe(
      "https://staging-auth.heyditto.ai"
    )
    expect(resolveAuthPortalOrigin("https://pr-42-app.heyditto.ai")).toBe(
      "https://pr-42-auth.heyditto.ai"
    )
    expect(resolveAuthPortalOrigin("http://localhost:5173")).toBeNull()
    expect(
      resolveAuthPortalOrigin("https://ditto-app-dev--pr42-abc.web.app")
    ).toBeNull()
    expect(
      resolveAuthPortalOrigin("https://evil.heyditto.ai.example")
    ).toBeNull()
  })

  it("sanitizes appReturn paths against open redirects and login loops", () => {
    expect(safeAppReturnPath("/companies/join/abc?x=1#top")).toBe(
      "/companies/join/abc?x=1#top"
    )
    expect(safeAppReturnPath("/login")).toBe("/")
    expect(safeAppReturnPath("/signup?foo=1")).toBe("/")
    expect(safeAppReturnPath("//evil.example/steal")).toBe("/")
    expect(safeAppReturnPath("/\\evil.example")).toBe("/")
    expect(safeAppReturnPath("https://evil.example")).toBe("/")
    expect(safeAppReturnPath("/ok\r\nSet-Cookie: bad=1")).toBe("/")
  })

  it("builds portal login and signup URLs preserving appReturn, add, and method", () => {
    expect(
      buildAuthPortalLoginURL({
        authOrigin: "https://auth.heyditto.ai",
        pathname: "/signup",
        appReturn: "/device?intent=claude",
        add: true,
        method: "email",
      })
    ).toBe(
      "https://auth.heyditto.ai/signup?appReturn=%2Fdevice%3Fintent%3Dclaude&add=1&method=email"
    )
  })

  it("never redirects on native mobile, desktop, incoming email links, or escape hatch", () => {
    const base = {
      locationOrigin: "https://app.heyditto.ai",
      search: "",
      hasIncomingEmailLink: false,
      hasPendingGoogleRedirect: false,
      isAuthenticated: false,
    }
    expect(shouldRedirectToAuthPortal(base)).toBe(true)

    mocks.isNative = true
    expect(shouldRedirectToAuthPortal(base)).toBe(false)
    mocks.isNative = false

    mocks.isDesktop = true
    expect(shouldRedirectToAuthPortal(base)).toBe(false)
    mocks.isDesktop = false

    expect(
      shouldRedirectToAuthPortal({ ...base, hasIncomingEmailLink: true })
    ).toBe(false)
    expect(
      shouldRedirectToAuthPortal({ ...base, hasPendingGoogleRedirect: true })
    ).toBe(false)
    expect(shouldRedirectToAuthPortal({ ...base, isAuthenticated: true })).toBe(
      false
    )
    expect(shouldRedirectToAuthPortal({ ...base, search: "?noPortal=1" })).toBe(
      false
    )
    expect(
      shouldRedirectToAuthPortal({
        ...base,
        search: "?oobCode=xyz&mode=signIn",
      })
    ).toBe(false)
    expect(
      shouldRedirectToAuthPortal({
        ...base,
        search: "?authReason=email-verification-required",
      })
    ).toBe(false)
  })

  it("fails closed on portal-config errors and caches the flag answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(new Response("nope", { status: 404 }))
    )
    expect(await fetchAuthPortalRedirectEnabled()).toBe(false)

    resetAuthPortalRedirectCache()
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ webAuthPortalRedirect: true }), {
          headers: { "Content-Type": "application/json" },
        })
      )
    )
    expect(await fetchAuthPortalRedirectEnabled()).toBe(true)
  })

  it("marks and consumes portal return pending once within TTL", () => {
    expect(consumeAuthPortalReturnPending(1_000)).toBe(false)
    markAuthPortalReturnPending(1_000)
    expect(consumeAuthPortalReturnPending(2_000)).toBe(true)
    expect(consumeAuthPortalReturnPending(2_000)).toBe(false)
    markAuthPortalReturnPending(1_000)
    expect(consumeAuthPortalReturnPending(1_000 + 20 * 60_000)).toBe(false)
  })
})
