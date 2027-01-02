import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "./fetchDittoAPI"
import {
  AuthRequiredError,
  DittoBackendError,
  DittoHTTPError,
  ErrorPaymentRequired,
  getErrorCode,
  getErrorStatus,
  ProblemDetailError,
  ResponseValidationError,
} from "@/types/errors"

// ============================================================================
// Mock Setup
// ============================================================================

// Mock fetchWithDittoHeaders from ./fetch module
const mockFetchWithDittoHeaders = vi.fn()
const mockFetchForUser = vi.fn()
const mockWaitForAuthReady = vi.fn()
vi.mock("./fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) =>
    mockFetchWithDittoHeaders(...args),
  fetchWithDittoHeadersForUser: (...args: unknown[]) =>
    mockFetchForUser(...args),
  waitForAuthReady: () => mockWaitForAuthReady(),
}))

// BASE_URL is mocked globally in test-setup.ts as "http://localhost:3400"

// ============================================================================
// Test Schemas
// ============================================================================

const UserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().email(),
})

const SimpleSchema = z.object({
  message: z.string(),
})

const NumberSchema = z.object({
  count: z.number(),
})

// ============================================================================
// Helpers
// ============================================================================

/** Create a mock Response object */
function mockResponse(
  body: unknown,
  init: { status?: number; ok?: boolean; headers?: Record<string, string> } = {}
): Response {
  const status = init.status ?? 200
  const ok = init.ok ?? (status >= 200 && status < 300)
  const bodyStr = typeof body === "string" ? body : JSON.stringify(body)

  return {
    status,
    ok,
    headers: new Headers(init.headers),
    json: vi.fn().mockResolvedValue(typeof body === "string" ? body : body),
    text: vi.fn().mockResolvedValue(bodyStr),
    clone: vi.fn(),
  } as unknown as Response
}

/** Create a mock Response that fails on .text() */
function mockResponseWithTextError(status: number): Response {
  return {
    status,
    ok: false,
    headers: new Headers(),
    json: vi.fn().mockRejectedValue(new Error("no json")),
    text: vi.fn().mockRejectedValue(new Error("text read failed")),
    clone: vi.fn(),
  } as unknown as Response
}

function expectErrorResult(
  result: { err?: Error },
  options: {
    type?: new (...args: never[]) => Error
    message: string
    status?: number
  }
) {
  expect(result.err).toBeDefined()
  expect(result.err?.message).toBe(options.message)
  if (options.type) {
    expect(result.err).toBeInstanceOf(options.type)
  }
  if (options.status !== undefined) {
    expect(result.err).toHaveProperty("status", options.status)
  }
}

// ============================================================================
// Tests: fetchDittoAPI
// ============================================================================

describe("fetchDittoAPI", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("does not dispatch a stale account-scoped request with a different principal", async () => {
    mockWaitForAuthReady.mockResolvedValue({ uid: "new-account" })
    const result = await fetchDittoAPI(
      "/api/v3/users/old-account/chat-sidebar",
      SimpleSchema,
      {
        expectedUserID: "old-account",
      }
    )
    expect(result.err?.name).toBe("AbortError")
    expect(mockFetchWithDittoHeaders).not.toHaveBeenCalled()
    expect(mockFetchForUser).not.toHaveBeenCalled()
  })

  it("pins an account-scoped request to the matching principal", async () => {
    const principal = { uid: "old-account" }
    mockWaitForAuthReady.mockResolvedValue(principal)
    mockFetchForUser.mockResolvedValue(mockResponse({ message: "ok" }))
    const result = await fetchDittoAPI(
      "/api/v3/users/old-account/chat-sidebar",
      SimpleSchema,
      {
        expectedUserID: "old-account",
      }
    )
    expect(result.ok).toEqual({ message: "ok" })
    expect(mockFetchForUser).toHaveBeenCalledWith(
      principal,
      expect.any(String),
      expect.any(Object)
    )
    expect(mockFetchWithDittoHeaders).not.toHaveBeenCalled()
  })

  it("does not dispatch if cancelled while waiting for the scoped principal", async () => {
    let finishAuth!: (value: { uid: string }) => void
    mockWaitForAuthReady.mockReturnValue(
      new Promise((resolve) => {
        finishAuth = resolve
      })
    )
    const controller = new AbortController()
    const request = fetchDittoAPI(
      "/api/v3/users/old-account/chat-sidebar",
      SimpleSchema,
      {
        expectedUserID: "old-account",
        signal: controller.signal,
      }
    )
    const reason = new Error("Cancelled")
    reason.name = "AbortError"
    controller.abort(reason)
    expect((await request).err).toBe(reason)
    finishAuth({ uid: "old-account" })
    await Promise.resolve()
    expect(mockFetchForUser).not.toHaveBeenCalled()
    expect(mockFetchWithDittoHeaders).not.toHaveBeenCalled()
  })

  // --------------------------------------------------------------------------
  // URL Resolution
  // --------------------------------------------------------------------------

  describe("URL resolution", () => {
    it("should prepend BASE_URL to relative path strings", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("/api/v2/test", SimpleSchema)

      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        "http://localhost:3400/api/v2/test",
        expect.any(Object)
      )
    })

    it("should use absolute URLs as-is without prepending BASE_URL", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("https://custom-api.example.com/data", SimpleSchema)

      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        "https://custom-api.example.com/data",
        expect.any(Object)
      )
    })

    it("should handle http:// URLs as absolute", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("http://other-service:8080/health", SimpleSchema)

      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        "http://other-service:8080/health",
        expect.any(Object)
      )
    })

    it("should pass URL builder functions directly to fetchWithDittoHeaders", async () => {
      const urlBuilder = (userId: string) => `/api/v2/users/${userId}`
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI(urlBuilder, SimpleSchema)

      // When URL is a function, it's passed directly (fetchWithDittoHeaders resolves it)
      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        urlBuilder,
        expect.any(Object)
      )
    })

    it("should handle empty relative paths", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("", SimpleSchema)

      // Empty string doesn't start with "http", so BASE_URL is prepended
      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        "http://localhost:3400",
        expect.any(Object)
      )
    })
  })

  // --------------------------------------------------------------------------
  // HTTP Methods
  // --------------------------------------------------------------------------

  describe("HTTP methods", () => {
    it("should default to GET method", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("/api/test", SimpleSchema)

      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ method: "GET" })
      )
    })

    it.each(["POST", "PUT", "PATCH", "DELETE"] as const)(
      "should use %s method when specified",
      async (method) => {
        mockFetchWithDittoHeaders.mockResolvedValue(
          mockResponse({ message: "ok" })
        )

        await fetchDittoAPI("/api/test", SimpleSchema, { method })

        expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ method })
        )
      }
    )
  })

  // --------------------------------------------------------------------------
  // Headers
  // --------------------------------------------------------------------------

  describe("headers", () => {
    it("should always include Content-Type: application/json", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("/api/test", SimpleSchema)

      const callArgs = mockFetchWithDittoHeaders.mock.calls[0][1]
      expect(callArgs.headers).toEqual(
        expect.objectContaining({ "Content-Type": "application/json" })
      )
    })

    it("should merge additional headers with defaults", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("/api/test", SimpleSchema, {
        headers: { "X-Custom": "value" },
      })

      const callArgs = mockFetchWithDittoHeaders.mock.calls[0][1]
      expect(callArgs.headers).toEqual({
        "Content-Type": "application/json",
        "X-Custom": "value",
      })
    })

    it("should allow custom headers to override Content-Type", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("/api/test", SimpleSchema, {
        headers: { "Content-Type": "text/plain" },
      })

      const callArgs = mockFetchWithDittoHeaders.mock.calls[0][1]
      expect(callArgs.headers["Content-Type"]).toBe("text/plain")
    })
  })

  // --------------------------------------------------------------------------
  // Request Body
  // --------------------------------------------------------------------------

  describe("request body", () => {
    it("should JSON.stringify the body when provided", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      const body = { name: "test", value: 42 }
      await fetchDittoAPI("/api/test", SimpleSchema, {
        method: "POST",
        body,
      })

      const callArgs = mockFetchWithDittoHeaders.mock.calls[0][1]
      expect(callArgs.body).toBe(JSON.stringify(body))
    })

    it("should not include body when not provided", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("/api/test", SimpleSchema)

      const callArgs = mockFetchWithDittoHeaders.mock.calls[0][1]
      expect(callArgs.body).toBeUndefined()
    })

    it("should handle empty object body", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("/api/test", SimpleSchema, {
        method: "POST",
        body: {},
      })

      const callArgs = mockFetchWithDittoHeaders.mock.calls[0][1]
      expect(callArgs.body).toBe("{}")
    })

    it("should handle nested object body", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      const body = { user: { name: "test" }, tags: ["a", "b"] }
      await fetchDittoAPI("/api/test", SimpleSchema, {
        method: "POST",
        body,
      })

      const callArgs = mockFetchWithDittoHeaders.mock.calls[0][1]
      expect(callArgs.body).toBe(JSON.stringify(body))
    })

    it("should handle null body as no body", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPI("/api/test", SimpleSchema, {
        method: "POST",
        body: null,
      })

      const callArgs = mockFetchWithDittoHeaders.mock.calls[0][1]
      // null is falsy, so body should be undefined
      expect(callArgs.body).toBeUndefined()
    })
  })

  // --------------------------------------------------------------------------
  // Successful Responses
  // --------------------------------------------------------------------------

  describe("successful responses", () => {
    it("should return ok with parsed data on valid response", async () => {
      const userData = { id: "123", name: "Alice", email: "alice@test.com" }
      mockFetchWithDittoHeaders.mockResolvedValue(mockResponse(userData))

      const result = await fetchDittoAPI("/api/users/123", UserSchema)

      expect(result).toEqual({ ok: userData })
    })

    it("should validate response data against schema", async () => {
      const validData = { count: 42 }
      mockFetchWithDittoHeaders.mockResolvedValue(mockResponse(validData))

      const result = await fetchDittoAPI("/api/count", NumberSchema)

      expect(result).toEqual({ ok: { count: 42 } })
    })

    it("should handle 204 No Content responses", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("", { status: 204 })
      )

      const result = await fetchDittoAPI("/api/delete", SimpleSchema, {
        method: "DELETE",
      })

      expect(result).toEqual({ ok: undefined })
    })

    it("should handle content-length: 0 responses", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("", {
          status: 201,
          headers: { "content-length": "0" },
        })
      )

      const result = await fetchDittoAPI("/api/v2/users", z.void(), {
        method: "POST",
        body: { userID: "u1", email: "a@b.com" },
      })

      expect(result).toEqual({ ok: undefined })
    })

    it("should handle 201 Created with empty body (no content-length header)", async () => {
      // Simulate backend returning 201 with truly empty body and no
      // content-length header (e.g. Go's w.WriteHeader(201) with no Write).
      const emptyResponse = {
        status: 201,
        ok: true,
        headers: new Headers(),
        json: vi
          .fn()
          .mockRejectedValue(new SyntaxError("Unexpected end of JSON input")),
        text: vi.fn().mockResolvedValue(""),
        clone: vi.fn(),
      } as unknown as Response

      mockFetchWithDittoHeaders.mockResolvedValue(emptyResponse)

      const result = await fetchDittoAPI("/api/v2/users", z.void(), {
        method: "POST",
        body: { userID: "u1", email: "a@b.com" },
      })

      expect(result).toEqual({ ok: undefined })
    })

    it("should handle whitespace-only body as empty response", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("   \n\t  ", {
          status: 201,
          headers: { "content-type": "application/json" },
        })
      )

      const result = await fetchDittoAPI("/api/v2/users", z.void(), {
        method: "POST",
        body: { userID: "u1", email: "a@b.com" },
      })

      expect(result).toEqual({ ok: undefined })
    })

    it("should handle 200 with simple schema", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "hello world" })
      )

      const result = await fetchDittoAPI("/api/greeting", SimpleSchema)

      expect(result).toEqual({ ok: { message: "hello world" } })
    })
  })

  // --------------------------------------------------------------------------
  // Error Responses (HTTP Status Codes)
  // --------------------------------------------------------------------------

  describe("error responses", () => {
    it("should return error for 401 Unauthorized", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ error: "unauthorized" }, { status: 401, ok: false })
      )

      const result = await fetchDittoAPI("/api/protected", SimpleSchema)

      expectErrorResult(result, {
        type: AuthRequiredError,
        message: "User not logged in",
        status: 401,
      })
    })

    it("should return payment required error for 402", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ error: "payment required" }, { status: 402, ok: false })
      )

      const result = await fetchDittoAPI("/api/premium", SimpleSchema)

      expect(result.err).toBe(ErrorPaymentRequired)
      expectErrorResult(result, {
        type: DittoBackendError,
        message: "Payment Required. Please check your account balance.",
        status: 402,
      })
    })

    it("should return error with status and text for 400 Bad Request", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("Invalid parameters", { status: 400, ok: false })
      )

      const result = await fetchDittoAPI("/api/test", SimpleSchema)

      expectErrorResult(result, {
        type: DittoHTTPError,
        message: "HTTP 400: Invalid parameters",
        status: 400,
      })
    })

    it("should return error with status and text for 403 Forbidden", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("Access denied", { status: 403, ok: false })
      )

      const result = await fetchDittoAPI("/api/admin", SimpleSchema)

      expectErrorResult(result, {
        type: DittoHTTPError,
        message: "HTTP 403: Access denied",
        status: 403,
      })
    })

    it("should return error with status and text for 404 Not Found", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("Resource not found", { status: 404, ok: false })
      )

      const result = await fetchDittoAPI("/api/missing", SimpleSchema)

      expectErrorResult(result, {
        type: DittoHTTPError,
        message: "HTTP 404: Resource not found",
        status: 404,
      })
    })

    it("should return error with status and text for 500 Internal Server Error", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("Internal server error", { status: 500, ok: false })
      )

      const result = await fetchDittoAPI("/api/broken", SimpleSchema)

      expectErrorResult(result, {
        type: DittoHTTPError,
        message: "HTTP 500: Internal server error",
        status: 500,
      })
    })

    it("should return error with status and text for 503 Service Unavailable", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("Service temporarily unavailable", {
          status: 503,
          ok: false,
        })
      )

      const result = await fetchDittoAPI("/api/maintenance", SimpleSchema)

      expectErrorResult(result, {
        type: DittoHTTPError,
        message: "HTTP 503: Service temporarily unavailable",
        status: 503,
      })
    })

    it("should handle error response when .text() fails", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponseWithTextError(500)
      )

      const result = await fetchDittoAPI("/api/broken", SimpleSchema)

      expectErrorResult(result, {
        type: DittoHTTPError,
        message: "HTTP 500: Unknown error",
        status: 500,
      })
    })

    it.each(["<head><script>private token</script>", "not JSON"])(
      "turns a successful malformed body into an actionable error",
      async (body) => {
        mockFetchWithDittoHeaders.mockResolvedValue(mockResponse(body))
        const result = await fetchDittoAPI("/api/action", SimpleSchema)
        expect(result.err).toBeInstanceOf(ResponseValidationError)
        expect(result.err?.message).toContain("current server")
        expect(result.err?.message).not.toContain(body)
      }
    )

    it("should handle HTML error responses", async () => {
      const htmlError = "<html><body><h1>502 Bad Gateway</h1></body></html>"
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse(htmlError, { status: 502, ok: false })
      )

      const result = await fetchDittoAPI("/api/test", SimpleSchema)

      expectErrorResult(result, {
        type: DittoHTTPError,
        message:
          "HTTP 502: The service is temporarily unavailable. Please try again shortly.",
        status: 502,
      })
    })

    it.each([
      [400, "workflow_decision_invalid"],
      [409, "workflow_decision_changed"],
    ] as const)(
      "preserves a bare %s error code for decision reconciliation",
      async (status, code) => {
        mockFetchWithDittoHeaders.mockResolvedValue(
          mockResponse(
            { code },
            {
              status,
              ok: false,
              headers: {
                "content-type": "application/json",
                "Request-Id": "decision-error-ref",
              },
            }
          )
        )
        const result = await fetchDittoAPI("/api/decision", SimpleSchema)
        expect(getErrorStatus(result.err)).toBe(status)
        expect(getErrorCode(result.err)).toBe(code)
        expect(result.err).toHaveProperty("referenceId", "decision-error-ref")
      }
    )

    it("should preserve structured backend errors", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse(
          {
            status: 429,
            message: "rate limit exceeded - 24 hours between assessments",
          },
          {
            status: 429,
            ok: false,
            headers: { "content-type": "application/json" },
          }
        )
      )

      const result = await fetchDittoAPI("/api/personality", SimpleSchema)

      expectErrorResult(result, {
        type: DittoBackendError,
        message: "HTTP 429: rate limit exceeded - 24 hours between assessments",
        status: 429,
      })
    })

    it("should preserve problem detail responses", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse(
          {
            type: "https://heyditto.ai/problems/region-blocked",
            title: "Region Blocked",
            status: 451,
            detail:
              "Ditto is not available in your region due to regulatory restrictions.",
            country: "IR",
          },
          {
            status: 451,
            ok: false,
            headers: { "content-type": "application/problem+json" },
          }
        )
      )

      const result = await fetchDittoAPI("/api/v4/region/status", SimpleSchema)

      expect(result.err).toBeInstanceOf(ProblemDetailError)
      expect(result.err?.message).toBe(
        "Ditto is not available in your region due to regulatory restrictions."
      )
      expect(result.err).toHaveProperty("status", 451)
    })
  })

  // --------------------------------------------------------------------------
  // Zod Validation
  // --------------------------------------------------------------------------

  describe("Zod validation", () => {
    it("should return error when response doesn't match schema", async () => {
      // Return data that doesn't match UserSchema
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ invalid: "data" })
      )

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/users/123", UserSchema)

      expect(result.err).toBeDefined()
      expect(result.err).toBeInstanceOf(ResponseValidationError)
      expect(result.err?.message).toContain(
        "this version of the app doesn't understand"
      )
      expect(consoleSpy).toHaveBeenCalledWith(
        "[fetchDittoAPI] Response validation failed",
        expect.objectContaining({
          path: "http://localhost:3400/api/users/123",
          issues: expect.arrayContaining([
            expect.objectContaining({
              path: "id",
              code: "invalid_type",
            }),
          ]),
        })
      )
    })

    it("should return error when response has wrong types", async () => {
      // id should be string, not number
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ id: 123, name: "Alice", email: "alice@test.com" })
      )

      vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/users/123", UserSchema)

      expect(result.err).toBeDefined()
      expect(result.err?.message).toContain(
        "this version of the app doesn't understand"
      )
    })

    it("should return error when response has missing required fields", async () => {
      // Missing 'email' field
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ id: "123", name: "Alice" })
      )

      vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/users/123", UserSchema)

      expect(result.err).toBeDefined()
      expect(result.err?.message).toContain(
        "this version of the app doesn't understand"
      )
    })

    it("should return error for invalid email format in schema", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ id: "123", name: "Alice", email: "not-an-email" })
      )

      vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/users/123", UserSchema)

      expect(result.err).toBeDefined()
      expect(result.err?.message).toContain(
        "this version of the app doesn't understand"
      )
    })

    it("should pass valid data through Zod schema unchanged", async () => {
      const userData = { id: "123", name: "Alice", email: "alice@test.com" }
      mockFetchWithDittoHeaders.mockResolvedValue(mockResponse(userData))

      const result = await fetchDittoAPI("/api/users/123", UserSchema)

      expect(result).toEqual({ ok: userData })
    })

    it("should strip extra fields with Zod strict schema", async () => {
      const StrictSchema = z
        .object({
          id: z.string(),
        })
        .strict()

      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ id: "123", extraField: "should fail" })
      )

      vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/test", StrictSchema)

      // Strict schema should fail on extra fields
      expect(result.err).toBeDefined()
      expect(result.err?.message).toContain(
        "this version of the app doesn't understand"
      )
    })

    it("should accept extra fields with standard (non-strict) schema", async () => {
      const LooseSchema = z.object({
        id: z.string(),
      })

      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ id: "123", extraField: "ignored" })
      )

      const result = await fetchDittoAPI("/api/test", LooseSchema)

      expect(result).toEqual({ ok: { id: "123" } })
    })
  })

  // --------------------------------------------------------------------------
  // Network Errors & Exceptions
  // --------------------------------------------------------------------------

  describe("network errors and exceptions", () => {
    it("should handle network errors (fetch throws)", async () => {
      mockFetchWithDittoHeaders.mockRejectedValue(
        new TypeError("Failed to fetch")
      )

      vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/test", SimpleSchema)

      expectErrorResult(result, {
        type: TypeError,
        message: "Failed to fetch",
      })
    })

    it("should handle abort errors", async () => {
      const abortError = new Error("The operation was aborted")
      abortError.name = "AbortError"
      mockFetchWithDittoHeaders.mockRejectedValue(abortError)

      vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/slow", SimpleSchema)

      expectErrorResult(result, {
        message: "The operation was aborted",
      })
    })

    it("should handle non-Error exceptions", async () => {
      mockFetchWithDittoHeaders.mockRejectedValue("string error")

      vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/test", SimpleSchema)

      expectErrorResult(result, { message: "Unknown error occurred" })
    })

    it("should handle null exception", async () => {
      mockFetchWithDittoHeaders.mockRejectedValue(null)

      vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/test", SimpleSchema)

      expectErrorResult(result, { message: "Unknown error occurred" })
    })

    it("should handle undefined exception", async () => {
      mockFetchWithDittoHeaders.mockRejectedValue(undefined)

      vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/test", SimpleSchema)

      expectErrorResult(result, { message: "Unknown error occurred" })
    })

    it("should handle JSON parse errors from response", async () => {
      const badResponse = {
        status: 200,
        ok: true,
        headers: new Headers(),
        json: vi.fn().mockRejectedValue(new SyntaxError("Unexpected token")),
        text: vi.fn().mockResolvedValue("not json"),
        clone: vi.fn(),
      } as unknown as Response

      mockFetchWithDittoHeaders.mockResolvedValue(badResponse)

      vi.spyOn(console, "error").mockImplementation(() => {})
      const result = await fetchDittoAPI("/api/test", SimpleSchema)

      expect(result.err).toBeDefined()
      expect(result.err).toBeInstanceOf(ResponseValidationError)
      expect(result.err?.message).toContain("current server")
    })
  })

  // --------------------------------------------------------------------------
  // Console Error Logging
  // --------------------------------------------------------------------------

  describe("error logging", () => {
    it("should log Zod validation errors with path and issue summaries", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ invalid: true })
      )

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {})

      await fetchDittoAPI("/api/v2/users/123", UserSchema)

      expect(consoleSpy).toHaveBeenCalledWith(
        "[fetchDittoAPI] Response validation failed",
        expect.objectContaining({
          path: "http://localhost:3400/api/v2/users/123",
          issues: expect.arrayContaining([
            expect.objectContaining({
              path: "id",
              code: "invalid_type",
              message: expect.any(String),
            }),
            expect.objectContaining({
              path: "name",
              code: "invalid_type",
              message: expect.any(String),
            }),
            expect.objectContaining({
              path: "email",
              code: "invalid_type",
              message: expect.any(String),
            }),
          ]),
        })
      )
    })

    it("should log network errors", async () => {
      const error = new Error("Connection refused")
      mockFetchWithDittoHeaders.mockRejectedValue(error)

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {})

      await fetchDittoAPI("/api/test", SimpleSchema)

      expect(consoleSpy).toHaveBeenCalledWith("[fetchDittoAPI] Error:", error)
    })
  })

  // --------------------------------------------------------------------------
  // Result Type Narrowing
  // --------------------------------------------------------------------------

  describe("Result type narrowing", () => {
    it("should return result with ok property on success", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "test" })
      )

      const result = await fetchDittoAPI("/api/test", SimpleSchema)

      expect("ok" in result).toBe(true)
      expect("err" in result && result.err).toBeFalsy()
    })

    it("should return result with err property on error", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("error", { status: 401, ok: false })
      )

      const result = await fetchDittoAPI("/api/test", SimpleSchema)

      expect(result.err).toBeDefined()
    })
  })

  // --------------------------------------------------------------------------
  // Integration-style: Full Request Flow
  // --------------------------------------------------------------------------

  describe("full request flow", () => {
    it("should make a complete GET request with relative URL", async () => {
      const responseData = { id: "u1", name: "Bob", email: "bob@test.com" }
      mockFetchWithDittoHeaders.mockResolvedValue(mockResponse(responseData))

      const result = await fetchDittoAPI("/api/v2/users/u1", UserSchema)

      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        "http://localhost:3400/api/v2/users/u1",
        {
          method: "GET",
          headers: { "Content-Type": "application/json" },
          body: undefined,
        }
      )
      expect(result).toEqual({ ok: responseData })
    })

    it("should make a complete POST request with body", async () => {
      const requestBody = { name: "New User", email: "new@test.com" }
      const responseData = { id: "u2", ...requestBody }
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse(responseData, { status: 200 })
      )

      // Use a schema that matches the response
      const CreateUserSchema = z.object({
        id: z.string(),
        name: z.string(),
        email: z.string().email(),
      })

      const result = await fetchDittoAPI("/api/v2/users", CreateUserSchema, {
        method: "POST",
        body: requestBody,
      })

      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        "http://localhost:3400/api/v2/users",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody),
        }
      )
      expect(result).toEqual({ ok: responseData })
    })

    it("should make a DELETE request returning 204 No Content", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("", { status: 204 })
      )

      const VoidSchema = z.void()
      const result = await fetchDittoAPI("/api/v2/users/u1", VoidSchema, {
        method: "DELETE",
      })

      expect(result).toEqual({ ok: undefined })
    })
  })
})

// ============================================================================
// Tests: fetchDittoAPIOrThrow
// ============================================================================

describe("fetchDittoAPIOrThrow", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe("successful responses", () => {
    it("should return data directly on success", async () => {
      const data = { message: "hello" }
      mockFetchWithDittoHeaders.mockResolvedValue(mockResponse(data))

      const result = await fetchDittoAPIOrThrow("/api/test", SimpleSchema)

      expect(result).toEqual({ message: "hello" })
    })

    it("should return parsed data from Zod schema", async () => {
      const userData = { id: "123", name: "Alice", email: "alice@test.com" }
      mockFetchWithDittoHeaders.mockResolvedValue(mockResponse(userData))

      const result = await fetchDittoAPIOrThrow("/api/users/123", UserSchema)

      expect(result).toEqual(userData)
    })

    it("should return undefined for 204 No Content", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("", { status: 204 })
      )

      const result = await fetchDittoAPIOrThrow("/api/test", SimpleSchema, {
        method: "DELETE",
      })

      expect(result).toBeUndefined()
    })
  })

  describe("error throwing", () => {
    it("should throw on 401 Unauthorized", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("", { status: 401, ok: false })
      )

      await expect(
        fetchDittoAPIOrThrow("/api/protected", SimpleSchema)
      ).rejects.toThrow("User not logged in")
    })

    it("should throw on 402 Payment Required", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("", { status: 402, ok: false })
      )

      await expect(
        fetchDittoAPIOrThrow("/api/premium", SimpleSchema)
      ).rejects.toThrow("Payment Required. Please check your account balance.")
    })

    it("should throw on 500 Server Error", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse("Internal error", { status: 500, ok: false })
      )

      await expect(
        fetchDittoAPIOrThrow("/api/broken", SimpleSchema)
      ).rejects.toThrow("HTTP 500: Internal error")
    })

    it("should throw on network error", async () => {
      mockFetchWithDittoHeaders.mockRejectedValue(new Error("Network down"))

      vi.spyOn(console, "error").mockImplementation(() => {})

      await expect(
        fetchDittoAPIOrThrow("/api/test", SimpleSchema)
      ).rejects.toThrow("Network down")
    })

    it("should throw on Zod validation failure", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ wrong: "shape" })
      )

      vi.spyOn(console, "error").mockImplementation(() => {})

      await expect(
        fetchDittoAPIOrThrow("/api/users/123", UserSchema)
      ).rejects.toThrow("this version of the app doesn't understand")
    })
  })

  describe("options forwarding", () => {
    it("should forward method to fetchDittoAPI", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "created" })
      )

      await fetchDittoAPIOrThrow("/api/test", SimpleSchema, {
        method: "POST",
      })

      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ method: "POST" })
      )
    })

    it("should forward body to fetchDittoAPI", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      const body = { key: "value" }
      await fetchDittoAPIOrThrow("/api/test", SimpleSchema, {
        method: "POST",
        body,
      })

      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ body: JSON.stringify(body) })
      )
    })

    it("should forward custom headers to fetchDittoAPI", async () => {
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPIOrThrow("/api/test", SimpleSchema, {
        headers: { "X-Custom": "header" },
      })

      const callArgs = mockFetchWithDittoHeaders.mock.calls[0][1]
      expect(callArgs.headers).toEqual(
        expect.objectContaining({ "X-Custom": "header" })
      )
    })

    it("should forward URL builder function", async () => {
      const urlBuilder = (userId: string) => `/api/v2/users/${userId}`
      mockFetchWithDittoHeaders.mockResolvedValue(
        mockResponse({ message: "ok" })
      )

      await fetchDittoAPIOrThrow(urlBuilder, SimpleSchema)

      expect(mockFetchWithDittoHeaders).toHaveBeenCalledWith(
        urlBuilder,
        expect.any(Object)
      )
    })
  })
})

describe("legacy password boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockWaitForAuthReady.mockResolvedValue({ uid: "one" })
  })
  it("sends only public KDF settings in the enrollment passphrase slot", async () => {
    const url = "/api/v6/sovereign/enroll"
    const argon = { kind: "argon2id", t: 3, m: 65536, p: 2 }
    for (const passphrase of [
      argon,
      { kind: "pbkdf2-sha256", iterations: 600000 },
    ]) {
      const body = {
        kdfParams: { v: 1, passphrase },
        wrappedPassphrase: "synthetic-envelope",
      }
      mockFetchWithDittoHeaders.mockResolvedValueOnce(
        mockResponse({ message: "ok" })
      )
      const result = await fetchDittoAPI(url, SimpleSchema, {
        method: "POST",
        body,
      })
      expect(result.err).toBeUndefined()
      expect(mockFetchWithDittoHeaders.mock.calls.at(-1)?.[1]?.body).toBe(
        JSON.stringify(body)
      )
    }
    for (const body of [
      { kdfParams: { v: 1, passphrase: "synthetic" } },
      { kdfParams: { v: 1, passphrase: { ...argon, extra: "synthetic" } } },
      {
        kdfParams: { v: 1, passphrase: argon },
        nested: { recoveryCode: "synthetic" },
      },
      { kdfParams: { v: 1, passphrase: argon }, passphrase: "synthetic" },
    ]) {
      expect(
        (await fetchDittoAPI(url, SimpleSchema, { method: "POST", body })).err
      ).toBeDefined()
    }
    expect(mockFetchWithDittoHeaders).toHaveBeenCalledTimes(2)
    expect(mockFetchForUser).not.toHaveBeenCalled()
  })
  it.each([
    "/api/v5/secrets/logins",
    "/api/v5/secrets/automations/bind",
    "/api/v5/graphs/sample/encryption/enable",
    "/api/v2/users/one/automations/sample/event-triggers",
  ])("also stops password uploads from %s", async (url) => {
    mockFetchForUser.mockResolvedValueOnce(
      mockResponse({ legacyPasswordAllowed: false })
    )
    expect(
      (
        await fetchDittoAPI(url, SimpleSchema, {
          method: "POST",
          body: { passphrase: "synthetic" },
        })
      ).err
    ).toBeDefined()
    expect(mockFetchForUser).toHaveBeenCalledTimes(1)
    expect(mockFetchForUser.mock.calls[0][2].body).toBeUndefined()
    expect(mockFetchWithDittoHeaders).not.toHaveBeenCalled()
  })
  it.each(["passphrase", "newPassphrase", "currentPassphrase", "recoveryCode"])(
    "never dispatches %s without affirmative live permission",
    async (field) => {
      for (const policy of [
        { legacyPasswordAllowed: false },
        {},
        { legacyPasswordAllowed: "true" },
      ]) {
        mockFetchForUser.mockClear()
        mockFetchForUser.mockResolvedValueOnce(mockResponse(policy))
        const result = await fetchDittoAPI("/api/v5/secrets", SimpleSchema, {
          method: "POST",
          body: { [field]: "synthetic-only" },
        })
        expect(result.err).toBeDefined()
        expect(mockFetchForUser).toHaveBeenCalledTimes(1)
        expect(mockFetchForUser.mock.calls[0][2]).toMatchObject({
          method: "GET",
          cache: "no-store",
        })
        expect(JSON.stringify(mockFetchForUser.mock.calls)).not.toContain(
          "synthetic-only"
        )
        expect(mockFetchWithDittoHeaders).not.toHaveBeenCalled()
      }
    }
  )
  it("denies a malformed policy and cancels a pending identity recheck", async () => {
    const controller = new AbortController()
    const submit = () =>
      fetchDittoAPI("/api/v5/secrets", SimpleSchema, {
        method: "POST",
        body: { passphrase: "synthetic" },
        signal: controller.signal,
      })
    mockFetchForUser.mockResolvedValueOnce(mockResponseWithTextError(200))
    expect((await submit()).err?.message).toContain(
      "Legacy password access unavailable"
    )
    mockFetchForUser.mockResolvedValueOnce(
      mockResponse({ legacyPasswordAllowed: true })
    )
    mockWaitForAuthReady
      .mockResolvedValueOnce({ uid: "one" })
      .mockImplementationOnce(() => {
        controller.abort()
        return new Promise(() => {})
      })
    expect((await submit()).err?.name).toBe("AbortError")
    expect(mockFetchForUser).toHaveBeenCalledTimes(2)
  })
  it("allows a legacy account but stops if the account changes during the check", async () => {
    const submit = () =>
      fetchDittoAPI("/api/v5/secrets", SimpleSchema, {
        method: "POST",
        body: { passphrase: "synthetic" },
      })
    mockFetchForUser
      .mockResolvedValueOnce(mockResponse({ legacyPasswordAllowed: true }))
      .mockResolvedValueOnce(mockResponse({ message: "ok" }))
    expect((await submit()).ok?.message).toBe("ok")
    mockWaitForAuthReady
      .mockResolvedValueOnce({ uid: "one" })
      .mockResolvedValueOnce({ uid: "two" })
    mockFetchForUser.mockResolvedValueOnce(
      mockResponse({ legacyPasswordAllowed: true })
    )
    expect((await submit()).err).toBeDefined()
    expect(mockFetchForUser).toHaveBeenCalledTimes(3)
  })
  it("blocks serialized vault fields outside legacy routes, even with a legacy session", async () => {
    for (const url of [
      "/api/v5/sovereign/enroll",
      "/api/v5/secrets/../elsewhere",
      "/api/v5/secrets/..",
      "/api/v5/secrets/..?x",
      "/api/v5/secrets/.\t.",
      "/api/v5/secrets/.#x",
      "/api/v5/secrets/%2e%2e",
      "https://example.invalid/api/v5/secrets",
      () => "/api/v5/secrets",
    ]) {
      const result = await fetchDittoAPI(url, SimpleSchema, {
        method: "POST",
        body: { toJSON: () => ({ nested: { passphrase: "synthetic" } }) },
      })
      expect(result.err).toBeDefined()
    }
    const form = new FormData()
    form.set("recoveryCode", "synthetic")
    expect(
      (
        await fetchDittoAPI("/api/v5/secrets", SimpleSchema, {
          method: "POST",
          body: form,
        })
      ).err
    ).toBeDefined()
    expect(mockFetchForUser).not.toHaveBeenCalled()
    expect(mockFetchWithDittoHeaders).not.toHaveBeenCalled()
  })
})

describe("an account that is named as nobody", () => {
  it("is refused, never read as whoever is signed in", async () => {
    mockFetchWithDittoHeaders.mockClear()
    mockFetchForUser.mockClear()
    for (const url of ["/api/x", () => "/api/x"]) {
      const result = await fetchDittoAPI(url, SimpleSchema, { user: null })
      expect(result.err?.name).toBe("AbortError")
    }
    expect(mockFetchWithDittoHeaders).not.toHaveBeenCalled()
    expect(mockFetchForUser).not.toHaveBeenCalled()
  })
})
