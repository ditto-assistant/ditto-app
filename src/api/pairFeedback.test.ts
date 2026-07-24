import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  deletePairFeedback,
  FeedbackResponseSchema,
  submitPairFeedback,
} from "./pairFeedback"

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

function makeFeedbackResponse(
  overrides: Partial<z.infer<typeof FeedbackResponseSchema>> = {}
): z.infer<typeof FeedbackResponseSchema> {
  return {
    success: true,
    pairId: "pair-abc-123",
    feedbackType: "like",
    comment: null,
    message: "Feedback submitted",
    ...overrides,
  }
}

// ============================================================================
// Schema Tests: FeedbackResponseSchema
// ============================================================================

describe("FeedbackResponseSchema", () => {
  it("parses a valid feedback response with all fields", () => {
    const response = makeFeedbackResponse()
    expect(FeedbackResponseSchema.parse(response)).toEqual(response)
  })

  it("parses a response with feedbackType 'like'", () => {
    const response = makeFeedbackResponse({ feedbackType: "like" })
    expect(FeedbackResponseSchema.parse(response)).toEqual(response)
  })

  it("parses a response with feedbackType 'dislike'", () => {
    const response = makeFeedbackResponse({ feedbackType: "dislike" })
    expect(FeedbackResponseSchema.parse(response)).toEqual(response)
  })

  it("parses a response without feedbackType (optional)", () => {
    const { feedbackType: _, ...response } = makeFeedbackResponse()
    const result = FeedbackResponseSchema.parse(response)
    expect(result.success).toBe(true)
    expect(result.feedbackType).toBeUndefined()
  })

  it("parses a response without comment (optional)", () => {
    const { comment: _, ...response } = makeFeedbackResponse()
    const result = FeedbackResponseSchema.parse(response)
    expect(result.comment).toBeUndefined()
  })

  it("parses a response with comment as null", () => {
    const response = makeFeedbackResponse({ comment: null })
    expect(FeedbackResponseSchema.parse(response)).toEqual(response)
  })

  it("parses a response with comment as string", () => {
    const response = makeFeedbackResponse({ comment: "Great response!" })
    expect(FeedbackResponseSchema.parse(response).comment).toBe(
      "Great response!"
    )
  })

  it("parses a response without message (optional)", () => {
    const { message: _, ...response } = makeFeedbackResponse()
    const result = FeedbackResponseSchema.parse(response)
    expect(result.message).toBeUndefined()
  })

  it("parses a response with success false", () => {
    const response = makeFeedbackResponse({ success: false })
    expect(FeedbackResponseSchema.parse(response).success).toBe(false)
  })

  it("parses a minimal valid response (only required fields)", () => {
    const minimal = { success: true, pairId: "pair-1" }
    const result = FeedbackResponseSchema.parse(minimal)
    expect(result.success).toBe(true)
    expect(result.pairId).toBe("pair-1")
  })

  it("rejects missing required field: success", () => {
    const { success: _, ...response } = makeFeedbackResponse()
    const result = FeedbackResponseSchema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: pairId", () => {
    const { pairId: _, ...response } = makeFeedbackResponse()
    const result = FeedbackResponseSchema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for success (string instead of boolean)", () => {
    const result = FeedbackResponseSchema.safeParse({
      ...makeFeedbackResponse(),
      success: "true",
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for pairId (number instead of string)", () => {
    const result = FeedbackResponseSchema.safeParse({
      ...makeFeedbackResponse(),
      pairId: 123,
    })
    expect(result.success).toBe(false)
  })

  it("rejects invalid feedbackType value", () => {
    const result = FeedbackResponseSchema.safeParse({
      ...makeFeedbackResponse(),
      feedbackType: "neutral",
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for comment (number instead of string|null)", () => {
    const result = FeedbackResponseSchema.safeParse({
      ...makeFeedbackResponse(),
      comment: 42,
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for message (number instead of string)", () => {
    const result = FeedbackResponseSchema.safeParse({
      ...makeFeedbackResponse(),
      message: 123,
    })
    expect(result.success).toBe(false)
  })

  it("rejects an empty object", () => {
    const result = FeedbackResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = FeedbackResponseSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined input", () => {
    const result = FeedbackResponseSchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("strips unknown properties", () => {
    const response = { ...makeFeedbackResponse(), extraField: "extra" }
    const result = FeedbackResponseSchema.parse(response)
    expect("extraField" in result).toBe(false)
  })

  it("accepts empty string for pairId", () => {
    const response = makeFeedbackResponse({ pairId: "" })
    expect(FeedbackResponseSchema.parse(response).pairId).toBe("")
  })

  it("accepts empty string for comment", () => {
    const response = makeFeedbackResponse({ comment: "" })
    expect(FeedbackResponseSchema.parse(response).comment).toBe("")
  })

  it("accepts empty string for message", () => {
    const response = makeFeedbackResponse({ message: "" })
    expect(FeedbackResponseSchema.parse(response).message).toBe("")
  })
})

// ============================================================================
// API Function Tests
// ============================================================================

describe("API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // --------------------------------------------------------------------------
  // submitPairFeedback
  // --------------------------------------------------------------------------

  describe("submitPairFeedback", () => {
    it("returns the result from fetchDittoAPI", async () => {
      const response = makeFeedbackResponse()
      mockFetchDittoAPI.mockResolvedValue({ ok: response })

      const result = await submitPairFeedback({
        pairId: "pair-1",
        feedbackType: "like",
      })
      expect(result).toEqual({ ok: response })
    })

    it("calls fetchDittoAPI with correct URL builder containing pairId", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-xyz-789",
        kgId: "app_company%graph_owner",
        feedbackType: "like",
      })

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [urlBuilder] = mockFetchDittoAPI.mock.calls[0]
      expect(typeof urlBuilder).toBe("function")
      expect(urlBuilder("user123")).toBe(
        "/api/v4/users/user123/pairs/pair-xyz-789/feedback?kg=app_company%25graph_owner"
      )
    })

    it("passes FeedbackResponseSchema as the validation schema", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-1",
        feedbackType: "like",
      })

      const [, schema] = mockFetchDittoAPI.mock.calls[0]
      expect(schema).toBe(FeedbackResponseSchema)
    })

    it("uses POST method", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-1",
        feedbackType: "like",
      })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.method).toBe("POST")
    })

    it("sends feedbackType 'like' in body", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-1",
        feedbackType: "like",
      })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({ feedbackType: "like" })
    })

    it("sends feedbackType 'dislike' in body", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-1",
        feedbackType: "dislike",
      })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({ feedbackType: "dislike" })
    })

    it("includes comment in body when provided", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-1",
        feedbackType: "like",
        comment: "Very helpful!",
      })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({
        feedbackType: "like",
        comment: "Very helpful!",
      })
    })

    it("excludes comment from body when not provided", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-1",
        feedbackType: "dislike",
      })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({ feedbackType: "dislike" })
      expect("comment" in options.body).toBe(false)
    })

    it("excludes comment from body when comment is empty string", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-1",
        feedbackType: "like",
        comment: "",
      })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      // Empty string is falsy, so comment is excluded from body
      expect("comment" in options.body).toBe(false)
    })

    it("returns error result from fetchDittoAPI", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

      const result = await submitPairFeedback({
        pairId: "pair-1",
        feedbackType: "like",
      })
      expect(result).toEqual({ err: "Network error" })
    })

    it("builds URL with different user IDs", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-abc",
        feedbackType: "like",
      })

      const [urlBuilder] = mockFetchDittoAPI.mock.calls[0]
      expect(urlBuilder("alice")).toBe(
        "/api/v4/users/alice/pairs/pair-abc/feedback?kg="
      )
      expect(urlBuilder("bob")).toBe(
        "/api/v4/users/bob/pairs/pair-abc/feedback?kg="
      )
    })

    it("handles special characters in pairId", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-with-special/chars",
        feedbackType: "like",
      })

      const [urlBuilder] = mockFetchDittoAPI.mock.calls[0]
      expect(urlBuilder("u1")).toBe(
        "/api/v4/users/u1/pairs/pair-with-special/chars/feedback?kg="
      )
    })
  })

  // --------------------------------------------------------------------------
  // deletePairFeedback
  // --------------------------------------------------------------------------

  describe("deletePairFeedback", () => {
    it("returns the result from fetchDittoAPI", async () => {
      const response = makeFeedbackResponse()
      mockFetchDittoAPI.mockResolvedValue({ ok: response })

      const result = await deletePairFeedback({ pairId: "pair-1" })
      expect(result).toEqual({ ok: response })
    })

    it("calls fetchDittoAPI with correct URL builder containing pairId", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await deletePairFeedback({ pairId: "pair-del-456" })

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [urlBuilder] = mockFetchDittoAPI.mock.calls[0]
      expect(typeof urlBuilder).toBe("function")
      expect(urlBuilder("user999")).toBe(
        "/api/v4/users/user999/pairs/pair-del-456/feedback?kg="
      )
    })

    it("passes FeedbackResponseSchema as the validation schema", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await deletePairFeedback({ pairId: "pair-1" })

      const [, schema] = mockFetchDittoAPI.mock.calls[0]
      expect(schema).toBe(FeedbackResponseSchema)
    })

    it("uses DELETE method", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await deletePairFeedback({ pairId: "pair-1" })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.method).toBe("DELETE")
    })

    it("does not include a body in the request", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await deletePairFeedback({ pairId: "pair-1" })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toBeUndefined()
    })

    it("returns error result from fetchDittoAPI", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Not found" })

      const result = await deletePairFeedback({ pairId: "pair-1" })
      expect(result).toEqual({ err: "Not found" })
    })

    it("builds URL with different user IDs", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await deletePairFeedback({ pairId: "pair-xyz" })

      const [urlBuilder] = mockFetchDittoAPI.mock.calls[0]
      expect(urlBuilder("alice")).toBe(
        "/api/v4/users/alice/pairs/pair-xyz/feedback?kg="
      )
      expect(urlBuilder("bob")).toBe(
        "/api/v4/users/bob/pairs/pair-xyz/feedback?kg="
      )
    })

    it("uses the same URL pattern as submitPairFeedback", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeFeedbackResponse() })

      await submitPairFeedback({
        pairId: "pair-same",
        feedbackType: "like",
      })
      await deletePairFeedback({ pairId: "pair-same" })

      const [submitUrl] = mockFetchDittoAPI.mock.calls[0]
      const [deleteUrl] = mockFetchDittoAPI.mock.calls[1]
      expect(submitUrl("u1")).toBe(deleteUrl("u1"))
    })
  })
})
