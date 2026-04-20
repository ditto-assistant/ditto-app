import { beforeEach, describe, expect, it, vi } from "vitest"
import { SubjectSchema, SubjectSearchResultSchema } from "@/types/common"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPI = vi.fn()
const mockFetchDittoAPIOrThrow = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

// Mock formatTimestamp since ComprehensivePairDetailsItemSchema uses it in .transform()
vi.mock("@/lib/time", () => ({
  formatTimestamp: (ts: string | null) => (ts ? `formatted:${ts}` : ""),
}))

// ============================================================================
// Imports (after mocks)
// ============================================================================

import {
  searchSubjects,
  getTopSubjects,
  getSubjectById,
  patchSubject,
  getComprehensivePairDetails,
} from "./kg"

// ============================================================================
// Helpers
// ============================================================================

/** Extract the URL builder from a mock call and invoke it */
function resolveUrlBuilderAtCall(
  mockFn: ReturnType<typeof vi.fn>,
  callIndex: number,
  userId = "test-user-123"
): string {
  const urlBuilder = mockFn.mock.calls[callIndex][0]
  expect(typeof urlBuilder).toBe("function")
  return urlBuilder(userId)
}

/** Extract the URL builder from the first argument of a mock call and invoke it */
function resolveUrlBuilder(
  mockFn: ReturnType<typeof vi.fn>,
  userId = "test-user-123"
): string {
  return resolveUrlBuilderAtCall(mockFn, 0, userId)
}

// ============================================================================
// Tests: Zod Schemas (SubjectSchema, SubjectSearchResultSchema)
// ============================================================================

describe("SubjectSchema", () => {
  it("should parse a valid subject with all fields", () => {
    const data = {
      id: "subj-1",
      subjectText: "Machine Learning",
      description: "A broad topic about ML",
      isKeySubject: true,
      similarity: 0.95,
      pairCount: 42,
    }
    const result = SubjectSchema.parse(data)
    expect(result).toEqual(data)
  })

  it("should parse a subject with only required fields", () => {
    const data = {
      id: "subj-2",
      subjectText: "TypeScript",
    }
    const result = SubjectSchema.parse(data)
    expect(result.id).toBe("subj-2")
    expect(result.subjectText).toBe("TypeScript")
    expect(result.description).toBeUndefined()
    expect(result.isKeySubject).toBeUndefined()
    expect(result.similarity).toBeUndefined()
    expect(result.pairCount).toBeUndefined()
  })

  it("should accept null description", () => {
    const data = { id: "subj-3", subjectText: "Test", description: null }
    const result = SubjectSchema.parse(data)
    expect(result.description).toBeNull()
  })

  it("should reject missing id", () => {
    const data = { subjectText: "No ID" }
    const result = SubjectSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject missing subjectText", () => {
    const data = { id: "subj-4" }
    const result = SubjectSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject non-string id", () => {
    const data = { id: 123, subjectText: "Test" }
    const result = SubjectSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject non-number similarity", () => {
    const data = { id: "subj-5", subjectText: "Test", similarity: "high" }
    const result = SubjectSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject non-boolean isKeySubject", () => {
    const data = { id: "subj-6", subjectText: "Test", isKeySubject: "yes" }
    const result = SubjectSchema.safeParse(data)
    expect(result.success).toBe(false)
  })
})

describe("SubjectSearchResultSchema", () => {
  it("should parse a valid search result", () => {
    const data = {
      results: [
        { id: "subj-1", subjectText: "ML" },
        { id: "subj-2", subjectText: "AI", similarity: 0.85 },
      ],
      metadata: {
        query: "machine learning",
        topK: 5,
        minSimilarity: 0.1,
      },
    }
    const result = SubjectSearchResultSchema.parse(data)
    expect(result.results).toHaveLength(2)
    expect(result.metadata.query).toBe("machine learning")
  })

  it("should parse empty results array", () => {
    const data = {
      results: [],
      metadata: { query: "nothing", topK: 5, minSimilarity: 0.1 },
    }
    const result = SubjectSearchResultSchema.parse(data)
    expect(result.results).toHaveLength(0)
  })

  it("should reject missing metadata", () => {
    const data = { results: [] }
    const result = SubjectSearchResultSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject missing results", () => {
    const data = { metadata: { query: "test", topK: 5, minSimilarity: 0.1 } }
    const result = SubjectSearchResultSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject invalid subject in results array", () => {
    const data = {
      results: [{ notId: "bad" }],
      metadata: { query: "test", topK: 5, minSimilarity: 0.1 },
    }
    const result = SubjectSearchResultSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject non-number topK", () => {
    const data = {
      results: [],
      metadata: { query: "test", topK: "five", minSimilarity: 0.1 },
    }
    const result = SubjectSearchResultSchema.safeParse(data)
    expect(result.success).toBe(false)
  })
})

// NOTE: PairSubjectSchema is not exported from kg.ts. It is tested indirectly
// via ComprehensivePairDetailsResponseSchema tests below (see "should default
// pairCount to 0 in subjects when not provided" and the subject fields in
// "should transform response from array to map keyed by firestorePairId").

// ============================================================================
// Tests: searchSubjects
// ============================================================================

describe("searchSubjects", () => {
  beforeEach(() => {
    mockFetchDittoAPI.mockReset()
  })

  it("should call fetchDittoAPI with correct URL and schema", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        results: [],
        metadata: { query: "test", topK: 5, minSimilarity: 0.1 },
      },
    })

    await searchSubjects({ query: "machine learning" })

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain("/api/v4/users/test-user-123/kg/subjects/search")
    expect(url).toContain("query=machine+learning")
    expect(url).toContain("topK=5")
    expect(url).toContain("minSimilarity=0.1")
  })

  it("should use default topK=5 and minSimilarity=0.1", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        results: [],
        metadata: { query: "q", topK: 5, minSimilarity: 0.1 },
      },
    })

    await searchSubjects({ query: "test" })

    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain("topK=5")
    expect(url).toContain("minSimilarity=0.1")
  })

  it("should pass custom topK and minSimilarity", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        results: [],
        metadata: { query: "q", topK: 10, minSimilarity: 0.5 },
      },
    })

    await searchSubjects({ query: "test", topK: 10, minSimilarity: 0.5 })

    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain("topK=10")
    expect(url).toContain("minSimilarity=0.5")
  })

  it("should pass SubjectSearchResultSchema as the schema argument", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        results: [],
        metadata: { query: "q", topK: 5, minSimilarity: 0.1 },
      },
    })

    await searchSubjects({ query: "test" })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    expect(schemaArg).toBe(SubjectSearchResultSchema)
  })

  it("should return the result from fetchDittoAPI", async () => {
    const expected = {
      ok: {
        results: [{ id: "s1", subjectText: "ML" }],
        metadata: { query: "ml", topK: 5, minSimilarity: 0.1 },
      },
    }
    mockFetchDittoAPI.mockResolvedValue(expected)

    const result = await searchSubjects({ query: "ml" })
    expect(result).toEqual(expected)
  })

  it("should return error when fetchDittoAPI returns error", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

    const result = await searchSubjects({ query: "test" })
    expect(result).toEqual({ err: "Network error" })
  })

  it("should URL-encode special characters in query", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        results: [],
        metadata: { query: "a&b", topK: 5, minSimilarity: 0.1 },
      },
    })

    await searchSubjects({ query: "a&b" })

    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain("query=a%26b")
  })
})

// ============================================================================
// Tests: getTopSubjects
// ============================================================================

describe("getTopSubjects", () => {
  beforeEach(() => {
    mockFetchDittoAPIOrThrow.mockReset()
  })

  it("should call fetchDittoAPIOrThrow with correct URL and default params", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      results: [],
      metadata: { limit: 15, offset: 0 },
    })

    await getTopSubjects()

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const url = resolveUrlBuilder(mockFetchDittoAPIOrThrow)
    expect(url).toContain("/api/v4/users/test-user-123/kg/subjects/top")
    expect(url).toContain("limit=15")
    expect(url).toContain("offset=0")
  })

  it("should pass custom limit and offset", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      results: [],
      metadata: { limit: 30, offset: 10 },
    })

    await getTopSubjects({ limit: 30, offset: 10 })

    const url = resolveUrlBuilder(mockFetchDittoAPIOrThrow)
    expect(url).toContain("limit=30")
    expect(url).toContain("offset=10")
  })

  it("should use default params when called with empty object", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      results: [],
      metadata: { limit: 15, offset: 0 },
    })

    await getTopSubjects({})

    const url = resolveUrlBuilder(mockFetchDittoAPIOrThrow)
    expect(url).toContain("limit=15")
    expect(url).toContain("offset=0")
  })

  it("should return data from fetchDittoAPIOrThrow", async () => {
    const expected = {
      results: [{ id: "s1", subjectText: "Top subject" }],
      metadata: { limit: 15, offset: 0 },
    }
    mockFetchDittoAPIOrThrow.mockResolvedValue(expected)

    const result = await getTopSubjects()
    expect(result).toEqual(expected)
  })

  it("should propagate errors from fetchDittoAPIOrThrow", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("HTTP 500"))

    await expect(getTopSubjects()).rejects.toThrow("HTTP 500")
  })
})

// ============================================================================
// Tests: getSubjectById
// ============================================================================

describe("getSubjectById", () => {
  beforeEach(() => {
    mockFetchDittoAPI.mockReset()
  })

  it("should call fetchDittoAPI with correct URL containing the subjectId", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { id: "abc-123", subjectText: "Test" },
    })

    await getSubjectById({ subjectId: "abc-123" })

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toBe("/api/v4/users/test-user-123/kg/subjects/abc-123")
  })

  it("should pass SubjectSchema as the schema argument", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { id: "s1", subjectText: "Test" },
    })

    await getSubjectById({ subjectId: "s1" })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    expect(schemaArg).toBe(SubjectSchema)
  })

  it("should return the subject result", async () => {
    const expected = {
      ok: { id: "s1", subjectText: "My Subject", pairCount: 5 },
    }
    mockFetchDittoAPI.mockResolvedValue(expected)

    const result = await getSubjectById({ subjectId: "s1" })
    expect(result).toEqual(expected)
  })

  it("should return error when subject not found", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "HTTP 404: Not found" })

    const result = await getSubjectById({ subjectId: "nonexistent" })
    expect(result).toEqual({ err: "HTTP 404: Not found" })
  })
})

// ============================================================================
// Tests: patchSubject — client-side validation & sanitization
// ============================================================================

describe("patchSubject", () => {
  beforeEach(() => {
    mockFetchDittoAPI.mockReset()
  })

  describe("validation", () => {
    it("should return error when no fields are provided", async () => {
      const result = await patchSubject({
        subjectId: "s1",
        updates: {},
      })
      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe(
        "At least one field (subjectText or description) is required"
      )
      expect(mockFetchDittoAPI).not.toHaveBeenCalled()
    })

    it("should return error when both fields are undefined", async () => {
      const result = await patchSubject({
        subjectId: "s1",
        updates: { subjectText: undefined, description: undefined },
      })
      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe(
        "At least one field (subjectText or description) is required"
      )
      expect(mockFetchDittoAPI).not.toHaveBeenCalled()
    })

    it("should return error when subjectText is empty after sanitization", async () => {
      const result = await patchSubject({
        subjectId: "s1",
        updates: { subjectText: "   " },
      })
      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe(
        "Invalid subject text: must be between 1 and 200 characters after sanitization"
      )
      expect(mockFetchDittoAPI).not.toHaveBeenCalled()
    })

    it("should return error when subjectText is only angle brackets", async () => {
      const result = await patchSubject({
        subjectId: "s1",
        updates: { subjectText: "<>" },
      })
      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe(
        "Invalid subject text: must be between 1 and 200 characters after sanitization"
      )
      expect(mockFetchDittoAPI).not.toHaveBeenCalled()
    })

    it("should return error when subjectText is only control characters", async () => {
      const result = await patchSubject({
        subjectId: "s1",
        updates: { subjectText: "\x00\x01\x02" },
      })
      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe(
        "Invalid subject text: must be between 1 and 200 characters after sanitization"
      )
      expect(mockFetchDittoAPI).not.toHaveBeenCalled()
    })

    it("should return error when description is empty", async () => {
      const result = await patchSubject({
        subjectId: "s1",
        updates: { description: "" },
      })
      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe("Description cannot be empty")
      expect(mockFetchDittoAPI).not.toHaveBeenCalled()
    })

    it("should return error when description is only whitespace", async () => {
      const result = await patchSubject({
        subjectId: "s1",
        updates: { description: "   " },
      })
      expect(result.err).toBeInstanceOf(Error)
      expect(result.err?.message).toBe("Description cannot be empty")
      expect(mockFetchDittoAPI).not.toHaveBeenCalled()
    })
  })

  describe("sanitization", () => {
    it("should trim whitespace from subjectText", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "Hello" },
          message: "ok",
        },
      })

      await patchSubject({
        subjectId: "s1",
        updates: { subjectText: "  Hello  " },
      })

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.body.subjectText).toBe("Hello")
    })

    it("should truncate subjectText to 200 characters", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "x" },
          message: "ok",
        },
      })
      const longText = "a".repeat(300)

      await patchSubject({
        subjectId: "s1",
        updates: { subjectText: longText },
      })

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.body.subjectText.length).toBe(200)
    })

    it("should strip HTML angle brackets from subjectText", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "test" },
          message: "ok",
        },
      })

      await patchSubject({
        subjectId: "s1",
        updates: { subjectText: "Hello <b>world</b>" },
      })

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.body.subjectText).toBe("Hello bworld/b")
    })

    it("should strip control characters from subjectText", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "test" },
          message: "ok",
        },
      })

      await patchSubject({
        subjectId: "s1",
        updates: { subjectText: "Hello\x00World\x1F" },
      })

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.body.subjectText).toBe("HelloWorld")
    })

    it("should truncate description to 1000 characters", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "x" },
          message: "ok",
        },
      })
      const longDesc = "d".repeat(1500)

      await patchSubject({
        subjectId: "s1",
        updates: { description: longDesc },
      })

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.body.description.length).toBe(1000)
    })

    it("should strip HTML angle brackets from description", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "x" },
          message: "ok",
        },
      })

      await patchSubject({
        subjectId: "s1",
        updates: { description: "Safe <img src=x onerror=alert(1)> text" },
      })

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.body.description).not.toContain("<")
      expect(options.body.description).not.toContain(">")
    })

    it("should strip control characters from description", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "x" },
          message: "ok",
        },
      })

      await patchSubject({
        subjectId: "s1",
        updates: { description: "Hello\x00World" },
      })

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.body.description).toBe("HelloWorld")
    })
  })

  describe("API call", () => {
    it("should call fetchDittoAPI with PATCH method and correct URL", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "New Name" },
          message: "ok",
        },
      })

      await patchSubject({
        subjectId: "my-subject-id",
        updates: { subjectText: "New Name" },
      })

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const url = resolveUrlBuilder(mockFetchDittoAPI)
      expect(url).toBe("/api/v4/users/test-user-123/kg/subjects/my-subject-id")

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.method).toBe("PATCH")
    })

    it("should only include subjectText in body when description is not provided", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "Test" },
          message: "ok",
        },
      })

      await patchSubject({
        subjectId: "s1",
        updates: { subjectText: "Test" },
      })

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.body).toEqual({ subjectText: "Test" })
      expect(options.body).not.toHaveProperty("description")
    })

    it("should only include description in body when subjectText is not provided", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "x" },
          message: "ok",
        },
      })

      await patchSubject({
        subjectId: "s1",
        updates: { description: "A new description" },
      })

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.body).toEqual({ description: "A new description" })
      expect(options.body).not.toHaveProperty("subjectText")
    })

    it("should include both fields when both are provided", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "Test" },
          message: "ok",
        },
      })

      await patchSubject({
        subjectId: "s1",
        updates: { subjectText: "Test", description: "Desc" },
      })

      const options = mockFetchDittoAPI.mock.calls[0][2]
      expect(options.body).toEqual({ subjectText: "Test", description: "Desc" })
    })

    it("should return the API response on success", async () => {
      const expected = {
        ok: {
          success: true,
          subject: { id: "s1", subjectText: "Renamed" },
          message: "Subject renamed",
        },
      }
      mockFetchDittoAPI.mockResolvedValue(expected)

      const result = await patchSubject({
        subjectId: "s1",
        updates: { subjectText: "Renamed" },
      })
      expect(result).toEqual(expected)
    })

    it("should return error from fetchDittoAPI", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        err: "HTTP 500: Internal Server Error",
      })

      const result = await patchSubject({
        subjectId: "s1",
        updates: { subjectText: "Test" },
      })
      expect(result).toEqual({ err: "HTTP 500: Internal Server Error" })
    })
  })
})

// ============================================================================
// Tests: getComprehensivePairDetails
// ============================================================================

describe("getComprehensivePairDetails", () => {
  beforeEach(() => {
    mockFetchDittoAPI.mockReset()
  })

  it("should return empty object immediately for empty pairIDs array", async () => {
    const result = await getComprehensivePairDetails({ pairIDs: [] })
    expect(result).toEqual({ ok: {} })
    expect(mockFetchDittoAPI).not.toHaveBeenCalled()
  })

  it("should call fetchDittoAPI once with sorted pair IDs when under the chunk limit", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["c-id", "a-id", "b-id"] })

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain("/api/v4/users/test-user-123/pairs/details")
    expect(url).toContain("pairIds=a-id,b-id,c-id")
  })

  it("should sort pair IDs alphabetically for consistent caching", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["zebra", "apple", "mango"] })

    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain("pairIds=apple,mango,zebra")
  })

  it("should handle a single pair ID", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["only-one"] })

    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain("pairIds=only-one")
  })

  it("should not mutate the original pairIDs array", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })
    const original = ["c", "a", "b"]

    await getComprehensivePairDetails({ pairIDs: original })

    expect(original).toEqual(["c", "a", "b"])
  })

  it("should de-duplicate pair IDs before fetching", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({
      pairIDs: ["pair-2", "pair-1", "pair-2", "pair-1"],
    })

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain("pairIds=pair-1,pair-2")
  })

  it("should split large pair ID lists into concurrent chunked requests", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    const pairIDs = Array.from(
      { length: 51 },
      (_, index) => `pair-${String(index + 1).padStart(2, "0")}`
    )

    await getComprehensivePairDetails({ pairIDs })

    expect(mockFetchDittoAPI).toHaveBeenCalledTimes(2)
    expect(resolveUrlBuilderAtCall(mockFetchDittoAPI, 0)).toContain(
      "pairIds=pair-01,pair-02,pair-03,pair-04,pair-05,pair-06,pair-07,pair-08,pair-09,pair-10,pair-11,pair-12,pair-13,pair-14,pair-15,pair-16,pair-17,pair-18,pair-19,pair-20,pair-21,pair-22,pair-23,pair-24,pair-25,pair-26,pair-27,pair-28,pair-29,pair-30,pair-31,pair-32,pair-33,pair-34,pair-35,pair-36,pair-37,pair-38,pair-39,pair-40,pair-41,pair-42,pair-43,pair-44,pair-45,pair-46,pair-47,pair-48,pair-49,pair-50"
    )
    expect(resolveUrlBuilderAtCall(mockFetchDittoAPI, 1)).toContain(
      "pairIds=pair-51"
    )
  })

  it("should merge chunked responses into a single result map", async () => {
    mockFetchDittoAPI
      .mockResolvedValueOnce({
        ok: {
          "pair-1": {
            id: "pair-1",
            title: "First",
            description: "",
            timestamp: null,
            subjects: [],
            timestampFormatted: "",
          },
        },
      })
      .mockResolvedValueOnce({
        ok: {
          "pair-51": {
            id: "pair-51",
            title: "Second",
            description: "",
            timestamp: null,
            subjects: [],
            timestampFormatted: "",
          },
        },
      })

    const pairIDs = Array.from(
      { length: 51 },
      (_, index) => `pair-${String(index + 1).padStart(2, "0")}`
    )

    const result = await getComprehensivePairDetails({ pairIDs })

    expect(result).toEqual({
      ok: {
        "pair-1": {
          id: "pair-1",
          title: "First",
          description: "",
          timestamp: null,
          subjects: [],
          timestampFormatted: "",
        },
        "pair-51": {
          id: "pair-51",
          title: "Second",
          description: "",
          timestamp: null,
          subjects: [],
          timestampFormatted: "",
        },
      },
    })
  })

  it("should return the first chunk error when any chunk request fails", async () => {
    mockFetchDittoAPI
      .mockResolvedValueOnce({ ok: {} })
      .mockResolvedValueOnce({ err: "HTTP 414: URI Too Long" })

    const pairIDs = Array.from(
      { length: 51 },
      (_, index) => `pair-${String(index + 1).padStart(2, "0")}`
    )

    const result = await getComprehensivePairDetails({ pairIDs })

    expect(result).toEqual({ err: "HTTP 414: URI Too Long" })
  })

  it("should return the transformed result from fetchDittoAPI", async () => {
    const expected = {
      ok: {
        "pair-1": {
          id: "pair-1",
          title: "Memory Pair",
          description: "",
          timestamp: null,
          subjects: [],
          timestampFormatted: "",
        },
      },
    }
    mockFetchDittoAPI.mockResolvedValue(expected)

    const result = await getComprehensivePairDetails({ pairIDs: ["pair-1"] })
    expect(result).toEqual(expected)
  })

  it("should return error when fetchDittoAPI fails", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "Connection timeout" })

    const result = await getComprehensivePairDetails({ pairIDs: ["p1"] })
    expect(result).toEqual({ err: "Connection timeout" })
  })
})

// ============================================================================
// Tests: RenameSubjectResponseSchema
// ============================================================================

describe("RenameSubjectResponseSchema (via patchSubject schema arg)", () => {
  beforeEach(() => {
    mockFetchDittoAPI.mockReset()
  })

  it("should be passed as schema argument to fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        success: true,
        subject: { id: "s1", subjectText: "t" },
        message: "ok",
      },
    })

    await patchSubject({ subjectId: "s1", updates: { subjectText: "Test" } })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    // Validate the schema can parse a valid response
    const result = schemaArg.safeParse({
      success: true,
      subject: { id: "s1", subjectText: "Renamed" },
      message: "Subject renamed successfully",
    })
    expect(result.success).toBe(true)
  })

  it("should reject response missing success field", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await patchSubject({ subjectId: "s1", updates: { subjectText: "Test" } })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({
      subject: { id: "s1", subjectText: "Test" },
      message: "ok",
    })
    expect(result.success).toBe(false)
  })

  it("should reject response with invalid subject", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await patchSubject({ subjectId: "s1", updates: { subjectText: "Test" } })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({
      success: true,
      subject: { noId: true },
      message: "ok",
    })
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Tests: GetTopSubjectsResponseSchema (via getTopSubjects schema arg)
// ============================================================================

describe("GetTopSubjectsResponseSchema (via getTopSubjects schema arg)", () => {
  beforeEach(() => {
    mockFetchDittoAPIOrThrow.mockReset()
  })

  it("should be passed as schema argument to fetchDittoAPIOrThrow", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      results: [],
      metadata: { limit: 15, offset: 0 },
    })

    await getTopSubjects()

    const schemaArg = mockFetchDittoAPIOrThrow.mock.calls[0][1]
    const result = schemaArg.safeParse({
      results: [{ id: "s1", subjectText: "Test" }],
      metadata: { limit: 15, offset: 0 },
    })
    expect(result.success).toBe(true)
  })

  it("should reject missing metadata", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ results: [] })

    await getTopSubjects()

    const schemaArg = mockFetchDittoAPIOrThrow.mock.calls[0][1]
    const result = schemaArg.safeParse({ results: [] })
    expect(result.success).toBe(false)
  })

  it("should reject non-array results", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({})

    await getTopSubjects()

    const schemaArg = mockFetchDittoAPIOrThrow.mock.calls[0][1]
    const result = schemaArg.safeParse({
      results: "not-an-array",
      metadata: { limit: 15, offset: 0 },
    })
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Tests: ComprehensivePairDetailsResponseSchema (via getComprehensivePairDetails schema arg)
// ============================================================================

describe("ComprehensivePairDetailsResponseSchema (via getComprehensivePairDetails schema arg)", () => {
  beforeEach(() => {
    mockFetchDittoAPI.mockReset()
  })

  it("should transform response from array to map keyed by firestorePairId", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["p1"] })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({
      results: [
        {
          id: "internal-1",
          firestorePairId: "firestore-abc",
          title: "My Pair",
          description: "A description",
          timestamp: "2025-01-15T10:00:00Z",
          subjects: [
            {
              id: "s1",
              subjectText: "Topic",
              pairCount: 3,
              isKeySubject: true,
            },
          ],
        },
      ],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data).toHaveProperty("firestore-abc")
      const item = result.data["firestore-abc"]
      expect(item.title).toBe("My Pair")
      expect(item.timestampFormatted).toBe("formatted:2025-01-15T10:00:00Z")
    }
  })

  it("should use id as key when firestorePairId is missing", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["p1"] })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({
      results: [
        {
          id: "pair-id-123",
          title: null,
          timestamp: null,
          subjects: [],
        },
      ],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data).toHaveProperty("pair-id-123")
    }
  })

  it("should default title to 'Memory Pair' when null", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["p1"] })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({
      results: [{ id: "p1", title: null, timestamp: null, subjects: [] }],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data["p1"].title).toBe("Memory Pair")
    }
  })

  it("should default description to empty string when null", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["p1"] })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({
      results: [
        {
          id: "p1",
          title: "T",
          description: null,
          timestamp: null,
          subjects: [],
        },
      ],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data["p1"].description).toBe("")
    }
  })

  it("should format timestamp via formatTimestamp", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["p1"] })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({
      results: [{ id: "p1", timestamp: "2025-06-01T12:00:00Z", subjects: [] }],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data["p1"].timestampFormatted).toBe(
        "formatted:2025-06-01T12:00:00Z"
      )
    }
  })

  it("should handle empty results array", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["p1"] })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({ results: [] })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data).toEqual({})
    }
  })

  it("should handle multiple results and key by firestorePairId", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["p1", "p2"] })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({
      results: [
        { id: "i1", firestorePairId: "fp1", timestamp: null, subjects: [] },
        { id: "i2", firestorePairId: "fp2", timestamp: null, subjects: [] },
      ],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(Object.keys(result.data)).toEqual(["fp1", "fp2"])
    }
  })

  it("should default pairCount to 0 in subjects when not provided", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["p1"] })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({
      results: [
        {
          id: "p1",
          timestamp: null,
          subjects: [{ id: "s1", subjectText: "Topic", isKeySubject: false }],
        },
      ],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data["p1"].subjects[0].pairCount).toBe(0)
    }
  })

  it("should reject results missing id field", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getComprehensivePairDetails({ pairIDs: ["p1"] })

    const schemaArg = mockFetchDittoAPI.mock.calls[0][1]
    const result = schemaArg.safeParse({
      results: [{ timestamp: null, subjects: [] }],
    })
    expect(result.success).toBe(false)
  })
})
