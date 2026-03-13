import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createUser } from "./createUser"
import type { CreateUserRequest } from "./createUser"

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

function makeCreateUserRequest(
  overrides: Partial<CreateUserRequest> = {}
): CreateUserRequest {
  return {
    userID: "user-abc-123",
    email: "test@example.com",
    firstName: "John",
    lastName: "Doe",
    ...overrides,
  }
}

// ============================================================================
// API Function Tests
// ============================================================================

describe("createUser", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    const result = await createUser(makeCreateUserRequest())
    expect(result).toEqual({ ok: undefined })
  })

  it("calls fetchDittoAPI with correct URL", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await createUser(makeCreateUserRequest())

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const [url] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v2/users")
  })

  it("uses a string URL, not a function URL builder", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await createUser(makeCreateUserRequest())

    const [url] = mockFetchDittoAPI.mock.calls[0]
    expect(typeof url).toBe("string")
  })

  it("passes z.void() as the validation schema", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await createUser(makeCreateUserRequest())

    const [, schema] = mockFetchDittoAPI.mock.calls[0]
    expect(schema).toBeDefined()
    // z.void() should accept undefined
    expect(schema.parse(undefined)).toBeUndefined()
  })

  it("uses POST method", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await createUser(makeCreateUserRequest())

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.method).toBe("POST")
  })

  it("sends the full user data in body", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    const req = makeCreateUserRequest()

    await createUser(req)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual(req)
  })

  it("sends body with all required fields", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await createUser(makeCreateUserRequest())

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toHaveProperty("userID", "user-abc-123")
    expect(options.body).toHaveProperty("email", "test@example.com")
    expect(options.body).toHaveProperty("firstName", "John")
    expect(options.body).toHaveProperty("lastName", "Doe")
  })

  it("sends different user data", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })

    await createUser(
      makeCreateUserRequest({
        userID: "user-xyz",
        email: "jane@example.com",
        firstName: "Jane",
        lastName: "Smith",
      })
    )

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({
      userID: "user-xyz",
      email: "jane@example.com",
      firstName: "Jane",
      lastName: "Smith",
    })
  })

  it("preserves the exact request object as body", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    const req = makeCreateUserRequest()

    await createUser(req)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toBe(req)
  })

  it("returns error result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

    const result = await createUser(makeCreateUserRequest())
    expect(result).toEqual({ err: "Network error" })
  })

  it("returns 401 error from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "User not logged in" })

    const result = await createUser(makeCreateUserRequest())
    expect(result).toEqual({ err: "User not logged in" })
  })
})
