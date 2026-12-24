import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  actingContext,
  appReturnURL,
  authAPI,
  authRequestContext,
  authResponse,
  authServerConfig,
  isCLIDeviceIntent,
  loadAuthPage,
  normalizeDeviceUserCode,
  safeAppReturn,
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

  it("allows the CLI device page as a sign-in continuation", () => {
    expect(safeReturnTo("/device?code=ABCD-1234&intent=login")).toBe(
      "/device?code=ABCD-1234&intent=login"
    )
    expect(safeReturnTo("/device/extra?code=ABCD-1234")).toBe("/")
  })

  it("normalizes device codes and approves only the CLI intents here", () => {
    expect(normalizeDeviceUserCode("abcd1234")).toBe("ABCD-1234")
    expect(normalizeDeviceUserCode(" abcd-1234 ")).toBe("ABCD-1234")
    expect(normalizeDeviceUserCode("ABC-123")).toBeNull()
    expect(normalizeDeviceUserCode(null)).toBeNull()
    for (const intent of ["login", "keys", "", undefined])
      expect(isCLIDeviceIntent(intent)).toBe(true)
    for (const intent of ["claude", "codex", "mcp_link", "mcp_inbox_recovery"])
      expect(isCLIDeviceIntent(intent)).toBe(false)
  })

  it("allows reading a device code's context through the API allowlist", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({}), { status: 200 })
    )
    vi.stubGlobal("fetch", fetchMock)
    const context = authRequestContext(request(undefined, "__session=s"))
    await authAPI(context, "/api/v2/mcp/device-code/ABCD-1234")
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await expect(
      authAPI(context, "/api/v2/mcp/device-code/ABCD-1234/extra")
    ).rejects.toThrow()
  })

  it("validates relative appReturn paths and blocks open redirects and login loops", () => {
    expect(safeAppReturn("/companies/join/tok?x=1#s")).toBe(
      "/companies/join/tok?x=1#s"
    )
    expect(safeAppReturn("/login")).toBe("/")
    expect(safeAppReturn("/signup?foo=1")).toBe("/")
    expect(safeAppReturn("https://evil.example/")).toBeNull()
    expect(safeAppReturn("//evil.example/")).toBeNull()
    expect(safeAppReturn("/\\evil.example")).toBeNull()
    expect(safeAppReturn("/bad\r\nHeader: 1")).toBeNull()
    expect(safeAppReturn("")).toBeNull()

    vi.stubEnv("AUTH_API_BASE_URL", "https://api.heyditto.ai")
    vi.stubEnv("AUTH_PUBLIC_ORIGIN", "https://auth.heyditto.ai")
    vi.stubEnv("AUTH_INGRESS_POLICY_READY", "true")
    const cfg = authServerConfig(request("https://auth.heyditto.ai/login"))
    expect(appReturnURL(cfg, "/device?intent=claude")).toBe(
      "https://app.heyditto.ai/device?intent=claude"
    )
  })

  it("derives contextual loginCopy from appReturn including company invite lookups", async () => {
    vi.stubEnv("AUTH_API_BASE_URL", "https://api.heyditto.ai")
    vi.stubEnv("AUTH_PUBLIC_ORIGIN", "https://auth.heyditto.ai")
    vi.stubEnv("AUTH_INGRESS_POLICY_READY", "true")
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const href = String(input)
      if (href.endsWith("/api/v5/auth/session")) {
        return new Response("unauthorized", { status: 401 })
      }
      if (href.endsWith("/api/v5/company-invite-links/team-tok")) {
        return new Response(
          JSON.stringify({
            companyName: "Omni Aura",
            companySlug: "omniaura",
            valid: true,
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      }
      return new Response("not found", { status: 404 })
    })
    vi.stubGlobal("fetch", fetchMock)

    const inviteCtx = authRequestContext(
      new Request(
        "https://auth.heyditto.ai/login?appReturn=%2Fcompanies%2Fjoin%2Fteam-tok"
      )
    )
    const invitePage = await loadAuthPage(inviteCtx)
    expect(invitePage.appReturn).toBe("/companies/join/team-tok")
    expect(invitePage.loginContext).toEqual({
      kind: "company_invite",
      companyName: "Omni Aura",
    })

    const cliCtx = authRequestContext(
      new Request(
        "https://auth.heyditto.ai/login?appReturn=%2Fdevice%3Fintent%3Dclaude"
      )
    )
    const cliPage = await loadAuthPage(cliCtx)
    expect(cliPage.loginContext).toEqual({
      kind: "cli_connect",
      label: "Claude Code",
    })

    const templateCtx = authRequestContext(
      new Request(
        "https://auth.heyditto.ai/signup?appReturn=%2Fonboarding%3Ftemplate%3Dgoogle-docs-notion"
      )
    )
    const templatePage = await loadAuthPage(templateCtx)
    expect(templatePage.loginContext).toEqual({
      kind: "template_docs_notion",
    })

    const switchCtx = authRequestContext(
      new Request("https://auth.heyditto.ai/auth/switch", { method: "POST" })
    )
    const switchResp = authResponse(
      switchCtx,
      new Response(null, { status: 303 })
    )
    expect(switchResp.headers.get("Content-Security-Policy")).toContain(
      "form-action 'self' https://app.heyditto.ai"
    )
  })
})
