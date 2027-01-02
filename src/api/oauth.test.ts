import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import type { User } from "firebase/auth"
import {
  approveAccountLink,
  classifyRedirectOrigin,
  consentAPIURL,
  ConsentContextSchema,
  ConsentProfileSchema,
  createOAuthAuthorize,
  denyOAuthAuthorize,
  getConsentContext,
  getConsentProfile,
  isNavigableOAuthRedirect,
  OAuthAuthorizeResponseSchema,
  OAuthGrantSchema,
} from "./oauth"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// Test Fixtures
// ============================================================================

function makeOAuthAuthorizeResponse(
  overrides: Partial<z.infer<typeof OAuthAuthorizeResponseSchema>> = {}
): z.infer<typeof OAuthAuthorizeResponseSchema> {
  return {
    redirect_url: "https://example.com/callback?code=abc123&state=xyz",
    ...overrides,
  }
}

function makeOAuthAuthorizeRequest() {
  return {
    authorization_duration_seconds: 7 * 24 * 60 * 60,
    client_id: "client-abc-123",
    redirect_uri: "https://myapp.com/callback",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    response_type: "code",
    scope: "openid profile",
    state: "random-state-value",
  }
}

// ============================================================================
// Schema Tests: OAuthAuthorizeResponseSchema
// ============================================================================

describe("ConsentContextSchema", () => {
  it("preserves consent policy when a future connector is present", () => {
    const denied = ConsentContextSchema.parse({
      allowed: false,
      connectorChoices: [
        { provider: "future", choice: "one", label: "Future" },
      ],
    })
    expect(denied.allowed).toBe(false)
  })
  it("keeps whether the client can link accounts, absent on older backends", () => {
    expect(
      ConsentContextSchema.parse({ isApp: false, canLinkAccounts: false })
        .canLinkAccounts
    ).toBe(false)
    expect(
      ConsentContextSchema.parse({ isApp: false, canLinkAccounts: true })
        .canLinkAccounts
    ).toBe(true)
    expect(
      ConsentContextSchema.parse({ isApp: false }).canLinkAccounts
    ).toBeUndefined()
  })
})

describe("OAuthAuthorizeResponseSchema", () => {
  it("parses a valid response with redirect_url", () => {
    const response = makeOAuthAuthorizeResponse()
    expect(OAuthAuthorizeResponseSchema.parse(response)).toEqual(response)
  })

  it("parses a response with a different redirect_url", () => {
    const response = makeOAuthAuthorizeResponse({
      redirect_url: "https://other.com/auth?token=xyz",
    })
    expect(OAuthAuthorizeResponseSchema.parse(response)).toEqual(response)
  })

  it("accepts an empty string for redirect_url", () => {
    const response = makeOAuthAuthorizeResponse({ redirect_url: "" })
    expect(OAuthAuthorizeResponseSchema.parse(response).redirect_url).toBe("")
  })

  it("accepts a very long redirect_url", () => {
    const longUrl = "https://example.com/callback?" + "a".repeat(2000)
    const response = makeOAuthAuthorizeResponse({ redirect_url: longUrl })
    expect(OAuthAuthorizeResponseSchema.parse(response).redirect_url).toBe(
      longUrl
    )
  })

  it("rejects missing redirect_url", () => {
    const result = OAuthAuthorizeResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for redirect_url (number instead of string)", () => {
    const result = OAuthAuthorizeResponseSchema.safeParse({
      redirect_url: 123,
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for redirect_url (boolean instead of string)", () => {
    const result = OAuthAuthorizeResponseSchema.safeParse({
      redirect_url: true,
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for redirect_url (null instead of string)", () => {
    const result = OAuthAuthorizeResponseSchema.safeParse({
      redirect_url: null,
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for redirect_url (array instead of string)", () => {
    const result = OAuthAuthorizeResponseSchema.safeParse({
      redirect_url: ["https://example.com"],
    })
    expect(result.success).toBe(false)
  })

  it("rejects an empty object", () => {
    const result = OAuthAuthorizeResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = OAuthAuthorizeResponseSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined input", () => {
    const result = OAuthAuthorizeResponseSchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("rejects a string input", () => {
    const result = OAuthAuthorizeResponseSchema.safeParse(
      "https://example.com/callback"
    )
    expect(result.success).toBe(false)
  })

  it("rejects a number input", () => {
    const result = OAuthAuthorizeResponseSchema.safeParse(42)
    expect(result.success).toBe(false)
  })

  it("strips unknown properties", () => {
    const response = {
      ...makeOAuthAuthorizeResponse(),
      extraField: "unexpected",
      anotherField: 123,
    }
    const result = OAuthAuthorizeResponseSchema.parse(response)
    expect("extraField" in result).toBe(false)
    expect("anotherField" in result).toBe(false)
  })

  it("preserves redirect_url with query parameters", () => {
    const url = "https://example.com/callback?code=abc&state=xyz&extra=123"
    const response = makeOAuthAuthorizeResponse({ redirect_url: url })
    expect(OAuthAuthorizeResponseSchema.parse(response).redirect_url).toBe(url)
  })

  it("preserves redirect_url with fragment", () => {
    const url = "https://example.com/callback#access_token=xyz"
    const response = makeOAuthAuthorizeResponse({ redirect_url: url })
    expect(OAuthAuthorizeResponseSchema.parse(response).redirect_url).toBe(url)
  })

  it("preserves redirect_url with special characters", () => {
    const url =
      "https://example.com/callback?state=abc%20def&redirect=https%3A%2F%2Fother.com"
    const response = makeOAuthAuthorizeResponse({ redirect_url: url })
    expect(OAuthAuthorizeResponseSchema.parse(response).redirect_url).toBe(url)
  })
})

// ============================================================================
// API Function Tests
// ============================================================================

describe("API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // --------------------------------------------------------------------------
  // createOAuthAuthorize
  // --------------------------------------------------------------------------

  it("encodes both connector request parameters for consent context", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: { isApp: true } })
    await getConsentContext("sample app", undefined, {
      required_connectors: "google_analytics",
      optional_connectors: "google_search_console",
    })
    expect(mockFetchDittoAPI.mock.calls.at(-1)?.[0]).toContain(
      "client_id=sample%20app&required_connectors=google_analytics&optional_connectors=google_search_console"
    )
  })
  describe("createOAuthAuthorize", () => {
    it("pins authorization to the account displayed when consent is submitted", async () => {
      const shownUser = { uid: "shown-account" } as User
      await createOAuthAuthorize(
        makeOAuthAuthorizeRequest(),
        undefined,
        shownUser
      )
      expect(mockFetchDittoAPI.mock.calls[0][2].user).toBe(shownUser)
    })
    it("returns the result from fetchDittoAPI", async () => {
      const response = makeOAuthAuthorizeResponse()
      mockFetchDittoAPI.mockResolvedValue({ ok: response })

      const result = await createOAuthAuthorize(makeOAuthAuthorizeRequest())
      expect(result).toEqual({ ok: response })
    })

    it("calls fetchDittoAPI with default URL (no override)", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })

      await createOAuthAuthorize(makeOAuthAuthorizeRequest())

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/oauth/authorize")
    })

    it("calls fetchDittoAPI with overridden base URL", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })

      await createOAuthAuthorize(
        makeOAuthAuthorizeRequest(),
        "https://staging-api.heyditto.ai"
      )

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("https://staging-api.heyditto.ai/api/v2/oauth/authorize")
    })

    it("accepts a preview lane override", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })

      await createOAuthAuthorize(
        makeOAuthAuthorizeRequest(),
        "https://be-3076-api.heyditto.ai"
      )

      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("https://be-3076-api.heyditto.ai/api/v2/oauth/authorize")
    })

    it("ignores an override that is not a Ditto API host", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })

      await createOAuthAuthorize(
        makeOAuthAuthorizeRequest(),
        "https://attacker.example"
      )

      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/oauth/authorize")
    })

    it("uses default URL when apiBaseOverride is undefined", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })

      await createOAuthAuthorize(makeOAuthAuthorizeRequest(), undefined)

      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/oauth/authorize")
    })

    it("uses default URL when apiBaseOverride is empty string", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })

      await createOAuthAuthorize(makeOAuthAuthorizeRequest(), "")

      // Empty string is falsy, so it falls through to the default URL
      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/oauth/authorize")
    })

    it("passes OAuthAuthorizeResponseSchema as the validation schema", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })

      await createOAuthAuthorize(makeOAuthAuthorizeRequest())

      const [, schema] = mockFetchDittoAPI.mock.calls[0]
      expect(schema).toBe(OAuthAuthorizeResponseSchema)
    })

    it("uses POST method", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })

      await createOAuthAuthorize(makeOAuthAuthorizeRequest())

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.method).toBe("POST")
    })

    it("sends the full request body", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })
      const req = makeOAuthAuthorizeRequest()

      await createOAuthAuthorize(req)

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual(req)
    })

    it("sends request body with all required fields", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })
      const req = makeOAuthAuthorizeRequest()

      await createOAuthAuthorize(req)

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toHaveProperty("client_id", "client-abc-123")
      expect(options.body).toHaveProperty(
        "authorization_duration_seconds",
        604800
      )
      expect(options.body).toHaveProperty(
        "redirect_uri",
        "https://myapp.com/callback"
      )
      expect(options.body).toHaveProperty("code_challenge")
      expect(options.body).toHaveProperty("code_challenge_method", "S256")
      expect(options.body).toHaveProperty("response_type", "code")
      expect(options.body).toHaveProperty("state", "random-state-value")
    })

    it("sends request body with optional scope", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })
      const req = makeOAuthAuthorizeRequest()

      await createOAuthAuthorize(req)

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toHaveProperty("scope", "openid profile")
    })

    it("sends request body without scope when omitted", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })
      const { scope: _, ...reqWithoutScope } = makeOAuthAuthorizeRequest()

      await createOAuthAuthorize(
        reqWithoutScope as Parameters<typeof createOAuthAuthorize>[0]
      )

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).not.toHaveProperty("scope")
    })

    it("returns error result from fetchDittoAPI", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

      const result = await createOAuthAuthorize(makeOAuthAuthorizeRequest())
      expect(result).toEqual({ err: "Network error" })
    })

    it("returns 401 error from fetchDittoAPI", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "User not logged in" })

      const result = await createOAuthAuthorize(makeOAuthAuthorizeRequest())
      expect(result).toEqual({ err: "User not logged in" })
    })

    it("returns 402 error from fetchDittoAPI", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Payment required" })

      const result = await createOAuthAuthorize(makeOAuthAuthorizeRequest())
      expect(result).toEqual({ err: "Payment required" })
    })

    it("handles different client_id values", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })
      const req = { ...makeOAuthAuthorizeRequest(), client_id: "other-client" }

      await createOAuthAuthorize(req)

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body.client_id).toBe("other-client")
    })

    it("handles different redirect_uri values", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })
      const req = {
        ...makeOAuthAuthorizeRequest(),
        redirect_uri: "https://other-app.com/auth/callback",
      }

      await createOAuthAuthorize(req)

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body.redirect_uri).toBe(
        "https://other-app.com/auth/callback"
      )
    })

    it("handles different code_challenge_method values", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })
      const req = {
        ...makeOAuthAuthorizeRequest(),
        code_challenge_method: "plain",
      }

      await createOAuthAuthorize(req)

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body.code_challenge_method).toBe("plain")
    })

    it("handles different response_type values", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })
      const req = {
        ...makeOAuthAuthorizeRequest(),
        response_type: "token",
      }

      await createOAuthAuthorize(req)

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body.response_type).toBe("token")
    })

    it("preserves the exact request object as body", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })
      const req = makeOAuthAuthorizeRequest()

      await createOAuthAuthorize(req)

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      // Body should be the exact same reference
      expect(options.body).toBe(req)
    })

    it("strips trailing slashes from base override URL", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })

      await createOAuthAuthorize(
        makeOAuthAuthorizeRequest(),
        "https://staging-api.heyditto.ai/"
      )

      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("https://staging-api.heyditto.ai/api/v2/oauth/authorize")
    })

    it("strips multiple trailing slashes from base override URL", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makeOAuthAuthorizeResponse(),
      })

      await createOAuthAuthorize(
        makeOAuthAuthorizeRequest(),
        "https://staging-api.heyditto.ai///"
      )

      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("https://staging-api.heyditto.ai/api/v2/oauth/authorize")
    })
  })
})

describe("consent API base from the link", () => {
  it.each([
    "https://attacker.example",
    "https://api.heyditto.ai.attacker.example",
    "https://pr-1-api.heyditto.ai:8443",
    "http://pr-1-api.heyditto.ai",
    "javascript:alert(1)",
    "//attacker.example",
  ])("keeps the app's own API for %s", (base) => {
    expect(consentAPIURL("/api/v2/oauth/authorize", base)).toBe(
      "/api/v2/oauth/authorize"
    )
  })

  it.each([
    ["https://api.heyditto.ai", "https://api.heyditto.ai"],
    ["https://staging-api.heyditto.ai/", "https://staging-api.heyditto.ai"],
    ["https://be-12-api.heyditto.ai", "https://be-12-api.heyditto.ai"],
    ["https://pr-7-api.heyditto.ai", "https://pr-7-api.heyditto.ai"],
    // Userinfo never survives: only the bare origin is used.
    [
      "https://user:pass@staging-api.heyditto.ai",
      "https://staging-api.heyditto.ai",
    ],
  ])("honours Ditto API host %s", (base, origin) => {
    expect(consentAPIURL("/x", base)).toBe(`${origin}/x`)
  })
})

describe("isNavigableOAuthRedirect", () => {
  const cursorCallback = "cursor://anysphere.cursor-mcp/oauth/callback"

  it.each([
    [
      "https://client.example.com/cb?code=1&state=s",
      "https://client.example.com/cb",
    ],
    [
      "https://client.example.com/cb?x=1&code=1",
      "https://client.example.com/cb?x=1",
    ],
    [
      "http://localhost:3000/cb?error=access_denied",
      "http://localhost:3000/cb",
    ],
    ["http://127.0.0.1:8123/cb", "http://127.0.0.1:8123/cb"],
    ["http://[::1]:8123/cb?code=1", "http://[::1]:8123/cb"],
    [`${cursorCallback}?code=1&state=s`, cursorCallback],
    [`${cursorCallback}?error=access_denied&state=s`, cursorCallback],
  ])("allows %s for redirect_uri %s", (url, redirectUri) => {
    expect(isNavigableOAuthRedirect(url, redirectUri)).toBe(true)
  })

  it.each([
    // Schemes that run, embed or read content, or launch arbitrary handlers,
    // even when the redirect_uri claims the same scheme.
    [
      "javascript:alert(document.domain)//?error=access_denied&state=s",
      "javascript:alert(document.domain)//",
    ],
    ["JavaScript:alert(1)", "javascript:alert(1)"],
    ["data:text/html,<script>alert(1)</script>", "data:text/html,x"],
    ["vbscript:msgbox(1)", "vbscript:msgbox(1)"],
    ["blob:https://app.heyditto.ai/uuid", "blob:https://app.heyditto.ai/uuid"],
    ["file:///etc/passwd", "file:///etc/passwd"],
    ["about:blank", "about:blank"],
    [
      "intent://app/example#Intent;package=com.attacker;end",
      "intent://app/example",
    ],
    ["ms-msdt:/id PCWDiagnostic", "ms-msdt:/id PCWDiagnostic"],
    ["vscode://ext/cb?code=1", "vscode://ext/cb"],
    ["ws://localhost/cb", "ws://localhost/cb"],
    // Plain http off loopback.
    ["http://attacker.example/cb", "http://attacker.example/cb"],
    // A redirect that does not extend the validated redirect_uri.
    ["https://attacker.example/cb?code=1", "https://client.example.com/cb"],
    [
      "https://client.example.com/other?code=1",
      "https://client.example.com/cb",
    ],
    [
      "https://client.example.com:8443/cb?code=1",
      "https://client.example.com/cb",
    ],
    ["https://user:pw@client.example.com/cb", "https://client.example.com/cb"],
    ["http://localhost:3000/cb", "https://localhost:3000/cb"],
    ["cursor://attacker/oauth/callback?code=1", cursorCallback],
    [`${cursorCallback}?code=1`, "https://client.example.com/cb"],
    // Unparseable input.
    ["/relative/path", "https://client.example.com/cb"],
    ["", "https://client.example.com/cb"],
    ["https://client.example.com/cb", ""],
  ])("refuses %s for redirect_uri %s", (url, redirectUri) => {
    expect(isNavigableOAuthRedirect(url, redirectUri)).toBe(false)
  })
})

describe("denyOAuthAuthorize", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("asks the consent backend for the access_denied redirect", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { redirect_url: "https://c.example/cb?error=access_denied&state=s" },
    })
    const req = {
      client_id: "c",
      redirect_uri: "https://c.example/cb",
      state: "s",
    }
    await denyOAuthAuthorize(req, "https://staging-api.heyditto.ai")
    const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("https://staging-api.heyditto.ai/api/v2/oauth/deny")
    expect(schema).toBe(OAuthAuthorizeResponseSchema)
    expect(options).toEqual({ method: "POST", body: req })
  })
})

describe("OAuth grant spending details", () => {
  it("retains selected agents while preserving the legacy writer field", () => {
    const grant = OAuthGrantSchema.parse({
      id: "grant",
      createdAt: "2026-09-15T00:00:00Z",
      agentId: "main",
      agentIds: ["main", "research"],
    })
    expect(grant.agentId).toBe("main")
    expect(grant.agentIds).toEqual(["main", "research"])
    expect(
      OAuthGrantSchema.parse({
        id: "legacy",
        createdAt: "2026-09-15T00:00:00Z",
      }).agentIds
    ).toEqual([])
  })
  it("retains daily cap and usage from the backend", () => {
    expect(
      OAuthGrantSchema.parse({
        id: "grant",
        createdAt: "2026-09-07T00:00:00Z",
        scope: "openid credits:spend",
        spendLimitTokens: 5_000_000_000,
        spentTokens: 1_250_000_000,
        spendPeriod: "daily",
      })
    ).toMatchObject({
      spendLimitTokens: 5_000_000_000,
      spentTokens: 1_250_000_000,
      spendPeriod: "daily",
    })
  })
  it("reads a connection with no expiry as lasting until revoked (DITTO-2489)", () => {
    const grant = OAuthGrantSchema.parse({
      id: "forever",
      createdAt: "2026-11-07T00:00:00Z",
      authorizationExpiresAt: null,
    })
    expect(grant.authorizationExpiresAt).toBeNull()
    expect(
      OAuthGrantSchema.parse({
        id: "dated",
        createdAt: "2026-11-07T00:00:00Z",
        authorizationExpiresAt: "2026-11-14T00:00:00Z",
      }).authorizationExpiresAt
    ).toEqual(new Date("2026-11-14T00:00:00Z"))
  })
  it("does not invent a cap or usage for legacy grants", () => {
    const grant = OAuthGrantSchema.parse({
      id: "legacy",
      createdAt: "2026-09-07T00:00:00Z",
    })
    expect(grant.spendLimitTokens).toBeUndefined()
    expect(grant.spentTokens).toBeUndefined()
  })
})

describe("consent backend consistency", () => {
  it("loads app metadata from the same backend used for authorization", async () => {
    mockFetchDittoAPI.mockReset()
    mockFetchDittoAPI.mockResolvedValue({
      ok: { appID: "app", name: "An app" },
    })
    await getConsentProfile("app/id", "https://staging-api.heyditto.ai/")
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "https://staging-api.heyditto.ai/api/v5/consent-profile/app%2Fid"
    )
  })
  it("posts all selected agents without changing the OAuth handshake fields", async () => {
    mockFetchDittoAPI.mockReset()
    mockFetchDittoAPI.mockResolvedValue({ ok: makeOAuthAuthorizeResponse() })
    const req = {
      ...makeOAuthAuthorizeRequest(),
      nonce: "oidc-nonce",
      agent_id: "research",
      agent_ids: ["main", "research"],
    }
    await createOAuthAuthorize(req)
    expect(mockFetchDittoAPI.mock.calls[0][2].body).toEqual(req)
  })
})

describe("classifyRedirectOrigin and ConsentProfileSchema", () => {
  it("classifies https web redirects as non-device callbacks", () => {
    expect(
      classifyRedirectOrigin("https://omnisynth.app/oauth/callback?foo=1")
    ).toEqual({
      origin: "https://omnisynth.app",
      isDeviceCallback: false,
    })
  })

  it("classifies loopback and custom native schemes as device callbacks", () => {
    expect(classifyRedirectOrigin("http://127.0.0.1:53122/callback")).toEqual({
      origin: "http://127.0.0.1:53122",
      isDeviceCallback: true,
    })
    expect(classifyRedirectOrigin("http://127.0.0.5:3000/callback")).toEqual({
      origin: "http://127.0.0.5:3000",
      isDeviceCallback: true,
    })
    expect(classifyRedirectOrigin("http://localhost:8080/cb")).toEqual({
      origin: "http://localhost:8080",
      isDeviceCallback: true,
    })
    expect(classifyRedirectOrigin("omnisynth://oauth/callback")).toEqual({
      origin: "omnisynth://oauth/callback",
      isDeviceCallback: true,
    })
    expect(
      classifyRedirectOrigin("com.example.app:/oauth2redirect/provider")
    ).toEqual({
      origin: "com.example.app:/oauth2redirect/provider",
      isDeviceCallback: true,
    })
  })

  it("parses verified and appTrustTier on ConsentProfileSchema", () => {
    const parsed = ConsentProfileSchema.parse({
      appID: "omnisynth-abc123",
      name: "OmniSynth",
      appTrustTier: "approved",
      verified: true,
    })
    expect(parsed.verified).toBe(true)
    expect(parsed.appTrustTier).toBe("approved")
  })
})

describe("approveAccountLink", () => {
  it("says it approves an account link, as the account to add", async () => {
    mockFetchDittoAPI.mockReset()
    mockFetchDittoAPI.mockResolvedValue({ ok: { success: true } })
    const account = { uid: "work-uid" } as User

    await approveAccountLink("WXYZ-2345", account)

    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toContain("/api/v2/mcp/device-verify")
    expect(options).toEqual({
      method: "POST",
      body: { user_code: "WXYZ-2345", confirmed_intent: "mcp_link" },
      user: account,
    })
  })
})
