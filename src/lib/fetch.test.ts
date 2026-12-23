import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// ============================================================================
// Mock Setup — vi.hoisted() ensures these are available when vi.mock factories run
// ============================================================================

type MockUser = {
  uid: string
  email: string | null
  getIdToken: ReturnType<typeof vi.fn>
}

const { auth, mockFetch, revalidateCredential } = vi.hoisted(() => {
  const auth = {
    currentUser: null as MockUser | null,
    onAuthStateChanged: vi.fn(),
    app: { name: "[DEFAULT]" },
  }
  const mockFetch = vi.fn()
  const revalidateCredential = vi.fn(async (_user: unknown) => true)
  return { auth, mockFetch, revalidateCredential }
})

vi.mock("./deviceId", () => ({
  getDeviceID: vi.fn(() => "test-device-id-12345"),
  APP_VERSION: "1.0.0-test",
}))

vi.mock("./platform", () => ({
  getPlatformString: vi.fn(() => "web"),
}))

vi.mock("@/lib/firebase", () => ({ auth, getActiveAuth: () => auth }))

vi.mock("./sessionRevocation", () => ({ revalidateCredential }))

// Replace global fetch with our mock
globalThis.fetch = mockFetch as unknown as typeof fetch

import { fetchWithDittoHeaders, waitForAuthReady } from "./fetch"
import { clearSubjectUnlock, setSubjectUnlock } from "./subjectUnlock"
import {
  getResourceSubscription,
  resourceSubscriptionURL,
} from "@/api/resourceSubscriptions"
import { AuthRequiredError } from "@/types/errors"
import { updateOrgSpendControls } from "@/api/orgSpendControls"
import { assignOrgSeat } from "@/api/resourceSubscriptions"

// ============================================================================
// Helpers
// ============================================================================

const mockUnsubscribe = vi.fn()

function setupAuthCallback(user: MockUser | null) {
  auth.onAuthStateChanged = vi.fn(
    (callback: (user: MockUser | null) => void) => {
      Promise.resolve().then(() => callback(user))
      return mockUnsubscribe
    }
  )
}

// ============================================================================
// Tests: waitForAuthReady
// ============================================================================

describe("waitForAuthReady", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.currentUser = null
    setupAuthCallback(null)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("should resolve immediately when currentUser is already set", async () => {
    const mockUser: MockUser = {
      uid: "user-123",
      email: "test@test.com",
      getIdToken: vi.fn().mockResolvedValue("mock-token"),
    }
    auth.currentUser = mockUser

    const result = await waitForAuthReady()

    expect(result).toBe(mockUser)
  })

  it("should wait for auth state when currentUser is null", async () => {
    const mockUser: MockUser = {
      uid: "user-456",
      email: "waiting@test.com",
      getIdToken: vi.fn().mockResolvedValue("mock-token"),
    }
    // currentUser is null, but onAuthStateChanged will resolve with user
    setupAuthCallback(mockUser)

    const result = await waitForAuthReady()

    expect(result).toBe(mockUser)
    expect(auth.onAuthStateChanged).toHaveBeenCalledTimes(1)
  })

  it("should resolve with null when user is not logged in", async () => {
    auth.currentUser = null
    setupAuthCallback(null)

    const result = await waitForAuthReady()

    expect(result).toBeNull()
  })

  it("should unsubscribe from auth state changes after resolution", async () => {
    auth.currentUser = null
    setupAuthCallback(null)

    await waitForAuthReady()

    expect(mockUnsubscribe).toHaveBeenCalled()
  })
})

// ============================================================================
// Tests: fetchWithDittoHeaders
// ============================================================================

describe("aborting before request dispatch", () => {
  it("does not ask for a token or dispatch an already-aborted request", async () => {
    mockFetch.mockClear()
    auth.currentUser = { uid: "u-aborted", email: null, getIdToken: vi.fn() }
    const controller = new AbortController()
    controller.abort()
    await expect(
      fetchWithDittoHeaders((uid) => `/users/${uid}`, {
        method: "POST",
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(auth.currentUser.getIdToken).not.toHaveBeenCalled()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("settles a stalled token wait and never posts after the token arrives late", async () => {
    mockFetch.mockClear()
    let finishToken!: (token: string) => void
    auth.currentUser = {
      uid: "user-stalled-token",
      email: null,
      getIdToken: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            finishToken = resolve
          })
      ),
    }
    const controller = new AbortController()
    const request = fetchWithDittoHeaders(
      (uid) => `/api/v5/users/${uid}/connector-threads/thread/messages`,
      { method: "POST", signal: controller.signal }
    ).then(
      () => "sent",
      () => "aborted"
    )
    await vi.waitFor(() =>
      expect(auth.currentUser?.getIdToken).toHaveBeenCalled()
    )
    controller.abort(new DOMException("Send timed out", "TimeoutError"))
    const outcome = await Promise.race([
      request,
      new Promise<string>((resolve) =>
        setTimeout(() => resolve("still pending"), 0)
      ),
    ])
    finishToken("late-token")
    await request
    expect(outcome).toBe("aborted")
    expect(mockFetch).not.toHaveBeenCalled()
  })
})

describe("fetchWithDittoHeaders", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.currentUser = null
    setupAuthCallback(null)
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // --------------------------------------------------------------------------
  // Standard Headers
  // --------------------------------------------------------------------------

  describe("standard headers", () => {
    it("should always include X-Device-ID header", async () => {
      await fetchWithDittoHeaders("https://api.heyditto.ai/endpoint")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("X-Device-ID")).toBe("test-device-id-12345")
    })

    it("should always include X-App-Version header", async () => {
      await fetchWithDittoHeaders("https://api.heyditto.ai/endpoint")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("X-App-Version")).toBe("1.0.0-test")
    })

    it("should always include X-Platform header", async () => {
      await fetchWithDittoHeaders("https://api.heyditto.ai/endpoint")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("X-Platform")).toBe("web")
    })

    it("should include all three standard headers in every request", async () => {
      await fetchWithDittoHeaders("https://api.heyditto.ai/endpoint")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("X-Device-ID")).toBeTruthy()
      expect(callHeaders.get("X-App-Version")).toBeTruthy()
      expect(callHeaders.get("X-Platform")).toBeTruthy()
    })
  })

  // --------------------------------------------------------------------------
  // Authenticated Requests (String URL)
  // --------------------------------------------------------------------------

  describe("authenticated requests with string URL", () => {
    it("should include auth headers when user is logged in", async () => {
      auth.currentUser = {
        uid: "user-123",
        email: "auth@test.com",
        getIdToken: vi.fn().mockResolvedValue("token-abc"),
      }

      await fetchWithDittoHeaders("https://api.heyditto.ai/data")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("Authorization")).toBe("Bearer token-abc")
      // DITTO-2772: the backend identifies the account from the token; the
      // address is never sent as a header (it was logged on every request).
      expect(callHeaders.get("X-Email")).toBeNull()
    })

    it("should not include auth headers when user is not logged in", async () => {
      auth.currentUser = null

      await fetchWithDittoHeaders("https://api.heyditto.ai/public")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("Authorization")).toBeNull()
      expect(callHeaders.get("X-Email")).toBeNull()
    })

    it("should not send X-Email when user has no email", async () => {
      auth.currentUser = {
        uid: "user-no-email",
        email: null,
        getIdToken: vi.fn().mockResolvedValue("token-xyz"),
      }

      await fetchWithDittoHeaders("https://api.heyditto.ai/data")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("Authorization")).toBe("Bearer token-xyz")
      expect(callHeaders.get("X-Email")).toBeNull()
    })

    it.each([
      "https://attacker.example/api/v5/consent-profile/x",
      "https://api.heyditto.ai.attacker.example/data",
      "https://storage.googleapis.com/bucket/object?X-Goog-Signature=1",
    ])("does not send credentials to %s", async (url) => {
      auth.currentUser = {
        uid: "user-123",
        email: "auth@test.com",
        getIdToken: vi.fn().mockResolvedValue("token-abc"),
      }

      await fetchWithDittoHeaders(url)

      expect(mockFetch).toHaveBeenCalledWith(url, expect.any(Object))
      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("Authorization")).toBeNull()
      expect(callHeaders.get("X-Email")).toBeNull()
      expect(auth.currentUser.getIdToken).not.toHaveBeenCalled()
    })

    it.each([
      "https://staging-api.heyditto.ai/data",
      "https://be-42-api.heyditto.ai/data",
    ])("sends credentials to Ditto API host %s", async (url) => {
      auth.currentUser = {
        uid: "user-123",
        email: "auth@test.com",
        getIdToken: vi.fn().mockResolvedValue("token-abc"),
      }

      await fetchWithDittoHeaders(url)

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("Authorization")).toBe("Bearer token-abc")
    })

    it("should pass the string URL directly to fetch", async () => {
      await fetchWithDittoHeaders("https://api.heyditto.ai/specific-path")

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.heyditto.ai/specific-path",
        expect.any(Object)
      )
    })
  })

  // --------------------------------------------------------------------------
  // Locked memory subjects
  // --------------------------------------------------------------------------

  describe("subject unlock header", () => {
    const unlockToken = "dsu_" + "a".repeat(64)
    const inAMinute = () => new Date(Date.now() + 60_000).toISOString()

    afterEach(() => clearSubjectUnlock())

    it("sends the unlock token to Ditto with the unlocking account", async () => {
      auth.currentUser = {
        uid: "user-123",
        email: "auth@test.com",
        getIdToken: vi.fn().mockResolvedValue("token-abc"),
      }
      setSubjectUnlock(unlockToken, inAMinute(), "user-123")

      await fetchWithDittoHeaders("https://api.heyditto.ai/data")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("X-Ditto-Subject-Unlock")).toBe(unlockToken)
    })

    it("never sends it for another account, a foreign host, or after locking", async () => {
      auth.currentUser = {
        uid: "user-other",
        email: "auth@test.com",
        getIdToken: vi.fn().mockResolvedValue("token-abc"),
      }
      setSubjectUnlock(unlockToken, inAMinute(), "user-123")
      await fetchWithDittoHeaders("https://api.heyditto.ai/data")
      expect(
        (mockFetch.mock.calls[0][1].headers as Headers).get(
          "X-Ditto-Subject-Unlock"
        )
      ).toBeNull()

      auth.currentUser.uid = "user-123"
      await fetchWithDittoHeaders("https://attacker.example/data")
      expect(
        (mockFetch.mock.calls[1][1].headers as Headers).get(
          "X-Ditto-Subject-Unlock"
        )
      ).toBeNull()

      clearSubjectUnlock()
      await fetchWithDittoHeaders("https://api.heyditto.ai/data")
      expect(
        (mockFetch.mock.calls[2][1].headers as Headers).get(
          "X-Ditto-Subject-Unlock"
        )
      ).toBeNull()
    })
  })

  // --------------------------------------------------------------------------
  // Authenticated Requests (URL Builder Function)
  // --------------------------------------------------------------------------

  describe("authenticated requests with URL builder function", () => {
    it("should resolve URL builder with user UID and prepend BASE_URL", async () => {
      auth.currentUser = {
        uid: "user-789",
        email: "builder@test.com",
        getIdToken: vi.fn().mockResolvedValue("token-builder"),
      }

      const urlBuilder = (userId: string) => `/api/v2/users/${userId}/data`
      await fetchWithDittoHeaders(urlBuilder)

      expect(mockFetch).toHaveBeenCalledWith(
        "http://localhost:3400/api/v2/users/user-789/data",
        expect.any(Object)
      )
    })

    it("should include auth headers when using URL builder", async () => {
      auth.currentUser = {
        uid: "user-auth",
        email: "func@test.com",
        getIdToken: vi.fn().mockResolvedValue("token-func"),
      }

      await fetchWithDittoHeaders((uid: string) => `/api/users/${uid}`)

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("Authorization")).toBe("Bearer token-func")
      expect(callHeaders.get("X-Email")).toBeNull()
    })

    it("should return 401 response when user is not logged in and URL is a builder", async () => {
      auth.currentUser = null

      const response = await fetchWithDittoHeaders(
        (uid: string) => `/api/users/${uid}`
      )

      expect(response.status).toBe(401)
      const body = await response.json()
      expect(body).toEqual({ error: "User not logged in" })
    })

    it("requires an authenticated actor before any company billing request reaches fetch", async () => {
      auth.currentUser = null
      setupAuthCallback(null)
      const response = await fetchWithDittoHeaders(
        resourceSubscriptionURL("org/one")
      )
      expect(response.status).toBe(401)
      await expect(getResourceSubscription("org/one")).rejects.toBeInstanceOf(
        AuthRequiredError
      )
      expect(mockFetch).not.toHaveBeenCalled()
    })
    it("blocks signed-out spend-control and seat mutations before network access", async () => {
      await expect(
        updateOrgSpendControls("org/one", { memberLimits: [] })
      ).rejects.toBeInstanceOf(AuthRequiredError)
      await expect(
        assignOrgSeat("org/one", "member/two", true)
      ).rejects.toBeInstanceOf(AuthRequiredError)
      expect(mockFetch).not.toHaveBeenCalled()
    })
    it("keeps encoded company and member paths for authenticated seat mutations", async () => {
      auth.currentUser = {
        uid: "actor",
        email: "actor@test.com",
        getIdToken: vi.fn().mockResolvedValue("actor-token"),
      }
      await assignOrgSeat("org/one", "member/two", true)
      expect(mockFetch).toHaveBeenCalledWith(
        "http://localhost:3400/api/v5/companies/org%2Fone/billing/subscription/seats/member%2Ftwo",
        expect.objectContaining({ method: "PUT" })
      )
      expect(mockFetch.mock.calls[0][1].headers.get("Authorization")).toBe(
        "Bearer actor-token"
      )
    })
    it("should not call fetch when URL builder is used and user is not logged in", async () => {
      auth.currentUser = null

      await fetchWithDittoHeaders((uid: string) => `/api/users/${uid}`)

      expect(mockFetch).not.toHaveBeenCalled()
    })

    it("should return response with Content-Type header on 401", async () => {
      auth.currentUser = null

      const response = await fetchWithDittoHeaders(
        (uid: string) => `/api/users/${uid}`
      )

      expect(response.headers.get("Content-Type")).toBe("application/json")
    })
  })

  // --------------------------------------------------------------------------
  // Request Options Forwarding
  // --------------------------------------------------------------------------

  describe("request options forwarding", () => {
    it("should forward method option to fetch", async () => {
      await fetchWithDittoHeaders("https://api.heyditto.ai/data", {
        method: "POST",
      })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ method: "POST" })
      )
    })

    it("should forward body option to fetch", async () => {
      const body = JSON.stringify({ key: "value" })
      await fetchWithDittoHeaders("https://api.heyditto.ai/data", {
        method: "POST",
        body,
      })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ body })
      )
    })

    it("should merge provided headers with standard headers", async () => {
      await fetchWithDittoHeaders("https://api.heyditto.ai/data", {
        headers: { "Content-Type": "application/json", "X-Custom": "value" },
      })

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      // Standard headers should be present (set via .set() which overwrites)
      expect(callHeaders.get("X-Device-ID")).toBe("test-device-id-12345")
      // Custom headers from options should be preserved
      expect(callHeaders.get("X-Custom")).toBe("value")
    })

    it("should forward signal option for request cancellation", async () => {
      const controller = new AbortController()
      await fetchWithDittoHeaders("https://api.heyditto.ai/data", {
        signal: controller.signal,
      })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ signal: controller.signal })
      )
    })

    it("should use default empty options when none provided", async () => {
      await fetchWithDittoHeaders("https://api.heyditto.ai/data")

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.heyditto.ai/data",
        expect.objectContaining({ headers: expect.any(Headers) })
      )
    })
  })

  // --------------------------------------------------------------------------
  // Edge Cases
  // --------------------------------------------------------------------------

  describe("edge cases", () => {
    it("should handle getIdToken failure by throwing", async () => {
      auth.currentUser = {
        uid: "user-fail",
        email: "fail@test.com",
        getIdToken: vi
          .fn()
          .mockRejectedValue(new Error("Token refresh failed")),
      }

      await expect(
        fetchWithDittoHeaders("https://api.heyditto.ai/data")
      ).rejects.toThrow("Token refresh failed")
    })

    it("should handle URL builder with query parameters", async () => {
      auth.currentUser = {
        uid: "user-complex",
        email: "complex@test.com",
        getIdToken: vi.fn().mockResolvedValue("token-complex"),
      }

      const urlBuilder = (userId: string) =>
        `/api/v3/users/${userId}/conversations?limit=50&offset=0`
      await fetchWithDittoHeaders(urlBuilder)

      expect(mockFetch).toHaveBeenCalledWith(
        "http://localhost:3400/api/v3/users/user-complex/conversations?limit=50&offset=0",
        expect.any(Object)
      )
    })

    it("should handle getIdToken failure with URL builder by throwing", async () => {
      auth.currentUser = {
        uid: "user-fail-builder",
        email: "fail@test.com",
        getIdToken: vi.fn().mockRejectedValue(new Error("Token expired")),
      }

      await expect(
        fetchWithDittoHeaders((uid: string) => `/api/users/${uid}`)
      ).rejects.toThrow("Token expired")
    })
  })
})

// ============================================================================
// Tests: reacting to a revoked session
// ============================================================================

describe("revoked session detection", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.currentUser = {
      uid: "user-401",
      email: "user@test.com",
      getIdToken: vi.fn().mockResolvedValue("stale-token"),
    }
    setupAuthCallback(auth.currentUser)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("asks Firebase whether the session survived when the API answers 401", async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 401 }))

    await fetchWithDittoHeaders("https://api.heyditto.ai/data")

    expect(revalidateCredential).toHaveBeenCalledOnce()
    expect(revalidateCredential.mock.calls[0][0]).toBe(auth.currentUser)
  })

  it("never replays the request, so a 401 cannot run a mutation twice", async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 401 }))

    const response = await fetchWithDittoHeaders(
      "https://api.heyditto.ai/data",
      {
        method: "POST",
      }
    )

    expect(mockFetch).toHaveBeenCalledOnce()
    expect(response.status).toBe(401)
  })

  it("leaves a successful request alone", async () => {
    mockFetch.mockResolvedValue(new Response("{}", { status: 200 }))

    await fetchWithDittoHeaders("https://api.heyditto.ai/data")

    expect(revalidateCredential).not.toHaveBeenCalled()
  })

  it("revalidates after a 401 to a URL-builder request", async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 401 }))

    await fetchWithDittoHeaders((uid) => `/api/v2/users/${uid}`)

    expect(revalidateCredential).toHaveBeenCalledOnce()
  })

  it("ignores a 401 from a host that never saw the user's token", async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 401 }))

    await fetchWithDittoHeaders("https://cors-enabled.example.com/private")

    const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
    expect(callHeaders.get("Authorization")).toBeNull()
    expect(revalidateCredential).not.toHaveBeenCalled()
  })

  it("has nobody to revalidate when signed out", async () => {
    auth.currentUser = null
    setupAuthCallback(null)
    mockFetch.mockResolvedValue(new Response(null, { status: 401 }))

    await fetchWithDittoHeaders("https://api.heyditto.ai/data")

    expect(revalidateCredential).not.toHaveBeenCalled()
  })
})
