import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"

const authMocks = vi.hoisted(() => ({ currentUser: null as User | null }))
vi.mock("@/lib/firebase", () => ({ getActiveAuth: () => authMocks }))

const capacitorMocks = vi.hoisted(() => ({ isNativePlatform: false }))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => capacitorMocks.isNativePlatform,
  },
}))

vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://api.heyditto.ai",
}))

import {
  enrollAccount,
  remintActiveSession,
  mirrorRemove,
  mirrorSignIn,
  mirrorSwitch,
  readSharedSession,
  requestHandoff,
  sharedSessionSupported,
} from "./sharedSession"

const fetchMock = vi.fn()

function jsonResponse(body: unknown, status = 200) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function fakeUser(lastSignInTime: string): User {
  return {
    uid: "uid-a",
    metadata: { lastSignInTime },
    getIdToken: vi.fn(async () => "id-token-a"),
  } as unknown as User
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  capacitorMocks.isNativePlatform = false
  window.history.replaceState({}, "", "/")
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("sharedSessionSupported", () => {
  it("is on for first-party web hosts and off on native shells", () => {
    expect(sharedSessionSupported()).toBe(true)
    capacitorMocks.isNativePlatform = true
    expect(sharedSessionSupported()).toBe(false)
  })
})

describe("readSharedSession", () => {
  it("returns the roster with credentials included", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        userID: "uid-a",
        email: "a@example.com",
        emailVerified: true,
        accounts: [
          {
            userID: "uid-a",
            email: "a@example.com",
            emailVerified: true,
            active: true,
          },
          {
            userID: "uid-b",
            email: "b@example.com",
            emailVerified: true,
            active: false,
          },
        ],
      })
    )
    const session = await readSharedSession()
    expect(session?.accounts.map((a) => a.userID)).toEqual(["uid-a", "uid-b"])
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("https://api.heyditto.ai/api/v5/auth/session")
    expect(init.credentials).toBe("include")
  })

  it("is an empty roster when nothing is signed in", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: "unauthorized" }, 401)
    )
    expect(await readSharedSession()).toEqual({
      userID: "",
      email: "",
      emailVerified: false,
      accounts: [],
    })
  })

  it("is null when the roster could not be read", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "unavailable" }, 503))
    expect(await readSharedSession()).toBeNull()
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    expect(await readSharedSession()).toBeNull()
  })
})

describe("mirrorSignIn", () => {
  it("posts a fresh sign-in as a bearer token", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(undefined, 204))
    const ok = await mirrorSignIn(fakeUser(new Date().toISOString()))
    expect(ok).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("https://api.heyditto.ai/api/v5/auth/session")
    expect(init.method).toBe("POST")
    expect(new Headers(init.headers).get("Authorization")).toBe(
      "Bearer id-token-a"
    )
  })

  it("enrolls an old sign-in without the recency gate", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(undefined, 204))
    const outcome = await enrollAccount(
      fakeUser(new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString())
    )
    expect(outcome).toBe("enrolled")
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("https://api.heyditto.ai/api/v5/auth/session/enroll")
    expect(new Headers(init.headers).get("Authorization")).toBe(
      "Bearer id-token-a"
    )
  })

  it("reports a full roster apart from other enroll failures", async () => {
    const user = fakeUser(new Date().toISOString())
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: "too many accounts" }, 409)
    )
    expect(await enrollAccount(user)).toBe("rosterFull")
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: "unauthorized" }, 401)
    )
    expect(await enrollAccount(user)).toBe("failed")
    // A request that never got an answer is not about this account.
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    expect(await enrollAccount(user)).toBe("unreachable")
    // A token that cannot be refreshed is, and sends nothing.
    fetchMock.mockClear()
    vi.mocked(user.getIdToken).mockRejectedValueOnce(new Error("revoked"))
    expect(await enrollAccount(user)).toBe("failed")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("reports answers that would refuse every account as refused", async () => {
    // An untrusted origin, a rate limit, a readable 431 for the cookie jar and
    // the session service being down say nothing about this one account.
    const user = fakeUser(new Date().toISOString())
    for (const status of [403, 429, 431, 500, 503]) {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ error: "refused" }, status)
      )
      expect(await enrollAccount(user), String(status)).toBe("refused")
    }
  })

  it("skips stale sign-ins so reloads never fail the exchange", async () => {
    const ok = await mirrorSignIn(
      fakeUser(new Date(Date.now() - 60 * 60_000).toISOString())
    )
    expect(ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("switch, remove and handoff", () => {
  it("switches the active shared account", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(undefined, 204))
    expect(await mirrorSwitch("uid-b")).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("https://api.heyditto.ai/api/v5/auth/session/switch")
    expect(JSON.parse(init.body as string)).toEqual({ userID: "uid-b" })
  })

  it("removes one account from the roster", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(undefined, 204))
    expect(await mirrorRemove("uid-b")).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("https://api.heyditto.ai/api/v5/auth/session?userID=uid-b")
    expect(init.method).toBe("DELETE")
  })

  it("returns the custom token from a handoff", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ userID: "uid-b", customToken: "custom-b" })
    )
    expect(await requestHandoff("uid-b")).toBe("custom-b")
  })

  it("returns null when the account is not on this browser", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "not found" }, 404))
    expect(await requestHandoff("uid-zzz")).toBeNull()
  })
})

describe("remintActiveSession", () => {
  it("renews the active account with a freshly forced token", async () => {
    const user = fakeUser(new Date().toISOString())
    authMocks.currentUser = user
    fetchMock.mockResolvedValueOnce(jsonResponse(undefined, 204))
    expect(await remintActiveSession(user)).toBe(true)
    expect(user.getIdToken).toHaveBeenCalledWith(true)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it("does not replace the newly selected account while refreshing", async () => {
    const user = fakeUser(new Date().toISOString())
    authMocks.currentUser = user
    vi.mocked(user.getIdToken).mockImplementationOnce(async () => {
      authMocks.currentUser = fakeUser(new Date().toISOString())
      return "old-account-token"
    })
    expect(await remintActiveSession(user)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
