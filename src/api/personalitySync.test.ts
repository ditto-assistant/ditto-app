import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  PersonalityJobStatusSchema,
  PersonalityRateLimitSchema,
  triggerPersonalityAssessment,
} from "./personalitySync"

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

function makeJobStatus(
  overrides: Partial<z.infer<typeof PersonalityJobStatusSchema>["status"]> = {}
): z.infer<typeof PersonalityJobStatusSchema> {
  return {
    status: {
      userId: "user-123",
      status: "completed",
      ...overrides,
    },
  }
}

function makeRateLimit(
  overrides: Partial<
    z.infer<typeof PersonalityRateLimitSchema>["rateLimit"]
  > = {}
): z.infer<typeof PersonalityRateLimitSchema> {
  return {
    rateLimit: {
      canRun: true,
      hoursRemaining: 0,
      ...overrides,
    },
  }
}

// ============================================================================
// Schema Tests: PersonalityJobStatusSchema
// ============================================================================

describe("PersonalityJobStatusSchema", () => {
  it("parses a minimal valid job status", () => {
    const data = makeJobStatus()
    expect(PersonalityJobStatusSchema.parse(data)).toEqual(data)
  })

  it("parses a job status with all optional fields", () => {
    const data = makeJobStatus({
      lastAssessmentTime: "2026-02-20T10:00:00Z",
      messageCount: 150,
      errorMessage: "something went wrong",
      startedAt: "2026-02-20T09:00:00Z",
      completedAt: "2026-02-20T10:00:00Z",
    })
    expect(PersonalityJobStatusSchema.parse(data)).toEqual(data)
  })

  it("parses a job status without optional fields", () => {
    const data = { status: { userId: "u1", status: "pending" } }
    const result = PersonalityJobStatusSchema.parse(data)
    expect(result.status.userId).toBe("u1")
    expect(result.status.status).toBe("pending")
    expect(result.status.lastAssessmentTime).toBeUndefined()
    expect(result.status.messageCount).toBeUndefined()
    expect(result.status.errorMessage).toBeUndefined()
    expect(result.status.startedAt).toBeUndefined()
    expect(result.status.completedAt).toBeUndefined()
  })

  it("rejects missing required field: userId", () => {
    const result = PersonalityJobStatusSchema.safeParse({
      status: { status: "completed" },
    })
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: status (inner)", () => {
    const result = PersonalityJobStatusSchema.safeParse({
      status: { userId: "u1" },
    })
    expect(result.success).toBe(false)
  })

  it("rejects missing top-level status field", () => {
    const result = PersonalityJobStatusSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for userId (number instead of string)", () => {
    const result = PersonalityJobStatusSchema.safeParse({
      status: { userId: 123, status: "running" },
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for status (number instead of string)", () => {
    const result = PersonalityJobStatusSchema.safeParse({
      status: { userId: "u1", status: 42 },
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for messageCount (string instead of number)", () => {
    const result = PersonalityJobStatusSchema.safeParse({
      status: { userId: "u1", status: "done", messageCount: "many" },
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for lastAssessmentTime (number instead of string)", () => {
    const result = PersonalityJobStatusSchema.safeParse({
      status: { userId: "u1", status: "done", lastAssessmentTime: 12345 },
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for errorMessage (boolean instead of string)", () => {
    const result = PersonalityJobStatusSchema.safeParse({
      status: { userId: "u1", status: "done", errorMessage: true },
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for startedAt (number instead of string)", () => {
    const result = PersonalityJobStatusSchema.safeParse({
      status: { userId: "u1", status: "done", startedAt: 999 },
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for completedAt (boolean instead of string)", () => {
    const result = PersonalityJobStatusSchema.safeParse({
      status: { userId: "u1", status: "done", completedAt: false },
    })
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = PersonalityJobStatusSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined input", () => {
    const result = PersonalityJobStatusSchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("rejects non-object input", () => {
    const result = PersonalityJobStatusSchema.safeParse("not an object")
    expect(result.success).toBe(false)
  })

  it("rejects an empty object", () => {
    const result = PersonalityJobStatusSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("strips unknown properties from inner status", () => {
    const data = {
      status: { userId: "u1", status: "done", unknownField: "extra" },
    }
    const result = PersonalityJobStatusSchema.parse(data)
    expect("unknownField" in result.status).toBe(false)
  })

  it("accepts empty string for userId", () => {
    const data = makeJobStatus({ userId: "" })
    expect(PersonalityJobStatusSchema.parse(data)).toEqual(data)
  })

  it("accepts zero for messageCount", () => {
    const data = makeJobStatus({ messageCount: 0 })
    expect(PersonalityJobStatusSchema.parse(data)).toEqual(data)
  })

  it("accepts empty string for errorMessage", () => {
    const data = makeJobStatus({ errorMessage: "" })
    expect(PersonalityJobStatusSchema.parse(data)).toEqual(data)
  })
})

// ============================================================================
// Schema Tests: PersonalityRateLimitSchema
// ============================================================================

describe("PersonalityRateLimitSchema", () => {
  it("parses a minimal valid rate limit (canRun true)", () => {
    const data = makeRateLimit()
    expect(PersonalityRateLimitSchema.parse(data)).toEqual(data)
  })

  it("parses a rate limit with all optional fields", () => {
    const data = makeRateLimit({
      canRun: false,
      lastAssessmentTime: "2026-02-19T08:00:00Z",
      hoursRemaining: 23.5,
    })
    expect(PersonalityRateLimitSchema.parse(data)).toEqual(data)
  })

  it("parses a rate limit without optional lastAssessmentTime", () => {
    const data = { rateLimit: { canRun: true, hoursRemaining: 0 } }
    const result = PersonalityRateLimitSchema.parse(data)
    expect(result.rateLimit.canRun).toBe(true)
    expect(result.rateLimit.hoursRemaining).toBe(0)
    expect(result.rateLimit.lastAssessmentTime).toBeUndefined()
  })

  it("rejects missing required field: canRun", () => {
    const result = PersonalityRateLimitSchema.safeParse({
      rateLimit: { hoursRemaining: 0 },
    })
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: hoursRemaining", () => {
    const result = PersonalityRateLimitSchema.safeParse({
      rateLimit: { canRun: true },
    })
    expect(result.success).toBe(false)
  })

  it("rejects missing top-level rateLimit field", () => {
    const result = PersonalityRateLimitSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for canRun (string instead of boolean)", () => {
    const result = PersonalityRateLimitSchema.safeParse({
      rateLimit: { canRun: "yes", hoursRemaining: 0 },
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for hoursRemaining (string instead of number)", () => {
    const result = PersonalityRateLimitSchema.safeParse({
      rateLimit: { canRun: true, hoursRemaining: "zero" },
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for lastAssessmentTime (number instead of string)", () => {
    const result = PersonalityRateLimitSchema.safeParse({
      rateLimit: { canRun: true, hoursRemaining: 0, lastAssessmentTime: 999 },
    })
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = PersonalityRateLimitSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined input", () => {
    const result = PersonalityRateLimitSchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("rejects non-object input", () => {
    const result = PersonalityRateLimitSchema.safeParse(42)
    expect(result.success).toBe(false)
  })

  it("strips unknown properties from inner rateLimit", () => {
    const data = {
      rateLimit: { canRun: true, hoursRemaining: 0, extra: "field" },
    }
    const result = PersonalityRateLimitSchema.parse(data)
    expect("extra" in result.rateLimit).toBe(false)
  })

  it("accepts zero for hoursRemaining", () => {
    const data = makeRateLimit({ hoursRemaining: 0 })
    expect(PersonalityRateLimitSchema.parse(data)).toEqual(data)
  })

  it("accepts negative hoursRemaining", () => {
    const data = makeRateLimit({ hoursRemaining: -1 })
    expect(PersonalityRateLimitSchema.parse(data)).toEqual(data)
  })

  it("accepts fractional hoursRemaining", () => {
    const data = makeRateLimit({ hoursRemaining: 11.75 })
    expect(PersonalityRateLimitSchema.parse(data)).toEqual(data)
  })
})

// ============================================================================
// API Function Tests
// ============================================================================

describe("triggerPersonalityAssessment", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("calls fetchDittoAPI with correct URL builder", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { success: true, message: "Started", status: "running" },
    })

    await triggerPersonalityAssessment()

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const [urlBuilder] = mockFetchDittoAPI.mock.calls[0]
    expect(typeof urlBuilder).toBe("function")
    expect(urlBuilder("user-abc")).toBe(
      "/api/v4/users/user-abc/personality/assessment"
    )
  })

  it("passes the response schema as second argument", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { success: true, message: "ok", status: "started" },
    })

    await triggerPersonalityAssessment()

    const [, schema] = mockFetchDittoAPI.mock.calls[0]
    // Verify the schema matches TriggerPersonalityResponseSchema structure
    const validData = {
      success: true,
      message: "Assessment started",
      jobId: "job-1",
      status: "running",
    }
    expect(schema.safeParse(validData).success).toBe(true)
  })

  it("uses POST method with force=false by default", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { success: true, message: "ok", status: "started" },
    })

    await triggerPersonalityAssessment()

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options).toEqual({ method: "POST", body: { force: false } })
  })

  it("uses POST method with force=true when specified", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { success: true, message: "ok", status: "started" },
    })

    await triggerPersonalityAssessment(true)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options).toEqual({ method: "POST", body: { force: true } })
  })

  it("returns the Result from fetchDittoAPI on success", async () => {
    const expected = {
      ok: {
        success: true,
        message: "Assessment started",
        jobId: "job-123",
        status: "running",
      },
    }
    mockFetchDittoAPI.mockResolvedValue(expected)

    const result = await triggerPersonalityAssessment()
    expect(result).toEqual(expected)
  })

  it("returns error Result from fetchDittoAPI", async () => {
    const expected = { err: "HTTP 429: Rate limited" }
    mockFetchDittoAPI.mockResolvedValue(expected)

    const result = await triggerPersonalityAssessment()
    expect(result).toEqual(expected)
  })

  it("propagates exceptions from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockRejectedValue(new Error("Network error"))

    await expect(triggerPersonalityAssessment()).rejects.toThrow(
      "Network error"
    )
  })

  it("passes force=false explicitly when called with false", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { success: true, message: "ok", status: "ok" },
    })

    await triggerPersonalityAssessment(false)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body.force).toBe(false)
  })

  // --------------------------------------------------------------------------
  // TriggerPersonalityResponseSchema validation (via the schema argument)
  // --------------------------------------------------------------------------

  describe("TriggerPersonalityResponseSchema (via schema arg)", () => {
    async function getResponseSchema() {
      mockFetchDittoAPI.mockResolvedValue({ ok: {} })
      await triggerPersonalityAssessment()
      return mockFetchDittoAPI.mock.calls[0][1]
    }

    it("accepts a response with all fields", async () => {
      const schema = await getResponseSchema()
      const result = schema.safeParse({
        success: true,
        message: "Assessment started",
        jobId: "job-1",
        status: "running",
      })
      expect(result.success).toBe(true)
    })

    it("accepts a response without optional jobId", async () => {
      const schema = await getResponseSchema()
      const result = schema.safeParse({
        success: false,
        message: "Rate limited",
        status: "rejected",
      })
      expect(result.success).toBe(true)
    })

    it("rejects missing required field: success", async () => {
      const schema = await getResponseSchema()
      const result = schema.safeParse({
        message: "ok",
        status: "running",
      })
      expect(result.success).toBe(false)
    })

    it("rejects missing required field: message", async () => {
      const schema = await getResponseSchema()
      const result = schema.safeParse({
        success: true,
        status: "running",
      })
      expect(result.success).toBe(false)
    })

    it("rejects missing required field: status", async () => {
      const schema = await getResponseSchema()
      const result = schema.safeParse({
        success: true,
        message: "ok",
      })
      expect(result.success).toBe(false)
    })

    it("rejects wrong type for success (string instead of boolean)", async () => {
      const schema = await getResponseSchema()
      const result = schema.safeParse({
        success: "true",
        message: "ok",
        status: "running",
      })
      expect(result.success).toBe(false)
    })

    it("rejects wrong type for message (number instead of string)", async () => {
      const schema = await getResponseSchema()
      const result = schema.safeParse({
        success: true,
        message: 123,
        status: "running",
      })
      expect(result.success).toBe(false)
    })

    it("rejects wrong type for jobId (number instead of string)", async () => {
      const schema = await getResponseSchema()
      const result = schema.safeParse({
        success: true,
        message: "ok",
        jobId: 123,
        status: "running",
      })
      expect(result.success).toBe(false)
    })

    it("rejects wrong type for status (boolean instead of string)", async () => {
      const schema = await getResponseSchema()
      const result = schema.safeParse({
        success: true,
        message: "ok",
        status: true,
      })
      expect(result.success).toBe(false)
    })

    it("rejects null input", async () => {
      const schema = await getResponseSchema()
      expect(schema.safeParse(null).success).toBe(false)
    })

    it("rejects empty object", async () => {
      const schema = await getResponseSchema()
      expect(schema.safeParse({}).success).toBe(false)
    })

    it("strips unknown properties", async () => {
      const schema = await getResponseSchema()
      const result = schema.parse({
        success: true,
        message: "ok",
        status: "done",
        extra: "field",
      })
      expect("extra" in result).toBe(false)
    })
  })
})
