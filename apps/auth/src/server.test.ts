import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  actingContext,
  authAPI,
  authRequestContext,
  authServerConfig,
  safeReturnTo,
  validAuthPost,
} from "./server"

describe("auth server credential boundaries", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_PUBLIC_ORIGIN", "http://127.0.0.1:5180")
    vi.stubEnv("AUTH_API_BASE_URL", "http://127.0.0.1:3400")
    vi.stubEnv("AUTH_INGRESS_POLICY_READY", "")
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  function request(origin = "http://127.0.0.1:5180", cookie = "") {
    return new Request(origin + "/oauth/consent", {
      headers: { Cookie: cookie, Origin: origin },
    })
  }

  it.each(["https://pr-22-api.heyditto.ai", "https://staging-api.heyditto.ai"])(
    "rejects loopback auth paired with %s instead of pretending its cookie origin is trusted",
    (api) => {
      vi.stubEnv("AUTH_API_BASE_URL", api)
      expect(() => authServerConfig(request())).toThrow()
    }
  )

  it("requires the exact preview sibling and rejects API port overrides", () => {
    vi.stubEnv("AUTH_PUBLIC_ORIGIN", "https://pr-22-auth.heyditto.ai")
    vi.stubEnv("AUTH_API_BASE_URL", "https://pr-22-api.heyditto.ai")
    expect(
      authServerConfig(request("https://pr-22-auth.heyditto.ai")).cookieName
    ).toBe("__Host-session_pr_22")
    vi.stubEnv("AUTH_API_BASE_URL", "https://pr-23-api.heyditto.ai")
    expect(() =>
      authServerConfig(request("https://pr-22-auth.heyditto.ai"))
    ).toThrow()
    vi.stubEnv("AUTH_API_BASE_URL", "https://pr-22-api.heyditto.ai:8443")
    expect(() =>
      authServerConfig(request("https://pr-22-auth.heyditto.ai"))
    ).toThrow()
  })

  it("does not activate production until its ingress prerequisite is explicitly configured", () => {
    vi.stubEnv("AUTH_PUBLIC_ORIGIN", "https://auth.heyditto.ai")
    vi.stubEnv("AUTH_API_BASE_URL", "https://api.heyditto.ai")
    expect(() =>
      authServerConfig(request("https://auth.heyditto.ai"))
    ).toThrow()
    vi.stubEnv("AUTH_INGRESS_POLICY_READY", "true")
    expect(
      authServerConfig(request("https://auth.heyditto.ai")).cookieName
    ).toBe("__session")
  })

  it("forwards only the configured lane's active/roster cookie namespace", () => {
    vi.stubEnv("AUTH_PUBLIC_ORIGIN", "https://pr-22-auth.heyditto.ai")
    vi.stubEnv("AUTH_API_BASE_URL", "https://pr-22-api.heyditto.ai")
    const context = authRequestContext(
      request(
        "https://pr-22-auth.heyditto.ai",
        "__session=production-sentinel; __Host-session_pr_23=other-lane-sentinel; __Host-session_pr_22=active; __Host-session_pr_22_a_0123456789abcdef=roster"
      )
    )
    expect([...context.jar.keys()]).toEqual([
      "__Host-session_pr_22",
      "__Host-session_pr_22_a_0123456789abcdef",
    ])
  })

  it("requires both an exact Origin and matching CSRF token", () => {
    const token = "1".repeat(64)
    const context = authRequestContext(
      request(undefined, "ditto_auth_csrf=" + token)
    )
    const form = new FormData()
    form.set("csrfToken", token)
    expect(validAuthPost(context, form)).toBe(true)
    form.set("csrfToken", "2".repeat(64))
    expect(validAuthPost(context, form)).toBe(false)
    form.set("csrfToken", token)
    context.request = new Request("http://127.0.0.1:5180/oauth/consent", {
      headers: { Origin: "https://outside.example" },
    })
    expect(validAuthPost(context, form)).toBe(false)
  })

  it.each([
    "https://outside.example/oauth/consent",
    "//outside.example/oauth/consent",
    "/\\outside.example/oauth/consent",
    "/login?redirect=https://outside.example",
  ])("refuses a non-consent continuation %s", (value) =>
    expect(safeReturnTo(value)).toBe("/")
  )

  it("keeps an internal acting-account switch out of the browser jar", async () => {
    const context = authRequestContext(
      request(
        undefined,
        "__session=person-b; __session_a_0123456789abcdef=person-a"
      )
    )
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(null, {
            status: 204,
            headers: {
              "Set-Cookie":
                "__session=person-a; Path=/; HttpOnly; SameSite=Lax",
            },
          })
      )
    )
    const acting = await actingContext(context, "person-a")
    expect(acting?.jar.get("__session")).toBe("person-a")
    expect(context.jar.get("__session")).toBe("person-b")
    expect(acting?.setCookies).toEqual([])
    expect(
      context.setCookies.filter((value) => value.startsWith("__session="))
    ).toEqual([])
  })

  it("rejects an arbitrary API target before forwarding any credentials", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const context = authRequestContext(
      request(undefined, "__session=private-session")
    )
    await expect(
      authAPI(context, "https://outside.example/api/v5/auth/session")
    ).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
