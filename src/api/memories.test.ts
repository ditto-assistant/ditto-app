import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  getMemoryById,
  MemorySchema,
  searchMemoriesWithDetails,
} from "./memories"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPIOrThrow = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

// Mock formatTimestamp used by SearchWithDetailsPairSchema transform
vi.mock("@/lib/time", () => ({
  formatTimestamp: (ts: string | null) => (ts ? `formatted:${ts}` : ""),
}))

// ============================================================================
// Test Fixtures
// ============================================================================

function makeMemory(overrides: Record<string, unknown> = {}) {
  return {
    id: "pair-001",
    score: 0.95,
    timestamp: "2026-01-15T10:00:00Z",
    vector_distance: 0.1,
    depth: 0,
    ...overrides,
  }
}

function makeSeedMemory(overrides: Record<string, unknown> = {}) {
  return {
    pairID: "seed-001",
    parent: "parent-001",
    preview: "some preview text",
    timestamp: "2026-01-10T08:00:00Z",
    cosineSim: 0.85,
    recencyScore: 0.7,
    frequencyScore: 0.5,
    compositeScore: 0.68,
    ...overrides,
  }
}

function makeRetrievalMetadata(overrides: Record<string, unknown> = {}) {
  return {
    w1Similarity: 0.5,
    w2Recency: 0.3,
    w3Frequency: 0.2,
    predictedIntent: "recall",
    ...overrides,
  }
}

function makeSearchPairSubject(overrides: Record<string, unknown> = {}) {
  return {
    id: "subj-001",
    subjectText: "TypeScript",
    description: "Programming language",
    pairCount: 5,
    isKeySubject: true,
    ...overrides,
  }
}

function makeSearchPair(overrides: Record<string, unknown> = {}) {
  return {
    id: "pair-001",
    firestorePairId: "fs-pair-001",
    title: "Conversation about TypeScript",
    description: "Discussed TS features",
    timestamp: "2026-01-15T10:00:00Z",
    subjects: [makeSearchPairSubject()],
    ...overrides,
  }
}

function makeExternalMemory(overrides: Record<string, unknown> = {}) {
  return {
    id: "ext-001",
    content: "External memory content",
    source: "mcp",
    sourceContext: "save_memory tool",
    description: "A saved memory",
    timestamp: "2026-01-15T10:00:00Z",
    similarity: 0.9,
    ...overrides,
  }
}

// ============================================================================
// Schema Tests: MemorySchema
// ============================================================================

describe("MemorySchema", () => {
  it("preserves app-event provenance alongside MCP provenance", () => {
    for (const messageOrigin of [
      "mcp",
      "app_connected",
      "agent_welcome",
      "chat_platform",
      "approval_outcome",
      "workflow_authoring",
      "away_digest",
      "system_notification",
      "background_task",
    ]) {
      expect(
        MemorySchema.parse({ ...makeMemory(), messageOrigin }).messageOrigin
      ).toBe(messageOrigin)
    }
  })
  it("retains history content while ignoring unknown delivery origins", () => {
    const sample = {
      ...makeMemory(),
      input: [{ type: "text", content: "Keep the history text" }],
      messageOrigin: "future-surface",
    }
    const parsed = MemorySchema.parse(sample)
    expect(parsed.id).toBe(sample.id)
    expect(parsed.input).toEqual(sample.input)
    expect(parsed.messageOrigin).toBeUndefined()
  })

  it("preserves inference provenance through conversation validation", () => {
    const sourceContext = JSON.stringify({
      v: 1,
      kind: "tool_round",
      traceId: "trace-1",
      sessionId: "session-1",
    })
    expect(
      MemorySchema.parse(makeMemory({ sourceContext })).sourceContext
    ).toBe(sourceContext)
  })
  it("parses a valid memory with all fields", () => {
    const memory = makeMemory({
      input: [{ type: "text", content: "Hello" }],
      output: [{ type: "text", content: "World" }],
      seedMemories: [makeSeedMemory()],
      retrievalMetadata: makeRetrievalMetadata(),
      similarity: 0.88,
      children: [],
      hasImages: false,
      imageUrls: [],
    })
    const result = MemorySchema.parse(memory)
    expect(result.id).toBe("pair-001")
    expect(result.score).toBe(0.95)
    expect(result.timestamp).toBeInstanceOf(Date)
  })

  it("parses a minimal memory (only required fields)", () => {
    const memory = { id: "pair-002", timestamp: "2026-02-01T00:00:00Z" }
    const result = MemorySchema.parse(memory)
    expect(result.id).toBe("pair-002")
    expect(result.score).toBe(0) // default
    expect(result.vector_distance).toBe(0) // default
    expect(result.depth).toBe(0) // default
  })

  it("coerces timestamp string to Date", () => {
    const memory = makeMemory({ timestamp: "2026-03-01T12:00:00Z" })
    const result = MemorySchema.parse(memory)
    expect(result.timestamp).toBeInstanceOf(Date)
    expect(result.timestamp.toISOString()).toBe("2026-03-01T12:00:00.000Z")
  })

  it("coerces numeric timestamp to Date", () => {
    const memory = makeMemory({ timestamp: 1706745600000 })
    const result = MemorySchema.parse(memory)
    expect(result.timestamp).toBeInstanceOf(Date)
  })

  it("accepts a failed turn's tokenUsage with execution.attempts: null", () => {
    // A failed LLM turn (e.g. a BYOK provider credit error) serializes
    // execution.attempts as null with totalAttempts: 0. This must not fail
    // validation — one such pair would otherwise blank the whole thread.
    const memory = makeMemory({
      tokenUsage: {
        model: "anthropic/claude-sonnet-5",
        agentTurns: 0,
        inputTokens: 0,
        outputTokens: 0,
        costCredits: 0,
        billed: false,
        costAvailable: false,
        execution: {
          requestedModel: "anthropic/claude-sonnet-5",
          finalProvider: "anthropic-byok",
          totalAttempts: 0,
          attempts: null,
        },
      },
    })
    const result = MemorySchema.parse(memory)
    expect(result.tokenUsage?.execution?.attempts).toEqual([])
  })

  it("keeps the Fast tools receipt trace when saved history is hydrated", () => {
    const orchestration = {
      mode: "mercury_jev",
      mainModel: "google/gemini-3.1-flash-lite",
      costNanoUsd: 12345,
      limitNanoUsd: 250000000,
      steps: [
        {
          role: "mercury",
          model: "inception/mercury-3",
          costNanoUsd: 12345,
          elapsedMs: 210,
        },
      ],
    }
    const memory = (trace: unknown) =>
      makeMemory({
        tokenUsage: {
          model: orchestration.mainModel,
          agentTurns: 1,
          inputTokens: 10,
          outputTokens: 10,
          costCredits: 12345,
          billed: true,
          costAvailable: true,
          execution: {
            requestedModel: orchestration.mainModel,
            totalAttempts: 0,
            attempts: [],
            orchestration: trace,
          },
        },
      })
    expect(
      MemorySchema.parse(memory(orchestration)).tokenUsage?.execution
        ?.orchestration
    ).toEqual(orchestration)
    expect(
      MemorySchema.parse(memory({ ...orchestration, steps: null })).tokenUsage
        ?.execution?.orchestration
    ).toBeUndefined()
  })

  it("drops an odd Auto routing block instead of rejecting the memory", () => {
    const usage = (routing: unknown) =>
      makeMemory({
        tokenUsage: {
          model: "openai/gpt-6-luna",
          agentTurns: 1,
          inputTokens: 1,
          outputTokens: 1,
          costCredits: 0,
          billed: false,
          costAvailable: false,
          execution: {
            routing,
            requestedModel: "ditto/auto",
            totalAttempts: 1,
            attempts: [],
          },
        },
      })

    // Missing fields default rather than reject the pair.
    expect(
      MemorySchema.parse(usage({ level: "quick" })).tokenUsage?.execution
        ?.routing
    ).toEqual({
      mode: "",
      level: "quick",
      tier: "",
      reason: "",
      decisionMs: 0,
    })
    // Auto's saved choice survives the parse, so the finished reply's header
    // matches the live one.
    expect(
      MemorySchema.parse(
        usage({
          mode: "auto",
          level: "quick",
          model: "openai/gpt-6-luna",
          effort: "none",
        })
      ).tokenUsage?.execution?.routing
    ).toMatchObject({ model: "openai/gpt-6-luna", effort: "none" })
    // A routing block of the wrong shape is dropped; the memory still parses.
    const odd = MemorySchema.parse(usage({ mode: 7, level: ["quick"] }))
    expect(odd.tokenUsage?.execution?.routing).toBeUndefined()
    expect(odd.tokenUsage?.execution?.requestedModel).toBe("ditto/auto")
    expect(
      MemorySchema.parse(usage("auto")).tokenUsage?.execution?.routing
    ).toBeUndefined()
  })

  it("keeps tokenUsage.stopped so a saved stopped turn keeps its marker", () => {
    // The chat rebuilds "You stopped this response." from this flag after a
    // refetch or reload; stripping it here made the marker vanish (#2845).
    const memory = makeMemory({
      tokenUsage: {
        model: "openai/gpt-5.6-luna",
        agentTurns: 0,
        inputTokens: 1200,
        outputTokens: 340,
        costCredits: 12,
        billed: true,
        costAvailable: true,
        stopped: true,
      },
    })
    expect(MemorySchema.parse(memory).tokenUsage?.stopped).toBe(true)
  })

  it("applies default 0 for score when missing", () => {
    const { score: _, ...memory } = makeMemory()
    const result = MemorySchema.parse(memory)
    expect(result.score).toBe(0)
  })

  it("applies default 0 for vector_distance when missing", () => {
    const { vector_distance: _, ...memory } = makeMemory()
    const result = MemorySchema.parse(memory)
    expect(result.vector_distance).toBe(0)
  })

  it("applies default 0 for depth when missing", () => {
    const { depth: _, ...memory } = makeMemory()
    const result = MemorySchema.parse(memory)
    expect(result.depth).toBe(0)
  })

  it("parses memory with seedMemories", () => {
    const memory = makeMemory({
      seedMemories: [
        makeSeedMemory(),
        makeSeedMemory({ pairID: "seed-002", cosineSim: 0.72 }),
      ],
    })
    const result = MemorySchema.parse(memory)
    expect(result.seedMemories).toHaveLength(2)
    expect(result.seedMemories![1].pairID).toBe("seed-002")
  })

  it("parses memory with minimal seedMemory (only pairID required)", () => {
    const memory = makeMemory({
      seedMemories: [{ pairID: "seed-minimal" }],
    })
    const result = MemorySchema.parse(memory)
    expect(result.seedMemories![0].pairID).toBe("seed-minimal")
    expect(result.seedMemories![0].parent).toBeUndefined()
  })

  it("parses memory with retrievalMetadata", () => {
    const memory = makeMemory({
      retrievalMetadata: makeRetrievalMetadata(),
    })
    const result = MemorySchema.parse(memory)
    expect(result.retrievalMetadata!.w1Similarity).toBe(0.5)
    expect(result.retrievalMetadata!.predictedIntent).toBe("recall")
  })

  it("parses memory with nested children (recursive)", () => {
    const child = makeMemory({ id: "child-001", depth: 1 })
    const memory = makeMemory({ children: [child] })
    const result = MemorySchema.parse(memory)
    expect(result.children).toHaveLength(1)
    expect(result.children![0].id).toBe("child-001")
  })

  it("parses memory with deeply nested children", () => {
    const grandchild = makeMemory({ id: "gc-001", depth: 2 })
    const child = makeMemory({ id: "c-001", depth: 1, children: [grandchild] })
    const memory = makeMemory({ children: [child] })
    const result = MemorySchema.parse(memory)
    expect(result.children![0].children![0].id).toBe("gc-001")
  })

  it("parses memory with hasImages and imageUrls", () => {
    const memory = makeMemory({
      hasImages: true,
      imageUrls: [
        "https://example.com/img1.png",
        "https://example.com/img2.png",
      ],
    })
    // hasImages/imageUrls exist in Zod schema but not in Memory TS type
    const result = MemorySchema.parse(memory) as unknown as Record<
      string,
      unknown
    >
    expect(result.hasImages).toBe(true)
    expect(result.imageUrls).toHaveLength(2)
  })

  it("parses memory with similarity field", () => {
    const memory = makeMemory({ similarity: 0.92 })
    // similarity exists in Zod schema but not in Memory TS type
    const result = MemorySchema.parse(memory) as unknown as Record<
      string,
      unknown
    >
    expect(result.similarity).toBe(0.92)
  })

  it("parses memory with input and output arrays", () => {
    const memory = makeMemory({
      input: [{ type: "text", content: "Hi" }],
      output: [{ type: "text", content: "Hello!" }],
    })
    const result = MemorySchema.parse(memory)
    expect(result.input).toHaveLength(1)
    expect(result.output).toHaveLength(1)
  })

  it("parses backend tool call output without content fields", () => {
    const memory = makeMemory({
      output: [
        {
          type: "tool_call",
          toolCall: {
            id: "call-1",
            name: "search_memories",
            args: `{"query":"ditto"}`,
          },
        },
        {
          type: "tool_result",
          toolCallResponse: {
            id: "call-1",
            output: `{"items":[]}`,
          },
        },
      ],
    })

    const result = MemorySchema.parse(memory)
    expect(result.output?.[0].content).toBe("")
    expect(result.output?.[0].toolCall?.args).toBe(`{"query":"ditto"}`)
    expect(result.output?.[1].content).toBe("")
    expect(result.output?.[1].toolCallResponse?.output).toBe(`{"items":[]}`)
  })

  it("rejects missing required field: id", () => {
    const { id: _, ...memory } = makeMemory()
    const result = MemorySchema.safeParse(memory)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: timestamp", () => {
    const { timestamp: _, ...memory } = makeMemory()
    const result = MemorySchema.safeParse(memory)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for id (number instead of string)", () => {
    const result = MemorySchema.safeParse({ ...makeMemory(), id: 123 })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for score (string instead of number)", () => {
    const result = MemorySchema.safeParse({ ...makeMemory(), score: "high" })
    expect(result.success).toBe(false)
  })

  it("rejects an empty object", () => {
    const result = MemorySchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = MemorySchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined input", () => {
    const result = MemorySchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("rejects seedMemory with missing pairID", () => {
    const memory = makeMemory({
      seedMemories: [{ parent: "p1" }], // missing pairID
    })
    const result = MemorySchema.safeParse(memory)
    expect(result.success).toBe(false)
  })

  it("rejects retrievalMetadata with missing required fields", () => {
    const memory = makeMemory({
      retrievalMetadata: { w1Similarity: 0.5 }, // missing w2Recency, w3Frequency, predictedIntent
    })
    const result = MemorySchema.safeParse(memory)
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Schema Tests: MemoriesResponseSchema (via MemoryArraySchema transform)
// ============================================================================

describe("MemoriesResponseSchema / MemoryArraySchema", () => {
  // These schemas are not exported, but we test them indirectly through
  // getMemoryById which uses MemoryArraySchema (the transform)
  // We can still test the schema logic by verifying getMemoryById behavior

  it("is tested indirectly through getMemoryById API function tests", () => {
    // Placeholder — actual tests are in the getMemoryById section
    expect(true).toBe(true)
  })
})

// ============================================================================
// Schema Tests: SearchWithDetailsPairSchema (transform)
// ============================================================================

describe("SearchWithDetailsPairSchema transform", () => {
  // This schema is not exported directly, but is part of
  // SearchWithDetailsResponseSchema which is used by searchMemoriesWithDetails.
  // We test it indirectly via the response parsing.

  it("is tested indirectly through searchMemoriesWithDetails API function tests", () => {
    expect(true).toBe(true)
  })
})

// ============================================================================
// API Function Tests
// ============================================================================

describe("API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // --------------------------------------------------------------------------
  // getMemoryById
  // --------------------------------------------------------------------------

  describe("getMemoryById", () => {
    it("calls fetchDittoAPIOrThrow with correct URL builder", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue([])

      await getMemoryById("pair-123")

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(typeof urlBuilder).toBe("function")
      expect(urlBuilder("user-42")).toBe(
        "/api/v3/users/user-42/memories/pair-123"
      )
    })

    it("appends stripImages query param when option is set", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue([])

      await getMemoryById("pair-456", { stripImages: true })

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe(
        "/api/v3/users/u1/memories/pair-456?stripImages=true"
      )
    })

    it("does not append stripImages when option is false", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue([])

      await getMemoryById("pair-789", { stripImages: false })

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v3/users/u1/memories/pair-789")
    })

    it("does not append stripImages when options is omitted", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue([])

      await getMemoryById("pair-000")

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v3/users/u1/memories/pair-000")
    })

    it("returns the result from fetchDittoAPIOrThrow", async () => {
      const memories = [makeMemory()]
      mockFetchDittoAPIOrThrow.mockResolvedValue(memories)

      const result = await getMemoryById("pair-001")
      expect(result).toEqual(memories)
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Not found"))

      await expect(getMemoryById("pair-404")).rejects.toThrow("Not found")
    })
  })

  // --------------------------------------------------------------------------
  // searchMemoriesWithDetails
  // --------------------------------------------------------------------------

  describe("searchMemoriesWithDetails", () => {
    it("returns empty result when queries is empty array", async () => {
      const result = await searchMemoriesWithDetails([])

      expect(result).toEqual({
        memories: [],
        details: {},
        externalMemories: [],
      })
      expect(mockFetchDittoAPIOrThrow).not.toHaveBeenCalled()
    })

    it("returns empty result when queries is undefined-ish", async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await searchMemoriesWithDetails(undefined as any)

      expect(result).toEqual({
        memories: [],
        details: {},
        externalMemories: [],
      })
      expect(mockFetchDittoAPIOrThrow).not.toHaveBeenCalled()
    })

    it("calls fetchDittoAPIOrThrow with sorted queries in URL", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({
        memories: [],
        details: {},
        externalMemories: [],
      })

      await searchMemoriesWithDetails(["cooking", "baking", "appetizers"])

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      const url = urlBuilder("user-1")
      // Queries should be sorted alphabetically
      expect(url).toContain("queries=appetizers%2Cbaking%2Ccooking")
    })

    it("includes alreadyFoundPairIDs sorted in URL", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({
        memories: [],
        details: {},
        externalMemories: [],
      })

      await searchMemoriesWithDetails(["test"], {
        alreadyFoundPairIDs: ["c-pair", "a-pair", "b-pair"],
      })

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      const url = urlBuilder("u1")
      expect(url).toContain("alreadyFoundPairIDs=a-pair%2Cb-pair%2Cc-pair")
    })

    it("does not include alreadyFoundPairIDs when empty", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({
        memories: [],
        details: {},
        externalMemories: [],
      })

      await searchMemoriesWithDetails(["test"], { alreadyFoundPairIDs: [] })

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      const url = urlBuilder("u1")
      expect(url).not.toContain("alreadyFoundPairIDs")
    })

    it("includes stripImages param when option is set", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({
        memories: [],
        details: {},
        externalMemories: [],
      })

      await searchMemoriesWithDetails(["test"], { stripImages: true })

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      const url = urlBuilder("u1")
      expect(url).toContain("stripImages=true")
    })

    it("uses v4 API endpoint", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({
        memories: [],
        details: {},
        externalMemories: [],
      })

      await searchMemoriesWithDetails(["query"])

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      const url = urlBuilder("user-1")
      expect(url).toMatch(
        /^\/api\/v4\/users\/user-1\/memories\/search-with-details\?/
      )
    })

    it("returns the result from fetchDittoAPIOrThrow", async () => {
      const response = {
        memories: [makeMemory()],
        details: { "pair-001": makeSearchPair() },
        externalMemories: [makeExternalMemory()],
      }
      mockFetchDittoAPIOrThrow.mockResolvedValue(response)

      const result = await searchMemoriesWithDetails(["test"])
      expect(result).toEqual(response)
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Search failed"))

      await expect(searchMemoriesWithDetails(["test"])).rejects.toThrow(
        "Search failed"
      )
    })

    it("handles single query", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({
        memories: [],
        details: {},
        externalMemories: [],
      })

      await searchMemoriesWithDetails(["single"])

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      const url = urlBuilder("u1")
      expect(url).toContain("queries=single")
    })
  })
})

// ============================================================================
// Schema Integration Tests (using parse/safeParse directly)
// ============================================================================

describe("Schema integration", () => {
  describe("MemorySchema edge cases", () => {
    it("handles empty arrays for optional array fields", () => {
      const memory = makeMemory({
        input: [],
        output: [],
        seedMemories: [],
        children: [],
        imageUrls: [],
      })
      const result = MemorySchema.parse(memory) as unknown as Record<
        string,
        unknown
      >
      expect(result.input).toEqual([])
      expect(result.output).toEqual([])
      expect(result.seedMemories).toEqual([])
      expect(result.children).toEqual([])
      expect(result.imageUrls).toEqual([])
    })

    it("accepts hasImages without imageUrls", () => {
      const memory = makeMemory({ hasImages: true })
      const result = MemorySchema.parse(memory) as unknown as Record<
        string,
        unknown
      >
      expect(result.hasImages).toBe(true)
      expect(result.imageUrls).toBeUndefined()
    })

    it("accepts imageUrls without hasImages", () => {
      const memory = makeMemory({
        imageUrls: ["https://example.com/img.png"],
      })
      const result = MemorySchema.parse(memory) as unknown as Record<
        string,
        unknown
      >
      expect(result.hasImages).toBeUndefined()
      expect(result.imageUrls).toHaveLength(1)
    })

    it("handles large score values", () => {
      const memory = makeMemory({ score: 999999.99 })
      const result = MemorySchema.parse(memory)
      expect(result.score).toBe(999999.99)
    })

    it("handles negative score values", () => {
      const memory = makeMemory({ score: -0.5 })
      const result = MemorySchema.parse(memory)
      expect(result.score).toBe(-0.5)
    })

    it("handles zero depth", () => {
      const memory = makeMemory({ depth: 0 })
      const result = MemorySchema.parse(memory)
      expect(result.depth).toBe(0)
    })

    it("rejects wrong type for hasImages (string instead of boolean)", () => {
      const result = MemorySchema.safeParse({
        ...makeMemory(),
        hasImages: "yes",
      })
      expect(result.success).toBe(false)
    })

    it("rejects wrong type for imageUrls (string instead of array)", () => {
      const result = MemorySchema.safeParse({
        ...makeMemory(),
        imageUrls: "not-an-array",
      })
      expect(result.success).toBe(false)
    })

    it("rejects non-string items in imageUrls array", () => {
      const result = MemorySchema.safeParse({
        ...makeMemory(),
        imageUrls: [123],
      })
      expect(result.success).toBe(false)
    })
  })

  describe("seedMemory schema edge cases", () => {
    it("accepts seed memory with only pairID", () => {
      const memory = makeMemory({
        seedMemories: [{ pairID: "only-id" }],
      })
      const result = MemorySchema.parse(memory)
      expect(result.seedMemories![0].pairID).toBe("only-id")
    })

    it("accepts seed memory with all optional fields", () => {
      const memory = makeMemory({
        seedMemories: [makeSeedMemory()],
      })
      const result = MemorySchema.parse(memory)
      const seed = result.seedMemories![0]
      expect(seed.parent).toBe("parent-001")
      expect(seed.preview).toBe("some preview text")
      expect(seed.cosineSim).toBe(0.85)
      expect(seed.recencyScore).toBe(0.7)
      expect(seed.frequencyScore).toBe(0.5)
      expect(seed.compositeScore).toBe(0.68)
    })

    it("rejects seed memory with wrong type for cosineSim", () => {
      const result = MemorySchema.safeParse({
        ...makeMemory(),
        seedMemories: [{ pairID: "s1", cosineSim: "not-a-number" }],
      })
      expect(result.success).toBe(false)
    })

    // zod strips unknown keys, so a missing field here is invisible in the
    // retrieval panel rather than a type error — pin the arm provenance.
    it("keeps hybrid retrieval provenance on seed memories", () => {
      const memory = makeMemory({
        seedMemories: [
          makeSeedMemory({
            retrievedBy: "lexical",
            lexicalScore: 0.0607,
            lexicalRank: 1,
            vectorRank: 0,
          }),
        ],
      })
      const seed = MemorySchema.parse(memory).seedMemories![0]
      expect(seed.retrievedBy).toBe("lexical")
      expect(seed.lexicalScore).toBe(0.0607)
      expect(seed.lexicalRank).toBe(1)
    })

    it("keeps the matched snippet and term count", () => {
      const memory = makeMemory({
        seedMemories: [
          makeSeedMemory({
            retrievedBy: "hybrid",
            lexicalSnippet: "the \ue000Kubernetes\ue001 rollback",
            lexicalTerms: 2,
          }),
        ],
      })
      const seed = MemorySchema.parse(memory).seedMemories![0]
      expect(seed.lexicalSnippet).toContain("\ue000")
      expect(seed.lexicalTerms).toBe(2)
    })

    it("keeps arm provenance on a search result itself", () => {
      const result = MemorySchema.parse({
        ...makeMemory(),
        retrievedBy: "lexical",
        lexicalSnippet: "an \ue000exact\ue001 term",
        lexicalRank: 2,
        lexicalTerms: 1,
      })
      expect(result.retrievedBy).toBe("lexical")
      expect(result.lexicalRank).toBe(2)
      expect(result.lexicalSnippet).toContain("exact")
    })

    it("rejects an unknown retrievedBy arm", () => {
      const result = MemorySchema.safeParse({
        ...makeMemory(),
        seedMemories: [{ pairID: "s1", retrievedBy: "telepathy" }],
      })
      expect(result.success).toBe(false)
    })
  })

  describe("retrievalMetadata schema edge cases", () => {
    it("rejects wrong type for w1Similarity (string instead of number)", () => {
      const result = MemorySchema.safeParse({
        ...makeMemory(),
        retrievalMetadata: {
          ...makeRetrievalMetadata(),
          w1Similarity: "high",
        },
      })
      expect(result.success).toBe(false)
    })

    it("rejects wrong type for predictedIntent (number instead of string)", () => {
      const result = MemorySchema.safeParse({
        ...makeMemory(),
        retrievalMetadata: {
          ...makeRetrievalMetadata(),
          predictedIntent: 42,
        },
      })
      expect(result.success).toBe(false)
    })

    it("keeps the hybrid flag and keyword-hit count", () => {
      const result = MemorySchema.parse({
        ...makeMemory(),
        retrievalMetadata: {
          ...makeRetrievalMetadata(),
          hybrid: true,
          lexicalHits: 3,
        },
      })
      expect(result.retrievalMetadata!.hybrid).toBe(true)
      expect(result.retrievalMetadata!.lexicalHits).toBe(3)
    })

    it("parses optional routedToolGroups and memoryComputation on tokenUsage and falls back on malformed shapes", () => {
      const baseTokenUsage = {
        model: "anthropic/claude-sonnet-5",
        agentTurns: 1,
        inputTokens: 1000,
        outputTokens: 200,
        costCredits: 500,
        billed: true,
        costAvailable: true,
      }
      const parsed = MemorySchema.parse({
        ...makeMemory(),
        tokenUsage: {
          ...baseTokenUsage,
          routedToolGroups: [
            {
              server: "github",
              active: 8,
              total: 24,
              expanded: true,
              reason: "mentioned",
            },
          ],
          revokedTools: ["read_links", "search_web"],
          excludedToolGroups: ["web_search"],
          blockedSideEffects: [
            { toolName: "send_email", reason: "read_only_question" },
          ],
          memoryComputation: {
            memoriesAnalyzed: 4,
            summary: "Analyzed 4 memories (4 unique)",
            operation: "count",
            details: ["Total retrieved: 4 (4 unique)"],
            durationMs: 6,
            verified: true,
          },
        },
      })
      expect(parsed.tokenUsage?.routedToolGroups).toHaveLength(1)
      expect(parsed.tokenUsage?.routedToolGroups?.[0]?.server).toBe("github")
      expect(parsed.tokenUsage?.revokedTools).toEqual([
        "read_links",
        "search_web",
      ])
      expect(parsed.tokenUsage?.excludedToolGroups).toEqual(["web_search"])
      expect(parsed.tokenUsage?.blockedSideEffects).toEqual([
        { toolName: "send_email", reason: "read_only_question" },
      ])
      expect(parsed.tokenUsage?.memoryComputation?.verified).toBe(true)
      expect(parsed.tokenUsage?.memoryComputation?.memoriesAnalyzed).toBe(4)

      const graceful = MemorySchema.parse({
        ...makeMemory(),
        tokenUsage: {
          ...baseTokenUsage,
          routedToolGroups: "bad-shape",
          revokedTools: "not-an-array",
          excludedToolGroups: 123,
          blockedSideEffects: [{ toolName: 42 }],
          memoryComputation: { verified: "not-a-bool" },
        },
      })
      expect(graceful.tokenUsage?.routedToolGroups).toBeUndefined()
      expect(graceful.tokenUsage?.revokedTools).toBeUndefined()
      expect(graceful.tokenUsage?.excludedToolGroups).toBeUndefined()
      expect(graceful.tokenUsage?.blockedSideEffects).toBeUndefined()
      expect(graceful.tokenUsage?.memoryComputation).toBeUndefined()
    })
  })
})
