import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"

// ============================================================================
// Mock Setup
// ============================================================================

const mockWaitForAuthReady = vi.fn()

vi.mock("@/lib/fetch", () => ({
  waitForAuthReady: (...args: unknown[]) => mockWaitForAuthReady(...args),
}))

// ============================================================================
// Imports (after mocks)
// ============================================================================

import { getToken } from "./auth"

// ============================================================================
// Helpers
// ============================================================================

function createMockUser(
  overrides: {
    uid?: string
    email?: string | null
    getIdToken?: () => Promise<string>
  } = {}
) {
  return {
    uid: overrides.uid ?? "user-123",
    email: overrides.email !== undefined ? overrides.email : "test@example.com",
    getIdToken:
      overrides.getIdToken ?? vi.fn().mockResolvedValue("mock-token-abc"),
  }
}

// ============================================================================
// Tests
// ============================================================================

describe("getToken", () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // --------------------------------------------------------------------------
  // Success cases
  // --------------------------------------------------------------------------

  describe("when user is authenticated", () => {
    it("should return token, userID, and email on success", async () => {
      const mockUser = createMockUser()
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result).toEqual({
        ok: {
          token: "mock-token-abc",
          userID: "user-123",
          email: "test@example.com",
        },
      })
    })

    it("should not have err property on success", async () => {
      const mockUser = createMockUser()
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.ok).toBeDefined()
      expect(result.err).toBeUndefined()
    })

    it("should call waitForAuthReady exactly once", async () => {
      const mockUser = createMockUser()
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      await getToken()

      expect(mockWaitForAuthReady).toHaveBeenCalledTimes(1)
      expect(mockWaitForAuthReady).toHaveBeenCalledWith()
    })

    it("should call getIdToken on the user object", async () => {
      const getIdToken = vi.fn().mockResolvedValue("fresh-token")
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(getIdToken).toHaveBeenCalledTimes(1)
      expect(result.ok?.token).toBe("fresh-token")
    })

    it("uses a supplied immutable principal without reading ambient auth", async () => {
      const principal = createMockUser({
        uid: "captured-user",
        getIdToken: vi.fn().mockResolvedValue("captured-token"),
      })

      const result = await getToken(principal as unknown as User)

      expect(mockWaitForAuthReady).not.toHaveBeenCalled()
      expect(result.ok).toMatchObject({
        token: "captured-token",
        userID: "captured-user",
      })
    })

    it("should return the correct userID from user.uid", async () => {
      const mockUser = createMockUser({ uid: "special-uid-456" })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.ok?.userID).toBe("special-uid-456")
    })

    it("should handle null email", async () => {
      const mockUser = createMockUser({ email: null })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.ok).toEqual({
        token: "mock-token-abc",
        userID: "user-123",
        email: null,
      })
    })

    it("should handle empty string email", async () => {
      const mockUser = createMockUser({ email: "" })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.ok?.email).toBe("")
    })

    it("should return the actual token from getIdToken", async () => {
      const getIdToken = vi
        .fn()
        .mockResolvedValue("eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.long-token")
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.ok?.token).toBe(
        "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.long-token"
      )
    })
  })

  // --------------------------------------------------------------------------
  // User not logged in
  // --------------------------------------------------------------------------

  describe("when user is not logged in", () => {
    it("should return error when waitForAuthReady resolves to null", async () => {
      mockWaitForAuthReady.mockResolvedValue(null)

      const result = await getToken()

      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe("User not logged in")
    })

    it("should not have ok property when user is null", async () => {
      mockWaitForAuthReady.mockResolvedValue(null)

      const result = await getToken()

      expect(result.ok).toBeUndefined()
      expect(result.err).toBeDefined()
    })

    it("should return error when waitForAuthReady resolves to undefined", async () => {
      mockWaitForAuthReady.mockResolvedValue(undefined)

      const result = await getToken()

      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe("User not logged in")
    })
  })

  // --------------------------------------------------------------------------
  // getIdToken failure cases
  // --------------------------------------------------------------------------

  describe("when getIdToken throws", () => {
    it("should return error when getIdToken throws an Error", async () => {
      const getIdToken = vi
        .fn()
        .mockRejectedValue(new Error("Token refresh failed"))
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe("Token refresh failed")
      expect(result.ok).toBeUndefined()
    })

    it("should wrap non-Error throws in an Error object", async () => {
      const getIdToken = vi.fn().mockRejectedValue("string error")
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe("string error")
    })

    it("should wrap numeric throw in an Error", async () => {
      const getIdToken = vi.fn().mockRejectedValue(42)
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe("42")
    })

    it("should wrap null throw in an Error", async () => {
      const getIdToken = vi.fn().mockRejectedValue(null)
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe("null")
    })

    it("should wrap undefined throw in an Error", async () => {
      const getIdToken = vi.fn().mockRejectedValue(undefined)
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe("undefined")
    })

    it("should wrap object throw in an Error", async () => {
      const getIdToken = vi
        .fn()
        .mockRejectedValue({ code: "auth/network-error" })
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe("[object Object]")
    })

    it("should preserve Error subclass instances", async () => {
      const typeError = new TypeError("Invalid token format")
      const getIdToken = vi.fn().mockRejectedValue(typeError)
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.err).toBe(typeError)
      expect(result.err).toBeInstanceOf(TypeError)
      expect(result.err?.message).toBe("Invalid token format")
    })

    it("should preserve RangeError instances", async () => {
      const rangeError = new RangeError("Out of range")
      const getIdToken = vi.fn().mockRejectedValue(rangeError)
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.err).toBe(rangeError)
      expect(result.err).toBeInstanceOf(RangeError)
    })
  })

  // --------------------------------------------------------------------------
  // Return type structure
  // --------------------------------------------------------------------------

  describe("return type structure", () => {
    it("should return only ok on success (no err key)", async () => {
      const mockUser = createMockUser()
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(Object.keys(result)).toEqual(["ok"])
    })

    it("should return only err on auth failure (no ok key)", async () => {
      mockWaitForAuthReady.mockResolvedValue(null)

      const result = await getToken()

      expect(Object.keys(result)).toEqual(["err"])
    })

    it("should return only err on token failure (no ok key)", async () => {
      const getIdToken = vi.fn().mockRejectedValue(new Error("fail"))
      const mockUser = createMockUser({ getIdToken })
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(Object.keys(result)).toEqual(["err"])
    })

    it("ok should contain token, userID, and email fields", async () => {
      const mockUser = createMockUser()
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      const result = await getToken()

      expect(result.ok).toHaveProperty("token")
      expect(result.ok).toHaveProperty("userID")
      expect(result.ok).toHaveProperty("email")
      expect(Object.keys(result.ok!)).toEqual(["token", "userID", "email"])
    })
  })

  // --------------------------------------------------------------------------
  // Sequential calls
  // --------------------------------------------------------------------------

  describe("sequential calls", () => {
    it("should call waitForAuthReady each time getToken is called", async () => {
      const mockUser = createMockUser()
      mockWaitForAuthReady.mockResolvedValue(mockUser)

      await getToken()
      await getToken()
      await getToken()

      expect(mockWaitForAuthReady).toHaveBeenCalledTimes(3)
    })

    it("should reflect changed user state between calls", async () => {
      const user1 = createMockUser({ uid: "user-1", email: "user1@test.com" })
      const user2 = createMockUser({ uid: "user-2", email: "user2@test.com" })

      mockWaitForAuthReady.mockResolvedValueOnce(user1)
      mockWaitForAuthReady.mockResolvedValueOnce(user2)

      const result1 = await getToken()
      const result2 = await getToken()

      expect(result1.ok?.userID).toBe("user-1")
      expect(result1.ok?.email).toBe("user1@test.com")
      expect(result2.ok?.userID).toBe("user-2")
      expect(result2.ok?.email).toBe("user2@test.com")
    })

    it("should handle transitioning from logged in to logged out", async () => {
      const mockUser = createMockUser()
      mockWaitForAuthReady.mockResolvedValueOnce(mockUser)
      mockWaitForAuthReady.mockResolvedValueOnce(null)

      const result1 = await getToken()
      const result2 = await getToken()

      expect(result1.ok).toBeDefined()
      expect(result2.err?.message).toBe("User not logged in")
    })

    it("should handle transitioning from logged out to logged in", async () => {
      const mockUser = createMockUser()
      mockWaitForAuthReady.mockResolvedValueOnce(null)
      mockWaitForAuthReady.mockResolvedValueOnce(mockUser)

      const result1 = await getToken()
      const result2 = await getToken()

      expect(result1.err?.message).toBe("User not logged in")
      expect(result2.ok).toBeDefined()
    })
  })

  // --------------------------------------------------------------------------
  // Cancellation
  // --------------------------------------------------------------------------

  describe("when the caller aborts", () => {
    it("reports the abort instead of a token that arrives afterwards", async () => {
      let resolveToken!: (token: string) => void
      const mockUser = createMockUser({
        getIdToken: () =>
          new Promise<string>((resolve) => (resolveToken = resolve)),
      })
      const controller = new AbortController()
      const pending = getToken(mockUser as unknown as User, controller.signal)
      await Promise.resolve()
      const reason = new DOMException("cancelled", "AbortError")
      controller.abort(reason)
      resolveToken("late-token")
      const result = await pending
      expect(result.ok).toBeUndefined()
      expect(result.err).toBe(reason)
    })

    it("reports the abort while still waiting for auth to be ready", async () => {
      let settleAuth!: (user: null) => void
      mockWaitForAuthReady.mockReturnValue(
        new Promise((resolve) => (settleAuth = resolve))
      )
      const controller = new AbortController()
      const pending = getToken(undefined, controller.signal)
      const reason = new DOMException("cancelled", "AbortError")
      controller.abort(reason)
      settleAuth(null)
      expect((await pending).err).toBe(reason)
    })
  })
})
