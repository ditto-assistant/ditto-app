import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  fetchBookmarkedMemory,
  fetchMemoryBySourcePairID,
  fetchSingleMemory,
} from "./getSingleMemory"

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

function makeSingleMemoryResponse(overrides: Record<string, unknown> = {}) {
  return {
    id: "memory-abc-123",
    timestamp: "2026-01-15T10:30:00Z",
    input: [{ type: "text", content: "Hello" }],
    output: [{ type: "text", content: "Hi there!" }],
    seedMemories: [
      {
        pairID: "pair-seed-1",
        parent: "parent-1",
        preview: "A previous conversation",
        timestamp: "2026-01-14T08:00:00Z",
        cosineSim: 0.95,
        recencyScore: 0.8,
        frequencyScore: 0.6,
        compositeScore: 0.85,
      },
    ],
    retrievalMetadata: {
      w1Similarity: 0.4,
      w2Recency: 0.3,
      w3Frequency: 0.3,
      predictedIntent: "general_chat",
    },
    ...overrides,
  }
}

// ============================================================================
// Schema Validation Tests (via fetchSingleMemory)
// ============================================================================

describe("SingleMemorySchema (via fetchSingleMemory)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("captures the schema passed to fetchDittoAPIOrThrow", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(schema).toBeDefined()
    expect(typeof schema.parse).toBe("function")
    expect(typeof schema.safeParse).toBe("function")
  })

  it("schema parses a valid full response", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = makeSingleMemoryResponse()
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
  })

  it("schema parses a minimal response (only required fields)", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const minimal = {
      id: "memory-1",
      timestamp: "2026-01-15T10:30:00Z",
    }
    const result = schema.safeParse(minimal)
    expect(result.success).toBe(true)
    expect(result.data.id).toBe("memory-1")
  })

  it("schema coerces timestamp to Date object", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = { id: "m1", timestamp: "2026-01-15T10:30:00Z" }
    const result = schema.parse(data)
    expect(result.timestamp).toBeInstanceOf(Date)
    expect(result.timestamp.toISOString()).toBe("2026-01-15T10:30:00.000Z")
  })

  it("schema coerces numeric timestamp to Date", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const epoch = new Date("2026-01-15T10:30:00Z").getTime()
    const data = { id: "m1", timestamp: epoch }
    const result = schema.parse(data)
    expect(result.timestamp).toBeInstanceOf(Date)
  })

  it("schema accepts input as optional", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = { id: "m1", timestamp: "2026-01-15T10:30:00Z" }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.input).toBeUndefined()
  })

  it("schema accepts output as optional", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = { id: "m1", timestamp: "2026-01-15T10:30:00Z" }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.output).toBeUndefined()
  })

  it("schema preserves the backend agentSaved provenance flag", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(
      schema.parse({
        id: "m1",
        timestamp: "2026-01-15T10:30:00Z",
        agentSaved: true,
      }).agentSaved
    ).toBe(true)
    expect(
      schema.parse({
        id: "m2",
        timestamp: "2026-01-15T10:30:00Z",
        agentSaved: false,
      }).agentSaved
    ).toBe(false)
  })

  it("schema accepts input as an array of ContentV2 items", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      input: [
        { type: "text", content: "Hello" },
        { type: "image", content: "data:image/png;base64,abc" },
      ],
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.input).toHaveLength(2)
  })

  it("schema accepts output as an array of ContentV2 items", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      output: [
        { type: "text", content: "response text" },
        { type: "text", content: "follow up" },
      ],
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
  })

  it("schema accepts backend tool output without content fields", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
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
    }
    const result = schema.safeParse(data)
    if (!result.success) throw result.error
    expect(result.data.output).toHaveLength(2)
    expect(result.data.output?.[0].content).toBe("")
    expect(result.data.output?.[0].toolCall?.args).toBe(`{"query":"ditto"}`)
    expect(result.data.output?.[1].toolCallResponse?.output).toBe(
      `{"items":[]}`
    )
  })

  it("schema accepts seedMemories as optional", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = { id: "m1", timestamp: "2026-01-15T10:30:00Z" }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.seedMemories).toBeUndefined()
  })

  it("schema accepts empty seedMemories array", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      seedMemories: [],
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.seedMemories).toEqual([])
  })

  it("schema parses seedMemory with only required pairID field", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      seedMemories: [{ pairID: "seed-1" }],
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.seedMemories[0].pairID).toBe("seed-1")
  })

  it("schema parses seedMemory with all optional fields", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      seedMemories: [
        {
          pairID: "seed-1",
          parent: "parent-1",
          preview: "preview text",
          timestamp: "2026-01-14T00:00:00Z",
          cosineSim: 0.99,
          recencyScore: 0.5,
          frequencyScore: 0.3,
          compositeScore: 0.75,
        },
      ],
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.seedMemories[0].cosineSim).toBe(0.99)
  })

  it("schema rejects seedMemory missing required pairID", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      seedMemories: [{ parent: "parent-1" }],
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("schema rejects seedMemory with wrong type for cosineSim", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      seedMemories: [{ pairID: "s1", cosineSim: "high" }],
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("schema accepts retrievalMetadata as optional", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = { id: "m1", timestamp: "2026-01-15T10:30:00Z" }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.retrievalMetadata).toBeUndefined()
  })

  it("schema parses valid retrievalMetadata", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      retrievalMetadata: {
        w1Similarity: 0.4,
        w2Recency: 0.3,
        w3Frequency: 0.3,
        predictedIntent: "question",
      },
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.retrievalMetadata.predictedIntent).toBe("question")
  })

  it("schema rejects retrievalMetadata missing w1Similarity", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      retrievalMetadata: {
        w2Recency: 0.3,
        w3Frequency: 0.3,
        predictedIntent: "question",
      },
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("schema rejects retrievalMetadata missing w2Recency", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      retrievalMetadata: {
        w1Similarity: 0.4,
        w3Frequency: 0.3,
        predictedIntent: "question",
      },
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("schema rejects retrievalMetadata missing w3Frequency", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      retrievalMetadata: {
        w1Similarity: 0.4,
        w2Recency: 0.3,
        predictedIntent: "question",
      },
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("schema rejects retrievalMetadata missing predictedIntent", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      retrievalMetadata: {
        w1Similarity: 0.4,
        w2Recency: 0.3,
        w3Frequency: 0.3,
      },
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("schema rejects retrievalMetadata with wrong type for w1Similarity", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      retrievalMetadata: {
        w1Similarity: "high",
        w2Recency: 0.3,
        w3Frequency: 0.3,
        predictedIntent: "question",
      },
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("schema rejects missing required field: id", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = { timestamp: "2026-01-15T10:30:00Z" }
    const result = schema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("schema rejects missing required field: timestamp", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = { id: "m1" }
    const result = schema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("schema rejects wrong type for id (number instead of string)", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = { id: 123, timestamp: "2026-01-15T10:30:00Z" }
    const result = schema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("schema rejects null input", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const result = schema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("schema rejects undefined input", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const result = schema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("schema rejects empty object", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const result = schema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("schema strips unknown properties", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      extraField: "should be stripped",
    }
    const result = schema.parse(data)
    expect("extraField" in result).toBe(false)
  })

  it("schema parses multiple seedMemories", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      seedMemories: [
        { pairID: "s1", cosineSim: 0.9 },
        { pairID: "s2", cosineSim: 0.8 },
        { pairID: "s3", cosineSim: 0.7 },
      ],
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.seedMemories).toHaveLength(3)
  })

  it("schema accepts empty input array", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      input: [],
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.input).toEqual([])
  })

  it("schema accepts empty output array", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())
    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const data = {
      id: "m1",
      timestamp: "2026-01-15T10:30:00Z",
      output: [],
    }
    const result = schema.safeParse(data)
    expect(result.success).toBe(true)
    expect(result.data.output).toEqual([])
  })
})

// ============================================================================
// API Function Tests: fetchSingleMemory
// ============================================================================

describe("fetchSingleMemory", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the resolved value from fetchDittoAPIOrThrow", async () => {
    const response = makeSingleMemoryResponse()
    mockFetchDittoAPIOrThrow.mockResolvedValue(response)

    const result = await fetchSingleMemory("pair-123")
    expect(result).toEqual(response)
  })

  it("calls fetchDittoAPIOrThrow with a URL builder function", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchSingleMemory("pair-abc-789")

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(typeof urlBuilder).toBe("function")
  })

  it("URL builder generates correct path with user ID and pair ID", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchSingleMemory("pair-xyz-456")

    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("user123")).toBe(
      "/api/v2/users/user123/conversations/pair-xyz-456"
    )
  })

  it("URL builder works with different user IDs", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchSingleMemory("pair-1")

    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("alice")).toBe("/api/v2/users/alice/conversations/pair-1")
    expect(urlBuilder("bob")).toBe("/api/v2/users/bob/conversations/pair-1")
  })

  it("URL builder embeds the pairID from the function argument", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchSingleMemory("specific-pair-id")

    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("u1")).toContain("specific-pair-id")
  })

  it("passes SingleMemorySchema as the second argument", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchSingleMemory("pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(schema).toBeDefined()
    // Verify schema shape by parsing known good data
    const parsed = schema.parse(makeSingleMemoryResponse())
    expect(parsed.id).toBe("memory-abc-123")
    expect(parsed.timestamp).toBeInstanceOf(Date)
  })

  it("does not pass options (uses default GET)", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchSingleMemory("pair-1")

    // fetchDittoAPIOrThrow should be called with only 2 args (url, schema)
    expect(mockFetchDittoAPIOrThrow.mock.calls[0]).toHaveLength(2)
  })

  it("propagates errors from fetchDittoAPIOrThrow", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Network failure"))

    await expect(fetchSingleMemory("pair-1")).rejects.toThrow("Network failure")
  })

  it("propagates 401 errors", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("User not logged in"))

    await expect(fetchSingleMemory("pair-1")).rejects.toThrow(
      "User not logged in"
    )
  })

  it("propagates 402 payment required errors", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Payment required"))

    await expect(fetchSingleMemory("pair-1")).rejects.toThrow(
      "Payment required"
    )
  })

  it("handles empty string pairID", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchSingleMemory("")

    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("user1")).toBe("/api/v2/users/user1/conversations/")
  })

  it("handles pairID with special characters", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchSingleMemory("pair/with/slashes")

    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("u1")).toBe(
      "/api/v2/users/u1/conversations/pair/with/slashes"
    )
  })

  it("is called once per invocation (no retry logic in function)", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("fail"))

    await expect(fetchSingleMemory("pair-1")).rejects.toThrow()
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
  })
})

// ============================================================================
// API Function Tests: fetchMemoryBySourcePairID
// ============================================================================

describe("fetchMemoryBySourcePairID", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the resolved value from fetchDittoAPIOrThrow", async () => {
    const response = makeSingleMemoryResponse()
    mockFetchDittoAPIOrThrow.mockResolvedValue(response)

    const result = await fetchMemoryBySourcePairID("source-pair-123")
    expect(result).toEqual(response)
  })

  it("uses the v5 canonical memory path without requiring a user ID", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchMemoryBySourcePairID("source-pair-abc")

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(typeof urlBuilder).toBe("function")
    expect(urlBuilder("ignored-user-id")).toBe(
      "/api/v5/memories/source-pair-abc"
    )
  })

  it("encodes source pair IDs for path safety", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchMemoryBySourcePairID("pair/with/slashes")

    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("user1")).toBe("/api/v5/memories/pair%2Fwith%2Fslashes")
  })

  it("passes the memory schema as the second argument", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchMemoryBySourcePairID("source-pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const parsed = schema.parse({ memory: makeSingleMemoryResponse() })
    expect(parsed.id).toBe("memory-abc-123")
    expect(parsed.timestamp).toBeInstanceOf(Date)
  })

  it("rejects an unwrapped memory response from the v5 endpoint", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSingleMemoryResponse())

    await fetchMemoryBySourcePairID("source-pair-1")

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    const result = schema.safeParse(makeSingleMemoryResponse())
    expect(result.success).toBe(false)
  })

  it("propagates errors from fetchDittoAPIOrThrow", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Network failure"))

    await expect(fetchMemoryBySourcePairID("source-pair-1")).rejects.toThrow(
      "Network failure"
    )
  })
})

// ============================================================================
// fetchBookmarkedMemory
// ============================================================================

describe("fetchBookmarkedMemory", () => {
  beforeEach(() => {
    // Reset, not clear: a queued once-value must not leak between cases.
    mockFetchDittoAPIOrThrow.mockReset()
  })

  const urlOf = (call: unknown[]) =>
    typeof call[0] === "function"
      ? (call[0] as (uid: string) => string)("viewer-uid")
      : String(call[0])

  it("reads the bookmarker's own pair by its source pair id", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValueOnce(makeSingleMemoryResponse())
    await fetchBookmarkedMemory({
      sourcePairID: "11111111-1111-4111-8111-111111111111",
      metadata: { conversationId: "pair-own" },
    })
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    expect(urlOf(mockFetchDittoAPIOrThrow.mock.calls[0])).toBe(
      "/api/v5/memories/11111111-1111-4111-8111-111111111111"
    )
  })

  // A company/shared graph's pair is stored under the graph's storage owner,
  // so the self-scoped read is a 404 for every other member; the bookmark must
  // still open, through the graph-authorized read pinned to its graph.
  it("falls back to the graph-authorized read when the pair is not the viewer's", async () => {
    mockFetchDittoAPIOrThrow
      .mockRejectedValueOnce(new DittoHTTPError(404, "memory not found"))
      .mockResolvedValueOnce(makeSingleMemoryResponse())
    const memory = await fetchBookmarkedMemory({
      sourcePairID: "11111111-1111-4111-8111-111111111111",
      kgId: "app_team_owner",
      metadata: { conversationId: "pair-shared" },
    })
    expect(memory.input?.[0]).toMatchObject({ content: "Hello" })
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)
    expect(urlOf(mockFetchDittoAPIOrThrow.mock.calls[1])).toBe(
      "/api/v5/users/viewer-uid/conversations/pair-shared?graph=app_team_owner"
    )
  })

  it("surfaces a failure that is not a missing pair instead of retrying it elsewhere", async () => {
    const failure = new DittoHTTPError(500, "failed to read memory")
    mockFetchDittoAPIOrThrow.mockRejectedValueOnce(failure)
    await expect(
      fetchBookmarkedMemory({
        sourcePairID: "11111111-1111-4111-8111-111111111111",
        kgId: "app_team_owner",
        metadata: { conversationId: "pair-shared" },
      })
    ).rejects.toBe(failure)
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
  })
})
