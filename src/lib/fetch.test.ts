import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// ============================================================================
// Mock Setup — vi.hoisted() ensures these are available when vi.mock factories run
// ============================================================================

type MockUser = {
  uid: string
  email: string | null
  getIdToken: ReturnType<typeof vi.fn>
}

const { auth, mockFetch } = vi.hoisted(() => {
  const auth = {
    currentUser: null as MockUser | null,
    onAuthStateChanged: vi.fn(),
    app: { name: "[DEFAULT]" },
  }
  const mockFetch = vi.fn()
  return { auth, mockFetch }
})

vi.mock("./deviceId", () => ({
  getDeviceID: vi.fn(() => "test-device-id-12345"),
  APP_VERSION: "1.0.0-test",
}))

vi.mock("./platform", () => ({
  getPlatformString: vi.fn(() => "web"),
}))

vi.mock("@/lib/firebase", () => ({ auth, getActiveAuth: () => auth }))

// Replace global fetch with our mock
globalThis.fetch = mockFetch as unknown as typeof fetch

import { fetchWithDittoHeaders, waitForAuthReady } from "./fetch"
import { accountSuspension, clearAccountSuspension } from "./accountSuspension"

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
    clearAccountSuspension()
  })

  afterEach(() => {
    clearAccountSuspension()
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

describe("fetchWithDittoHeaders", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.currentUser = null
    setupAuthCallback(null)
    clearAccountSuspension()
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    )
  })

  afterEach(() => {
    clearAccountSuspension()
    vi.restoreAllMocks()
  })

  it("reports a structured account suspension without consuming the response", async () => {
    mockFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "account_suspended",
            message: "Your account has been suspended",
            reason: "Security review required",
            supportEmail: "support@heyditto.ai",
          },
        }),
        { status: 423, headers: { "Content-Type": "application/json" } }
      )
    )

    const response = await fetchWithDittoHeaders("https://api.test.com/data")

    expect(accountSuspension()).toEqual({
      reason: "Security review required",
      supportEmail: "support@heyditto.ai",
    })
    expect(await response.json()).toMatchObject({
      error: { code: "account_suspended" },
    })
  })

  it("leaves unrelated 423 responses on the normal error path", async () => {
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "resource_locked" } }), {
        status: 423,
        headers: { "Content-Type": "application/json" },
      })
    )

    await fetchWithDittoHeaders("https://api.test.com/data")

    expect(accountSuspension()).toBeNull()
  })

  // --------------------------------------------------------------------------
  // Standard Headers
  // --------------------------------------------------------------------------

  describe("standard headers", () => {
    it("should always include X-Device-ID header", async () => {
      await fetchWithDittoHeaders("https://api.test.com/endpoint")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("X-Device-ID")).toBe("test-device-id-12345")
    })

    it("should always include X-App-Version header", async () => {
      await fetchWithDittoHeaders("https://api.test.com/endpoint")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("X-App-Version")).toBe("1.0.0-test")
    })

    it("should always include X-Platform header", async () => {
      await fetchWithDittoHeaders("https://api.test.com/endpoint")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("X-Platform")).toBe("web")
    })

    it("should include all three standard headers in every request", async () => {
      await fetchWithDittoHeaders("https://api.test.com/endpoint")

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

      await fetchWithDittoHeaders("https://api.test.com/data")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("Authorization")).toBe("Bearer token-abc")
      expect(callHeaders.get("X-Email")).toBe("auth@test.com")
    })

    it("should not include auth headers when user is not logged in", async () => {
      auth.currentUser = null

      await fetchWithDittoHeaders("https://api.test.com/public")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("Authorization")).toBeNull()
      expect(callHeaders.get("X-Email")).toBeNull()
    })

    it("should set empty X-Email when user has no email", async () => {
      auth.currentUser = {
        uid: "user-no-email",
        email: null,
        getIdToken: vi.fn().mockResolvedValue("token-xyz"),
      }

      await fetchWithDittoHeaders("https://api.test.com/data")

      const callHeaders = mockFetch.mock.calls[0][1].headers as Headers
      expect(callHeaders.get("X-Email")).toBe("")
    })

    it("should pass the string URL directly to fetch", async () => {
      await fetchWithDittoHeaders("https://api.test.com/specific-path")

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.test.com/specific-path",
        expect.any(Object)
      )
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
      expect(callHeaders.get("X-Email")).toBe("func@test.com")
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
      await fetchWithDittoHeaders("https://api.test.com/data", {
        method: "POST",
      })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ method: "POST" })
      )
    })

    it("should forward body option to fetch", async () => {
      const body = JSON.stringify({ key: "value" })
      await fetchWithDittoHeaders("https://api.test.com/data", {
        method: "POST",
        body,
      })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ body })
      )
    })

    it("should merge provided headers with standard headers", async () => {
      await fetchWithDittoHeaders("https://api.test.com/data", {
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
      await fetchWithDittoHeaders("https://api.test.com/data", {
        signal: controller.signal,
      })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ signal: controller.signal })
      )
    })

    it("should use default empty options when none provided", async () => {
      await fetchWithDittoHeaders("https://api.test.com/data")

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.test.com/data",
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
        fetchWithDittoHeaders("https://api.test.com/data")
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
