import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AuthPageData } from "./contracts"
import authMiddleware from "./middleware"

/**
 * The heyditto CLI device sign-in on auth.heyditto.ai (DITTO-3976), driven
 * through the real middleware against a fake backend.
 */

const AUTH = "http://127.0.0.1:5180"
const API = "http://127.0.0.1:3400"
const CSRF = "d".repeat(64)
const SENTINEL = "BACKEND_PRIVATE_MESSAGE_3976"
const devicePath = "/device?code=abcd-1234&intent=login&client=heyditto-cli"

type Call = { method: string; path: string; body: unknown }

let calls: Call[]
let signedIn: boolean
let deviceContext: Record<string, unknown>
let verifyReply: { status: number; body: unknown }

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Request-Id": "fixture-ref-3976",
    },
  })
}

async function backend(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input))
  const method = init?.method || "GET"
  const body =
    typeof init?.body === "string" ? JSON.parse(init.body) : undefined
  calls.push({ method, path: url.pathname, body })
  expect(url.origin).toBe(API)
  const path = url.pathname
  if (path === "/api/v5/auth/session")
    return signedIn
      ? reply(200, {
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
          ],
        })
      : reply(401, { code: "unauthenticated" })
  if (path === "/api/v5/auth/session/switch") return reply(200, {})
  if (path === "/api/v2/mcp/device-code/ABCD-1234")
    return reply(200, deviceContext)
  if (path === "/api/v2/mcp/device-code/ZZZZ-9999")
    return reply(404, { code: "not_found", message: SENTINEL })
  if (path === "/api/v2/mcp/device-verify")
    return reply(verifyReply.status, verifyReply.body)
  return reply(404, { code: "fixture_route_not_implemented" })
}

async function get(path: string) {
  const event = {
    request: new Request(AUTH + path, {
      headers: { Cookie: signedIn ? "__session=person-a" : "" },
    }),
    locals: {} as Record<string, unknown>,
  }
  const response = await authMiddleware(event, async () => new Response("ok"))
  return { response, page: event.locals.authPage as AuthPageData | undefined }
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
  return { response, page: event.locals.authPage as AuthPageData | undefined }
}

const decision: Array<[string, string]> = [
  ["csrfToken", CSRF],
  ["actingUserID", "person-a"],
  ["returnTo", devicePath],
]

const verifyCalls = () =>
  calls.filter((call) => call.path === "/api/v2/mcp/device-verify")

describe("heyditto CLI device sign-in (DITTO-3976)", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_PUBLIC_ORIGIN", AUTH)
    vi.stubEnv("AUTH_API_BASE_URL", API)
    vi.stubGlobal("fetch", vi.fn(backend))
    calls = []
    signedIn = true
    deviceContext = {
      user_code: "ABCD-1234",
      status: "pending",
      intent: "login",
      client: "heyditto-cli",
      client_version: "3.40.0",
      hostname: "studio-mac",
      expires_in: 600,
      wants_endpoint: false,
      client_unverified: true,
      requested_ip: "203.0.113.9",
      also_granted: [
        {
          id: "profile:read",
          group: "account",
          title: "Read your profile",
          description: "Your name and plan.",
        },
      ],
      permissions: [
        {
          id: "files:read",
          group: "files",
          group_title: "Files",
          title: "Read Space files",
          description: "List and read files in spaces you can view.",
          risk: "standard",
        },
        {
          id: "files:trash",
          group: "files",
          group_title: "Files",
          title: "Move files to the trash",
          description: "Move files in your Ditto Drive to the trash.",
          risk: "sensitive",
        },
        {
          id: "endpoints:keys",
          group: "endpoints",
          group_title: "Endpoints & Keys",
          title: "Manage provider keys",
          description: "Save and remove AI provider keys.",
          risk: "high",
        },
      ],
    }
    verifyReply = { status: 200, body: { success: true, message: SENTINEL } }
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("asks a signed-out visitor to sign in and returns them to the same /device link", async () => {
    signedIn = false
    const { response, page } = await get(devicePath)
    expect(response.status).toBe(200)
    expect(page?.session).toBeNull()
    expect(page?.returnTo).toBe(devicePath)
    expect(page?.loginContext).toEqual({
      kind: "cli_connect",
      label: "the Ditto CLI",
    })
    expect(page?.device).toEqual({
      userCode: "ABCD-1234",
      context: null,
      lookup: "ok",
    })
    // The code's context is read only for a signed-in person.
    expect(calls.some((call) => call.path.includes("device-code"))).toBe(false)
  })

  it("renders a signed-in person's pending code with the requested permissions", async () => {
    const { response, page } = await get(devicePath)
    expect(response.status).toBe(200)
    expect(page?.device?.lookup).toBe("ok")
    expect(page?.device?.context).toMatchObject({
      userCode: "ABCD-1234",
      status: "pending",
      intent: "login",
      hostname: "studio-mac",
      clientUnverified: true,
      networkMismatch: false,
      alsoGranted: [{ id: "profile:read", title: "Read your profile" }],
      permissions: [
        {
          id: "files:read",
          group: "files",
          groupTitle: "Files",
          risk: "standard",
        },
        {
          id: "files:trash",
          group: "files",
          groupTitle: "Files",
          risk: "sensitive",
        },
        {
          id: "endpoints:keys",
          group: "endpoints",
          groupTitle: "Endpoints & Keys",
          risk: "high",
        },
      ],
    })
    // Fields the page does not show are not serialized into it.
    expect(JSON.stringify(page)).not.toContain("203.0.113.9")
  })

  it("reports an unknown code without the backend's message", async () => {
    const { page } = await get("/device?code=ZZZZ-9999")
    expect(page?.device).toMatchObject({ lookup: "not_found", context: null })
    expect(JSON.stringify(page)).not.toContain(SENTINEL)
  })

  it.each(["claude", "codex", "mcp_inbox_recovery"])(
    "sends the %s intent to the app's /device with the same query",
    async (intent) => {
      const { response } = await get(
        `/device?code=ABCD-1234&intent=${intent}&host=box`
      )
      expect(response.status).toBe(303)
      expect(response.headers.get("Location")).toBe(
        `http://localhost:5173/device?code=ABCD-1234&intent=${intent}&host=box`
      )
    }
  )

  it("trusts the stored intent over a CLI-looking link", async () => {
    deviceContext.intent = "mcp_link"
    const { response } = await get(devicePath)
    expect(response.status).toBe(303)
    // The person has to type an account link's code, so none is passed on.
    expect(response.headers.get("Location")).toBe(
      "http://localhost:5173/device?intent=mcp_link"
    )
  })

  it("drops the code and claims of an account link", async () => {
    const { response } = await get(
      "/device?code=ABCD-1234&intent=mcp_link&host=box"
    )
    expect(response.headers.get("Location")).toBe(
      "http://localhost:5173/device?intent=mcp_link"
    )
  })

  it("approves with exactly the ticked permissions", async () => {
    const { response, page } = await post("/auth/device/approve", [
      ...decision,
      ["permission", "files:trash"],
    ])
    expect(response.status).toBe(200)
    expect(page?.device?.outcome).toBe("approved")
    expect(verifyCalls()).toEqual([
      {
        method: "POST",
        path: "/api/v2/mcp/device-verify",
        body: {
          user_code: "ABCD-1234",
          confirmed_intent: "login",
          permissions: ["files:trash"],
        },
      },
    ])
  })

  it("expands a group allow-all toggle into that group's requested permissions", async () => {
    const { response, page } = await post("/auth/device/approve", [
      ...decision,
      ["permission_group_all", "files"],
      ["permission", "files:trash"],
    ])
    expect(response.status).toBe(200)
    expect(page?.device?.outcome).toBe("approved")
    expect(verifyCalls()).toEqual([
      {
        method: "POST",
        path: "/api/v2/mcp/device-verify",
        body: {
          user_code: "ABCD-1234",
          confirmed_intent: "login",
          permissions: ["files:read", "files:trash"],
        },
      },
    ])
  })

  it("refuses a group allow-all value the CLI did not request", async () => {
    const { response, page } = await post("/auth/device/approve", [
      ...decision,
      ["permission_group_all", "billing"],
    ])
    expect(response.status).toBe(400)
    expect(page?.device?.outcome).toBeUndefined()
    expect(verifyCalls()).toHaveLength(0)
  })

  it("approves the sign-in alone when no permission is ticked", async () => {
    const { page } = await post("/auth/device/approve", decision)
    expect(page?.device?.outcome).toBe("approved")
    expect(verifyCalls()[0].body).toEqual({
      user_code: "ABCD-1234",
      confirmed_intent: "login",
      permissions: [],
    })
  })

  it("omits the permissions field when the CLI asked for none", async () => {
    deviceContext.permissions = []
    await post("/auth/device/approve", decision)
    expect(verifyCalls()[0].body).toEqual({
      user_code: "ABCD-1234",
      confirmed_intent: "login",
    })
  })

  it("refuses a permission the CLI did not ask for before calling the backend", async () => {
    const { response, page } = await post("/auth/device/approve", [
      ...decision,
      ["permission", "files:delete"],
    ])
    expect(response.status).toBe(400)
    expect(page?.device?.outcome).toBeUndefined()
    expect(page?.error?.message).toBe(
      "Review the permissions this sign-in asks for, then try again."
    )
    expect(verifyCalls()).toHaveLength(0)
  })

  it.each([
    [403, "email_confirmation_required", /^Confirm your email address first\./],
    [503, "email_confirmation_unavailable", /^We couldn't check your email/],
  ])("says what to do about %s %s", async (status, code, text) => {
    verifyReply = { status, body: { message: SENTINEL, code } }
    const { page } = await post("/auth/device/approve", decision)
    expect(page?.error?.message).toMatch(text)
    expect(JSON.stringify(page)).not.toContain(SENTINEL)
  })

  it("chooses copy from the refusal code, never the backend message", async () => {
    verifyReply = {
      status: 400,
      body: {
        message: SENTINEL,
        code: "device_permissions_invalid",
        ref: "fixture-ref-3976",
      },
    }
    const { response, page } = await post("/auth/device/approve", [
      ...decision,
      ["permission", "files:trash"],
    ])
    expect(response.status).toBe(400)
    expect(page?.error).toEqual({
      message: "Review the permissions this sign-in asks for, then try again.",
      referenceId: "fixture-ref-3976",
    })
    expect(JSON.stringify(page)).not.toContain(SENTINEL)
  })

  it("does not approve a code that is no longer pending", async () => {
    deviceContext.status = "expired"
    const { response, page } = await post("/auth/device/approve", decision)
    expect(response.status).toBe(409)
    expect(page?.device?.context?.status).toBe("expired")
    expect(verifyCalls()).toHaveLength(0)
  })

  it("cancels without approving anything", async () => {
    const { response, page } = await post("/auth/device/cancel", [
      ...decision,
      ["permission", "files:trash"],
    ])
    expect(response.status).toBe(200)
    expect(page?.device?.outcome).toBe("cancelled")
    expect(verifyCalls()).toHaveLength(0)
  })

  it("does not cancel a code that already finished", async () => {
    deviceContext.status = "approved"
    const { response, page } = await post("/auth/device/cancel", decision)
    expect(response.status).toBe(409)
    expect(page?.device?.outcome).toBeUndefined()
    expect(page?.device?.context?.status).toBe("approved")
  })

  it("does not report approval when the backend says it did not succeed", async () => {
    verifyReply = { status: 200, body: { success: false } }
    const { response, page } = await post("/auth/device/approve", decision)
    expect(response.status).toBe(400)
    expect(page?.device?.outcome).toBeUndefined()
    expect(page?.error).toBeTruthy()
  })

  it("shows the Terms step when the backend requires consent, replaying the ticked permissions", async () => {
    verifyReply = {
      status: 403,
      body: {
        message: SENTINEL,
        code: "consent_required",
        action: "accept_terms",
      },
    }
    const { page } = await post("/auth/device/approve", [
      ...decision,
      ["permission", "files:trash"],
    ])
    expect(page?.consentStep?.action).toBe("/auth/device/accept-terms")
    expect(page?.consentStep?.replay).toEqual([["permission", "files:trash"]])
  })

  it("refuses a cross-site form post", async () => {
    const event = {
      request: new Request(AUTH + "/auth/device/approve", {
        method: "POST",
        headers: {
          Origin: "https://outside.example",
          Cookie: `__session=person-a; ditto_auth_csrf=${CSRF}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(decision).toString(),
      }),
      locals: {} as Record<string, unknown>,
    }
    const response = await authMiddleware(event, async () => new Response("ok"))
    expect(response.status).toBe(403)
    expect(verifyCalls()).toHaveLength(0)
  })
})
