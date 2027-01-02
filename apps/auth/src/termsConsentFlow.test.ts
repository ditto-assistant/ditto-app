import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AuthPageData } from "./contracts"
import authMiddleware from "./middleware"

/**
 * The auth site's answer to the backend's consent gate (DITTO-2792), driven
 * through the real middleware against a fake backend that refuses an approval
 * with `consent_required` / `accept_terms` until the account has agreed to the
 * current Terms and the AI processing notice, as pkg/services/consentgate does.
 */

const AUTH = "http://127.0.0.1:5180"
const API = "http://127.0.0.1:3400"
const CSRF = "c".repeat(64)
const SENTINEL = "BACKEND_PRIVATE_MESSAGE_2792"
const GENERIC =
  "The connection could not be completed. Start again from the application."

type Call = { method: string; path: string; origin: string; body: unknown }

let calls: Call[]
let consent: { terms: boolean; ai: boolean; everAccepted: boolean }
let failTermsAccept: boolean
/** The current Terms document; a case publishes a new one mid-flow. */
let termsDocument: { id: number; version: string }
/** Status responses that omit the accepted version (older backends). */
let unversionedStatus: boolean
let gateCode: string

const oauthParams = {
  client_id: "fixture-client",
  redirect_uri: "https://client.example.test/callback",
  response_type: "code",
  state: "fixture-state",
  code_challenge: "fixture-pkce-S256",
  code_challenge_method: "S256",
  scope: "memory:read memory:write offline_access",
}
const consentPath = "/oauth/consent?" + new URLSearchParams(oauthParams)

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Request-Id": "fixture-ref-2792",
    },
  })
}

function refusal() {
  // The backend's errs body: copy comes from code/action, never this message.
  return reply(403, {
    error: SENTINEL,
    message: SENTINEL,
    code: gateCode,
    action: "accept_terms",
    ref: "fixture-ref-2792",
  })
}

async function backend(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input))
  const method = init?.method || "GET"
  const headers = new Headers(init?.headers)
  const body =
    typeof init?.body === "string" ? JSON.parse(init.body) : undefined
  calls.push({
    method,
    path: url.pathname,
    origin: headers.get("Origin") || "",
    body,
  })
  expect(url.origin).toBe(API)
  const path = url.pathname
  if (path === "/api/v5/auth/session")
    return reply(200, {
      userID: "person-a",
      email: "a@fixture.invalid",
      emailVerified: true,
      canAccess: true,
      accounts: [
        {
          userID: "person-a",
          email: "a@fixture.invalid",
          emailVerified: true,
          canAccess: true,
          active: true,
        },
        {
          userID: "person-b",
          email: "b@fixture.invalid",
          emailVerified: true,
          canAccess: true,
          active: false,
        },
      ],
    })
  if (path === "/api/v5/auth/session/switch") return reply(200, {})
  if (path.startsWith("/api/v5/consent-profile/"))
    return reply(200, {
      appID: "fixture-app",
      name: "Fixture Application",
      enabled: true,
      rationale: {},
      endpoints: [],
    })
  if (path === "/api/v2/oauth/consent-context")
    return reply(200, {
      // A bare client (no Ditto app) may link the browser's other accounts.
      isApp: url.searchParams.get("client_id") !== "bare-client",
      canLinkAccounts: true,
      allowed: true,
      member: false,
      external: false,
      trusted: false,
      visibility: "public",
    })
  if (path === "/api/v5/chat-agents")
    return reply(200, {
      agents: [
        { id: "main", name: "Main Agent", kind: "main", status: "active" },
      ],
    })
  if (path === "/api/v5/features") return reply(200, { features: {} })
  if (path === "/api/v2/terms-of-service")
    return reply(200, {
      ...termsDocument,
      content: "# Terms of Service\n\nYou keep what you make.",
      published_at: "2026-05-17T00:00:00Z",
    })
  if (path === "/api/v2/users/person-a/tos-status")
    return reply(
      200,
      consent.terms
        ? {
            has_accepted: true,
            ever_accepted: true,
            ...(unversionedStatus
              ? {}
              : { tos_version: termsDocument.version }),
          }
        : { has_accepted: false, ever_accepted: consent.everAccepted }
    )
  if (path === "/api/v2/terms-of-service/accept") {
    if (failTermsAccept)
      return reply(500, { message: SENTINEL, ref: "fixture-terms-ref" })
    consent.terms = true
    consent.everAccepted = true
    return reply(200, { success: true })
  }
  if (path === "/api/v5/user-acknowledgements" && method === "GET")
    return reply(200, {
      acknowledgements: consent.ai
        ? [
            {
              acknowledgementKey:
                "ai-data-sharing-consent:2026-05-apple-ai-data-sharing",
            },
          ]
        : [],
    })
  if (path === "/api/v5/user-acknowledgements" && method === "PUT") {
    consent.ai = true
    return reply(200, body)
  }
  if (path === "/api/v2/oauth/authorize") {
    if (!consent.terms || !consent.ai) return refusal()
    const target = new URL(oauthParams.redirect_uri)
    target.searchParams.set("code", "fixture-authorization-code")
    target.searchParams.set("state", oauthParams.state)
    return reply(200, {
      redirect_url: target.href,
      account_links: Array.from(
        { length: Number(body?.link_accounts || 0) },
        (_, index) => ({ user_code: `fixture-link-${index}` })
      ),
    })
  }
  // The linked account (person-b) has not agreed to the Terms.
  if (path === "/api/v2/mcp/device-verify") return refusal()
  if (path === "/api/v5/consent-requests/fixture-request")
    return reply(200, {
      consentRequest: {
        consentID: "fixture-request",
        appID: "fixture-app",
        appName: "Fixture Application",
        status: "pending",
        requestedScopes: ["memories:read:main", "memories:create:app"],
        approvedScopes: [],
      },
    })
  if (path === "/api/v5/consent-requests/fixture-request/approve") {
    if (!consent.terms || !consent.ai) return refusal()
    return reply(200, { ok: true })
  }
  return reply(404, { code: "fixture_route_not_implemented" })
}

async function post(path: string, fields: Array<[string, string]>) {
  const event = {
    request: new Request(AUTH + path, {
      method: "POST",
      headers: {
        Origin: AUTH,
        Cookie: `__session=person-a; ditto_auth_csrf=${CSRF}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(fields).toString(),
    }),
    locals: {} as Record<string, unknown>,
  }
  const response = await authMiddleware(event, async () => new Response("ok"))
  const page = event.locals.authPage as AuthPageData | undefined
  return { response, page }
}

const session: Array<[string, string]> = [
  ["csrfToken", CSRF],
  ["actingUserID", "person-a"],
]
const oauthDecision: Array<[string, string]> = [
  ["agent_mode", "existing"],
  ["agent_ids", "main"],
  ["agent_id", "main"],
  ["session_cooldown_seconds", "600"],
  ["connection_name", "Fixture Application"],
]

/** What the rendered consent step posts back, as the browser would. */
function agreement(page: AuthPageData, extra: Array<[string, string]> = []) {
  const step = page.consentStep!
  const shown = step.terms
  return [
    ...session,
    ["returnTo", page.returnTo] as [string, string],
    ...(shown ? [["terms_id", String(shown.id)] as [string, string]] : []),
    // TermsConsent renders this beside the email choices, and only then.
    ...(step.firstAcceptance
      ? [["email_choices_shown", "yes"] as [string, string]]
      : []),
    ...step.replay,
    ...extra,
  ]
}

const authorizeCalls = () =>
  calls.filter((call) => call.path === "/api/v2/oauth/authorize")

describe("consent_required on the auth surface (DITTO-2792)", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_PUBLIC_ORIGIN", AUTH)
    vi.stubEnv("AUTH_API_BASE_URL", API)
    vi.stubGlobal("fetch", vi.fn(backend))
    calls = []
    consent = { terms: false, ai: false, everAccepted: false }
    failTermsAccept = false
    termsDocument = { id: 7, version: "2.0" }
    unversionedStatus = false
    gateCode = "consent_required"
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("shows the consent step, then agreeing records consent and completes the approval", async () => {
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    const page = first.page!
    // Not the generic "could not be completed" error: the consent step.
    expect(page.error).toBeNull()
    expect(first.response.status).toBe(200)
    expect(page.consentStep).toMatchObject({
      action: "/auth/oauth/accept-terms",
      terms: { content: "# Terms of Service\n\nYou keep what you make." },
      firstAcceptance: true,
    })
    expect(page.consentStep!.replay).toEqual(oauthDecision)
    expect(JSON.stringify(page)).not.toContain(SENTINEL)
    expect(authorizeCalls()).toHaveLength(1)
    const refusedBody = authorizeCalls()[0].body

    calls = []
    const second = await post(
      "/auth/oauth/accept-terms",
      agreement(page, [["consent_agreed", "yes"]])
    )
    // The original approval completes: the browser goes to the callback.
    expect(second.response.status).toBe(303)
    const location = new URL(second.response.headers.get("Location")!)
    expect(location.origin + location.pathname).toBe(oauthParams.redirect_uri)
    expect(location.searchParams.get("code")).toBe("fixture-authorization-code")
    expect(location.searchParams.get("state")).toBe("fixture-state")

    // Consent is recorded exactly as the app's useAcceptTerms records it:
    // Terms first (with signup email defaults on a first acceptance), then
    // the AI acknowledgement, then the same approval again.
    const writes = calls.filter((call) => call.method !== "GET")
    expect(writes.map((call) => `${call.method} ${call.path}`)).toEqual([
      "POST /api/v5/auth/session/switch",
      "POST /api/v2/terms-of-service/accept",
      "PUT /api/v5/user-acknowledgements",
      "POST /api/v2/oauth/authorize",
    ])
    expect(writes[1].body).toEqual({
      userID: "person-a",
      tosID: 7,
      ageAcknowledged: true,
      emailChoices: {
        noticeVersion: "signup-email-2026-11-04-v3",
        onboarding: true,
        newsletter: false,
        productUpdates: false,
      },
    })
    expect(writes[2].body).toMatchObject({
      acknowledgementKey:
        "ai-data-sharing-consent:2026-05-apple-ai-data-sharing",
      metadata: {
        surface: "post_tos",
        passive: true,
        copyVersion: "2026-05-apple-ai-data-sharing",
        requirement: "app_store_ai_data_sharing_consent",
        version: "2026-05-apple-ai-data-sharing",
        privacyPolicyUrl: "https://heyditto.ai/privacy",
      },
    })
    expect(writes[3].body).toEqual(refusedBody)
    expect(calls.every((call) => call.origin === AUTH)).toBe(true)
  })

  it("records an opted-in email choice, and none for an account re-accepting", async () => {
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    await post(
      "/auth/oauth/accept-terms",
      agreement(first.page!, [
        ["consent_agreed", "yes"],
        ["email_updates", "yes"],
      ])
    )
    const accepted = calls.find(
      (call) => call.path === "/api/v2/terms-of-service/accept"
    )
    expect(accepted?.body).toMatchObject({
      emailChoices: { newsletter: true, productUpdates: true },
    })

    calls = []
    consent = { terms: false, ai: true, everAccepted: true }
    const again = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    expect(again.page!.consentStep!.firstAcceptance).toBe(false)
    await post(
      "/auth/oauth/accept-terms",
      agreement(again.page!, [
        ["consent_agreed", "yes"],
        ["email_updates", "yes"],
      ])
    )
    const reaccepted = calls.find(
      (call) => call.path === "/api/v2/terms-of-service/accept"
    )
    expect(reaccepted?.body).toEqual({
      userID: "person-a",
      tosID: 7,
      ageAcknowledged: true,
    })
    // The AI acknowledgement was already on record, so it is not rewritten.
    expect(
      calls.some(
        (call) =>
          call.method === "PUT" && call.path === "/api/v5/user-acknowledgements"
      )
    ).toBe(false)
  })

  it("records no email choices the step did not show", async () => {
    // The status lookup fails while the step renders, so the choices are
    // hidden; by the time the person agrees, it answers a first acceptance.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        new URL(String(input)).pathname === "/api/v2/users/person-a/tos-status"
          ? reply(503, { code: "unavailable" })
          : backend(input, init)
      )
    )
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    expect(first.page!.consentStep!.firstAcceptance).toBe(false)
    vi.stubGlobal("fetch", vi.fn(backend))
    calls = []
    const agreed = await post(
      "/auth/oauth/accept-terms",
      // A forged opt-in without the marker counts for nothing.
      agreement(first.page!, [
        ["consent_agreed", "yes"],
        ["email_updates", "yes"],
      ])
    )
    expect(agreed.response.status).toBe(303)
    const accepted = calls.find(
      (call) => call.path === "/api/v2/terms-of-service/accept"
    )
    expect(accepted?.body).toEqual({
      userID: "person-a",
      tosID: 7,
      ageAcknowledged: true,
    })
  })

  it("records nothing until the box is ticked", async () => {
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    calls = []
    const unticked = await post(
      "/auth/oauth/accept-terms",
      agreement(first.page!)
    )
    expect(unticked.response.status).toBe(400)
    expect(unticked.page!.consentStep?.action).toBe("/auth/oauth/accept-terms")
    expect(unticked.page!.error?.message).toBe(
      "Tick the box above to agree to the Terms, then press the button again."
    )
    expect(calls.filter((call) => call.method !== "GET")).toEqual([
      expect.objectContaining({ path: "/api/v5/auth/session/switch" }),
    ])
  })

  it("keeps the step, with a reference, when consent could not be saved", async () => {
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    failTermsAccept = true
    calls = []
    const failed = await post(
      "/auth/oauth/accept-terms",
      agreement(first.page!, [["consent_agreed", "yes"]])
    )
    expect(failed.response.status).toBe(503)
    expect(failed.page!.consentStep).toBeDefined()
    expect(failed.page!.error).toEqual({
      message:
        "We couldn't save your agreement. Try again. If it keeps failing, check your connection: a VPN or firewall can block Ditto.",
      referenceId: "fixture-ref-2792",
    })
    expect(JSON.stringify(failed.page)).not.toContain(SENTINEL)
    expect(authorizeCalls()).toHaveLength(0)
  })

  it("records nothing for Terms the step did not show", async () => {
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    expect(first.page!.consentStep!.terms?.id).toBe(7)
    // New Terms are published while the person reads the old ones.
    termsDocument = { id: 8, version: "2.1" }
    calls = []
    const changed = await post(
      "/auth/oauth/accept-terms",
      agreement(first.page!, [["consent_agreed", "yes"]])
    )
    expect(changed.response.status).toBe(409)
    expect(changed.page!.error?.message).toBe(
      "The Terms of Service changed since this page opened. Review them, then agree again."
    )
    // The step is shown again, now with the current Terms.
    expect(changed.page!.consentStep!.terms?.id).toBe(8)
    expect(
      calls.filter(
        (call) =>
          call.method !== "GET" && call.path !== "/api/v5/auth/session/switch"
      )
    ).toEqual([])

    // Agreeing to the Terms now shown records them and completes.
    const agreed = await post(
      "/auth/oauth/accept-terms",
      agreement(changed.page!, [["consent_agreed", "yes"]])
    )
    expect(agreed.response.status).toBe(303)

    // A step whose Terms never loaded cannot record agreement either.
    consent = { terms: false, ai: false, everAccepted: false }
    const blind = await post("/auth/oauth/accept-terms", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
      ["consent_agreed", "yes"],
    ])
    expect(blind.response.status).toBe(409)
    expect(blind.page!.error?.message).toBe(
      "The Terms of Service couldn't load. Check your connection and try again."
    )
  })

  it("does not re-post Terms a status reports accepted without a version", async () => {
    consent = { terms: true, ai: false, everAccepted: true }
    unversionedStatus = true
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    expect(first.page!.consentStep).toBeDefined()
    calls = []
    const agreed = await post(
      "/auth/oauth/accept-terms",
      agreement(first.page!, [["consent_agreed", "yes"]])
    )
    expect(agreed.response.status).toBe(303)
    const writes = calls
      .filter((call) => call.method !== "GET")
      .map((call) => `${call.method} ${call.path}`)
    expect(writes).toEqual([
      "POST /api/v5/auth/session/switch",
      "PUT /api/v5/user-acknowledgements",
      "POST /api/v2/oauth/authorize",
    ])
  })

  it("logs a consent write that fails in transport under the reference it shows", async () => {
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (
          new URL(String(input)).pathname === "/api/v2/terms-of-service/accept"
        )
          throw new TypeError("fetch failed")
        return backend(input, init)
      })
    )
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    calls = []
    const failed = await post(
      "/auth/oauth/accept-terms",
      agreement(first.page!, [["consent_agreed", "yes"]])
    )
    expect(failed.response.status).toBe(503)
    expect(failed.page!.consentStep).toBeDefined()
    const reference = failed.page!.error?.referenceId
    expect(reference).toMatch(/^[0-9a-f-]{36}$/)
    expect(logged).toHaveBeenCalledWith("Recording consent failed", {
      referenceId: reference,
      error: expect.any(TypeError),
    })
    expect(authorizeCalls()).toHaveLength(0)
    logged.mockRestore()
  })

  it("keeps the step when a consent lookup fails in transport", async () => {
    const dropTerms = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (new URL(String(input)).pathname === "/api/v2/terms-of-service")
          throw new TypeError("fetch failed")
        return backend(input, init)
      }
    )
    vi.stubGlobal("fetch", dropTerms)
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    // The step still renders; without the Terms it says they couldn't load.
    expect(first.response.status).toBe(200)
    expect(first.page!.consentStep).toMatchObject({ terms: null })
    expect(logged).toHaveBeenCalledWith("Loading the consent step failed", {
      lookup: "terms",
      error: expect.any(TypeError),
    })

    // Agreeing while a lookup still fails records nothing and keeps the
    // step, with a reference that finds the log line.
    calls = []
    const failed = await post(
      "/auth/oauth/accept-terms",
      agreement(first.page!, [
        ["consent_agreed", "yes"],
        ["terms_id", "7"],
      ])
    )
    expect(failed.response.status).toBe(503)
    expect(failed.page!.consentStep).toBeDefined()
    const reference = failed.page!.error?.referenceId
    expect(reference).toMatch(/^[0-9a-f-]{36}$/)
    expect(logged).toHaveBeenCalledWith("Recording consent failed", {
      referenceId: reference,
      error: expect.any(TypeError),
    })
    expect(calls.filter((call) => call.method !== "GET")).toEqual([
      expect.objectContaining({ path: "/api/v5/auth/session/switch" }),
    ])
    logged.mockRestore()
  })

  it("recognises the refusal by its action as well as its code", async () => {
    gateCode = "some_future_code"
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    expect(first.page!.consentStep).toBeDefined()
  })

  it("leaves any other refusal on the generic error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        new URL(String(input)).pathname === "/api/v2/oauth/authorize"
          ? reply(403, { message: SENTINEL, code: "forbidden" })
          : backend(input, init)
      )
    )
    const first = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    expect(first.page!.consentStep).toBeUndefined()
    expect(first.page!.error?.message).toBe(GENERIC)
    expect(JSON.stringify(first.page)).not.toContain(SENTINEL)
  })

  it("says that the email address has to be confirmed first", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        new URL(String(input)).pathname === "/api/v2/oauth/authorize"
          ? reply(403, {
              message: SENTINEL,
              code: "email_confirmation_required",
            })
          : backend(input, init)
      )
    )
    const { page } = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", consentPath],
      ...oauthDecision,
    ])
    expect(page!.error?.message).toMatch(/^Confirm your email address first\./)
    expect(JSON.stringify(page)).not.toContain(SENTINEL)
  })

  it("names a linked account that still owes consent, without agreeing for it", async () => {
    consent = { terms: true, ai: true, everAccepted: true }
    const bare =
      "/oauth/consent?" +
      new URLSearchParams({
        ...oauthParams,
        client_id: "bare-client",
        scope: "mcp:read mcp:write offline_access",
      })
    const linked = await post("/auth/oauth/approve", [
      ...session,
      ["returnTo", bare],
      ["connection_name", "Fixture"],
      ["link_account", "person-b"],
    ])
    expect(linked.page!.consentStep).toBeUndefined()
    expect(linked.page!.result).toMatchObject({
      kind: "link-incomplete",
      failedAccounts: [],
      consentAccounts: ["b@fixture.invalid"],
    })
    const approvals = calls.filter(
      (call) => call.path === "/api/v2/mcp/device-verify"
    )
    expect(approvals).toHaveLength(1)
    expect(approvals[0]).toMatchObject({
      body: { confirmed_intent: "mcp_link" },
    })
    // Consent is never recorded on the linked account's behalf.
    expect(
      calls.some((call) => call.path === "/api/v2/terms-of-service/accept")
    ).toBe(false)
  })

  it("puts an app's access request behind the same step", async () => {
    const decision: Array<[string, string]> = [
      ["approved_scope", "memories:read:main"],
    ]
    const first = await post("/auth/consent/approve", [
      ...session,
      ["returnTo", "/apps/consent/fixture-request"],
      ...decision,
    ])
    expect(first.page!.error).toBeNull()
    expect(first.page!.consentStep).toMatchObject({
      action: "/auth/consent/accept-terms",
      replay: decision,
    })

    calls = []
    const second = await post(
      "/auth/consent/accept-terms",
      agreement(first.page!, [["consent_agreed", "yes"]])
    )
    expect(second.page!.result).toEqual({ kind: "approved" })
    const approve = calls.find(
      (call) => call.path === "/api/v5/consent-requests/fixture-request/approve"
    )
    expect(approve?.body).toEqual({ approvedScopes: ["memories:read:main"] })
  })
})
