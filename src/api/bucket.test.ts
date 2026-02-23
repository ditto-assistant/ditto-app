import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { presignURLV2 } from "./bucket"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPIOrThrow = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

// ============================================================================
// Test Fixtures
// ============================================================================

function makePresignResponse() {
  return {
    presignedURL:
      "https://storage.googleapis.com/bucket/file?X-Goog-Signature=abc",
    expiration: new Date("2026-02-24T00:00:00Z"),
  }
}

// ============================================================================
// API Function Tests
// ============================================================================

describe("presignURLV2", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the result from fetchDittoAPIOrThrow", async () => {
    const response = makePresignResponse()
    mockFetchDittoAPIOrThrow.mockResolvedValue(response)

    const result = await presignURLV2("images/photo.png")
    expect(result).toEqual(response)
  })

  it("calls fetchDittoAPIOrThrow with correct URL builder", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makePresignResponse())

    await presignURLV2("images/photo.png")

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(typeof urlBuilder).toBe("function")
    expect(urlBuilder("user123")).toBe("/api/v2/users/user123/presign-url")
  })

  it("builds URL with different user IDs", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makePresignResponse())

    await presignURLV2("test.png")

    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("alice")).toBe("/api/v2/users/alice/presign-url")
    expect(urlBuilder("bob")).toBe("/api/v2/users/bob/presign-url")
  })

  it("passes a Zod schema as the validation schema", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makePresignResponse())

    await presignURLV2("test.png")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(schema).toBeDefined()
    // Verify the schema has the expected shape by parsing valid data
    const valid = {
      presignedURL: "https://example.com/url",
      expiration: "2026-01-01T00:00:00Z",
    }
    const parsed = schema.parse(valid)
    expect(parsed.presignedURL).toBe("https://example.com/url")
    // expiration should be transformed to a Date
    expect(parsed.expiration).toBeInstanceOf(Date)
  })

  it("schema transforms expiration string to Date", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makePresignResponse())

    await presignURLV2("test.png")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const parsed = schema.parse({
      presignedURL: "https://example.com",
      expiration: "2026-06-15T12:30:00Z",
    })
    expect(parsed.expiration).toBeInstanceOf(Date)
    expect(parsed.expiration.toISOString()).toBe("2026-06-15T12:30:00.000Z")
  })

  it("uses POST method", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makePresignResponse())

    await presignURLV2("images/photo.png")

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.method).toBe("POST")
  })

  it("sends filePath in body", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makePresignResponse())

    await presignURLV2("images/photo.png")

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual({ filePath: "images/photo.png" })
  })

  it("sends different file paths", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makePresignResponse())

    await presignURLV2("documents/report.pdf")

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual({ filePath: "documents/report.pdf" })
  })

  it("sends empty string as filePath", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makePresignResponse())

    await presignURLV2("")

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual({ filePath: "" })
  })

  it("sends filePath with special characters", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makePresignResponse())

    await presignURLV2("path/with spaces/file (1).png")

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual({ filePath: "path/with spaces/file (1).png" })
  })

  it("throws when fetchDittoAPIOrThrow throws", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Network error"))

    await expect(presignURLV2("test.png")).rejects.toThrow("Network error")
  })

  it("throws on 401 error", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("User not logged in"))

    await expect(presignURLV2("test.png")).rejects.toThrow("User not logged in")
  })
})
