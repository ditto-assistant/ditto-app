import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { updateUserName } from "./updateUserName"
import { UserSchema } from "./getUser"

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

function makeUserResponse() {
  return {
    balance: 100,
    email: "test@example.com",
    firstName: "Updated",
    lastName: "Name",
    subscriptionStatus: "active" as const,
    cancelAtPeriodEnd: false,
    planTier: 1,
    preferences: {
      preferredModels: {
        mainModel: "gpt-4o",
        programmerModel: "claude-3-opus",
        imageModel: "dall-e-3",
        imageModelSize: "1024x1024",
      },
      theme: "dark" as const,
      tools: {
        imageGeneration: true,
        googleSearch: true,
        readLinks: true,
      },
    },
  }
}

// ============================================================================
// API Function Tests
// ============================================================================

describe("updateUserName", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the result from fetchDittoAPI", async () => {
    const user = makeUserResponse()
    mockFetchDittoAPI.mockResolvedValue({ ok: user })

    const result = await updateUserName({
      firstName: "John",
      lastName: "Doe",
    })
    expect(result).toEqual({ ok: user })
  })

  it("calls fetchDittoAPI with correct URL builder", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUserResponse() })

    await updateUserName({ firstName: "John", lastName: "Doe" })

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const [urlBuilder] = mockFetchDittoAPI.mock.calls[0]
    expect(typeof urlBuilder).toBe("function")
    expect(urlBuilder("user123")).toBe("/api/v2/users/user123/name")
  })

  it("builds URL with different user IDs", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUserResponse() })

    await updateUserName({ firstName: "Jane", lastName: "Smith" })

    const [urlBuilder] = mockFetchDittoAPI.mock.calls[0]
    expect(urlBuilder("alice")).toBe("/api/v2/users/alice/name")
    expect(urlBuilder("bob")).toBe("/api/v2/users/bob/name")
  })

  it("passes UserSchema as the validation schema", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUserResponse() })

    await updateUserName({ firstName: "John", lastName: "Doe" })

    const [, schema] = mockFetchDittoAPI.mock.calls[0]
    expect(schema).toBe(UserSchema)
  })

  it("uses PATCH method", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUserResponse() })

    await updateUserName({ firstName: "John", lastName: "Doe" })

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.method).toBe("PATCH")
  })

  it("sends firstName and lastName in body", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUserResponse() })

    await updateUserName({ firstName: "John", lastName: "Doe" })

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ firstName: "John", lastName: "Doe" })
  })

  it("sends different name values", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUserResponse() })

    await updateUserName({ firstName: "Jane", lastName: "Smith" })

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ firstName: "Jane", lastName: "Smith" })
  })

  it("preserves the exact name data object as body", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUserResponse() })
    const nameData = { firstName: "John", lastName: "Doe" }

    await updateUserName(nameData)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toBe(nameData)
  })

  it("returns error result from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

    const result = await updateUserName({
      firstName: "John",
      lastName: "Doe",
    })
    expect(result).toEqual({ err: "Network error" })
  })

  it("returns 401 error from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "User not logged in" })

    const result = await updateUserName({
      firstName: "John",
      lastName: "Doe",
    })
    expect(result).toEqual({ err: "User not logged in" })
  })

  it("handles names with unicode characters", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUserResponse() })

    await updateUserName({ firstName: "José", lastName: "García" })

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ firstName: "José", lastName: "García" })
  })

  it("forwards expectedUserID when provided", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUserResponse() })

    await updateUserName(
      { firstName: "Peyton", lastName: "Spencer" },
      { expectedUserID: "user-123" }
    )

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options).toEqual({
      method: "PATCH",
      body: { firstName: "Peyton", lastName: "Spencer" },
      expectedUserID: "user-123",
    })
  })

  it("defaults omitted lastName to empty string for first-name-only updates", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUserResponse() })

    await updateUserName({ firstName: "Peyton" })

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ firstName: "Peyton", lastName: "" })
  })
})
