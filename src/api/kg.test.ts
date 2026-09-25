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
  getComprehensivePairDetails,
  getAtlasStatus,
  getKGGraph,
  getKGGraphOverview,
  getKGGraphCluster,
  KGGraphOverviewSchema,
  AtlasStatusSchema,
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

  // Graph scoping: the Subjects view was empty for dedicated/company/transferred
  // graphs because its hook passed the short ?graph= ALIAS. The alias only maps
  // to the CALLER's namespace, so subjects living under a different owner's kg_id
  // never matched. The hook now passes the RESOLVED kg_id (app_<appID>_<ownerUid>),
  // which the backend parses to the owner + read-gates via the company ACL. These
  // pin that the concrete kg_id is forwarded verbatim, and main omits the param.
  it("forwards a concrete cross-owner kg_id as ?kg=", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ results: [], metadata: {} })
    const ownerKgID = "app_feedback-triager-51e1d2_NwNNt94JYeMouwswFhGU5uJbVgS2"

    await getTopSubjects({ kg: ownerKgID })

    const url = resolveUrlBuilder(mockFetchDittoAPIOrThrow)
    expect(url).toContain(`kg=${encodeURIComponent(ownerKgID)}`)
  })

  it('omits ?kg= for main (empty and "main")', async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ results: [], metadata: {} })

    await getTopSubjects({ kg: "" })
    expect(resolveUrlBuilder(mockFetchDittoAPIOrThrow)).not.toContain("kg=")

    mockFetchDittoAPIOrThrow.mockReset()
    mockFetchDittoAPIOrThrow.mockResolvedValue({ results: [], metadata: {} })
    await getTopSubjects({ kg: "main" })
    expect(resolveUrlBuilder(mockFetchDittoAPIOrThrow)).not.toContain("kg=")
  })
})

// ============================================================================
// Tests: getAtlasStatus + AtlasStatusSchema
// ============================================================================

describe("getKGGraph", () => {
  it("requests the resolved knowledge graph", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { nodes: [], edges: [] } })

    await getKGGraph({ kg: "user_memories_owner-123" })

    expect(resolveUrlBuilder(mockFetchDittoAPI)).toContain(
      "kg=user_memories_owner-123"
    )
  })
})

describe("progressive graph requests", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("requests only the overview for the resolved graph", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { clusters: [] } })
    await getKGGraphOverview("app_team_owner")
    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain("mode=overview")
    expect(url).toContain("kg=app_team_owner")
    expect(url).not.toContain("limit=2000")
  })

  it("revalidates a stale overview instead of reusing the browser cache", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { clusters: [] } })
    await getKGGraphOverview("app_team_owner", "no-cache")
    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      expect.any(Function),
      KGGraphOverviewSchema,
      { cache: "no-cache" }
    )
  })

  it("guards cluster detail with the selected overview fingerprint", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { nodes: [], edges: [] } })
    await getKGGraphCluster("app_team_owner", 17, "build:17/2")
    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain("mode=cluster")
    expect(url).toContain("clusterId=17")
    expect(url).toContain("fingerprint=build%3A17%2F2")
    expect(url).toContain("kg=app_team_owner")
  })

  it("requires fingerprints in the overview so a cluster can be opened safely", () => {
    expect(
      KGGraphOverviewSchema.safeParse({
        clusters: [{ id: 1, label: "Work", size: 4 }],
      }).success
    ).toBe(false)
  })
})

describe("getAtlasStatus", () => {
  beforeEach(() => {
    mockFetchDittoAPI.mockReset()
  })

  it("should call fetchDittoAPI with the atlas status URL", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getAtlasStatus()

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toBe("/api/v4/users/test-user-123/kg/atlas/status")
  })

  // The atlas-status count gates the empty-state for ALL THREE Memories tabs, so
  // passing the alias (which resolves to the caller's empty namespace) blanked
  // Atlas/Subjects/Insights for dedicated/company/transferred graphs. A concrete
  // cross-owner kg_id must be forwarded as ?kg= so the count reflects the owner.
  it("forwards a concrete cross-owner kg_id as ?kg=", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })
    const ownerKgID = "app_feedback-triager-51e1d2_NwNNt94JYeMouwswFhGU5uJbVgS2"

    await getAtlasStatus(ownerKgID)

    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toContain(`kg=${encodeURIComponent(ownerKgID)}`)
  })

  it('omits ?kg= for main ("main" sentinel)', async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })

    await getAtlasStatus("main")

    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toBe("/api/v4/users/test-user-123/kg/atlas/status")
  })
})

describe("AtlasStatusSchema", () => {
  it("parses a fully-populated pending status", () => {
    const data = {
      lastBuiltAt: "2026-06-08T12:00:00Z",
      graphStale: true,
      pendingCount: 2,
      pendingSubjects: [
        {
          id: "s1",
          title: "Fresh subject",
          type: "project",
          createdAt: "2026-06-08T13:00:00Z",
        },
      ],
      totalSubjects: 10,
      edgeCount: 18,
    }
    expect(AtlasStatusSchema.parse(data)).toEqual(data)
  })

  it("defaults missing fields and accepts a null lastBuiltAt (never built)", () => {
    const result = AtlasStatusSchema.parse({ lastBuiltAt: null })
    expect(result.lastBuiltAt).toBeNull()
    expect(result.graphStale).toBe(false)
    expect(result.pendingCount).toBe(0)
    expect(result.pendingSubjects).toEqual([])
    expect(result.totalSubjects).toBe(0)
    expect(result.edgeCount).toBe(0)
  })

  it("allows pending subjects without an optional type", () => {
    const result = AtlasStatusSchema.parse({
      pendingCount: 1,
      pendingSubjects: [
        { id: "s1", title: "No type", createdAt: "2026-06-08T13:00:00Z" },
      ],
    })
    expect(result.pendingSubjects[0].type).toBeUndefined()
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
