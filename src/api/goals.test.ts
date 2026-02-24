import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  createGoal,
  deleteGoal,
  getActiveGoals,
  getGoals,
  GetGoalsResponseSchema,
  GoalSchema,
  GoalsPageResponseSchema,
  MAX_GOALS,
  swapGoalPriorities,
  updateGoal,
} from "./goals"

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

function makeGoal(
  overrides: Partial<z.infer<typeof GoalSchema>> = {}
): z.infer<typeof GoalSchema> {
  return {
    id: 1,
    user_id: 42,
    text: "Learn TypeScript",
    completed: false,
    priority: 1,
    created_at: "2026-01-15T10:00:00Z",
    updated_at: "2026-01-15T10:00:00Z",
    completed_at: null,
    ...overrides,
  }
}

// ============================================================================
// Schema Tests: GoalSchema
// ============================================================================

describe("GoalSchema", () => {
  it("parses a valid goal object", () => {
    const goal = makeGoal()
    expect(GoalSchema.parse(goal)).toEqual(goal)
  })

  it("parses a goal with completed_at set", () => {
    const goal = makeGoal({
      completed: true,
      completed_at: "2026-02-01T12:00:00Z",
    })
    expect(GoalSchema.parse(goal)).toEqual(goal)
  })

  it("parses a goal with completed_at as null", () => {
    const goal = makeGoal({ completed_at: null })
    expect(GoalSchema.parse(goal)).toEqual(goal)
  })

  it("parses a goal without completed_at (optional)", () => {
    const { completed_at: _, ...goalWithout } = makeGoal()
    const result = GoalSchema.parse(goalWithout)
    expect(result.id).toBe(1)
    expect(result.completed_at).toBeUndefined()
  })

  it("rejects missing required field: id", () => {
    const { id: _, ...goal } = makeGoal()
    const result = GoalSchema.safeParse(goal)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: user_id", () => {
    const { user_id: _, ...goal } = makeGoal()
    const result = GoalSchema.safeParse(goal)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: text", () => {
    const { text: _, ...goal } = makeGoal()
    const result = GoalSchema.safeParse(goal)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: completed", () => {
    const { completed: _, ...goal } = makeGoal()
    const result = GoalSchema.safeParse(goal)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: priority", () => {
    const { priority: _, ...goal } = makeGoal()
    const result = GoalSchema.safeParse(goal)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: created_at", () => {
    const { created_at: _, ...goal } = makeGoal()
    const result = GoalSchema.safeParse(goal)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: updated_at", () => {
    const { updated_at: _, ...goal } = makeGoal()
    const result = GoalSchema.safeParse(goal)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for id (string instead of number)", () => {
    const result = GoalSchema.safeParse({ ...makeGoal(), id: "not-a-number" })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for user_id (string instead of number)", () => {
    const result = GoalSchema.safeParse({ ...makeGoal(), user_id: "abc" })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for text (number instead of string)", () => {
    const result = GoalSchema.safeParse({ ...makeGoal(), text: 123 })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for completed (string instead of boolean)", () => {
    const result = GoalSchema.safeParse({ ...makeGoal(), completed: "yes" })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for priority (string instead of number)", () => {
    const result = GoalSchema.safeParse({ ...makeGoal(), priority: "high" })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for created_at (number instead of string)", () => {
    const result = GoalSchema.safeParse({ ...makeGoal(), created_at: 12345 })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for completed_at (number instead of string|null)", () => {
    const result = GoalSchema.safeParse({ ...makeGoal(), completed_at: 12345 })
    expect(result.success).toBe(false)
  })

  it("rejects an empty object", () => {
    const result = GoalSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = GoalSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined input", () => {
    const result = GoalSchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("strips unknown properties", () => {
    const goal = { ...makeGoal(), unknownField: "extra" }
    const result = GoalSchema.parse(goal)
    expect("unknownField" in result).toBe(false)
  })

  it("accepts zero values for numbers", () => {
    const goal = makeGoal({ id: 0, user_id: 0, priority: 0 })
    expect(GoalSchema.parse(goal)).toEqual(goal)
  })

  it("accepts empty string for text", () => {
    const goal = makeGoal({ text: "" })
    expect(GoalSchema.parse(goal)).toEqual(goal)
  })

  it("accepts negative priority", () => {
    const goal = makeGoal({ priority: -1 })
    expect(GoalSchema.parse(goal)).toEqual(goal)
  })
})

// ============================================================================
// Schema Tests: GetGoalsResponseSchema
// ============================================================================

describe("GetGoalsResponseSchema", () => {
  it("parses a valid response with goals", () => {
    const response = {
      goals: [makeGoal(), makeGoal({ id: 2, text: "Exercise" })],
    }
    const result = GetGoalsResponseSchema.parse(response)
    expect(result.goals).toHaveLength(2)
  })

  it("parses a response with empty goals array", () => {
    const result = GetGoalsResponseSchema.parse({ goals: [] })
    expect(result.goals).toEqual([])
  })

  it("rejects missing goals field", () => {
    const result = GetGoalsResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects goals as null", () => {
    const result = GetGoalsResponseSchema.safeParse({ goals: null })
    expect(result.success).toBe(false)
  })

  it("rejects goals containing invalid items", () => {
    const result = GetGoalsResponseSchema.safeParse({
      goals: [{ invalid: true }],
    })
    expect(result.success).toBe(false)
  })

  it("rejects non-object input", () => {
    const result = GetGoalsResponseSchema.safeParse("not an object")
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Schema Tests: GoalsPageResponseSchema
// ============================================================================

describe("GoalsPageResponseSchema", () => {
  it("parses a full paginated response", () => {
    const response = {
      items: [makeGoal()],
      page: 1,
      pageSize: 10,
      nextPage: 2,
      prevPage: null,
    }
    const result = GoalsPageResponseSchema.parse(response)
    expect(result.items).toHaveLength(1)
    expect(result.page).toBe(1)
    expect(result.pageSize).toBe(10)
    expect(result.nextPage).toBe(2)
    expect(result.prevPage).toBeNull()
  })

  it("parses a response with null items", () => {
    const result = GoalsPageResponseSchema.parse({ items: null })
    expect(result.items).toBeNull()
  })

  it("parses a response with only items (optional pagination fields)", () => {
    const result = GoalsPageResponseSchema.parse({ items: [makeGoal()] })
    expect(result.items).toHaveLength(1)
    expect(result.page).toBeUndefined()
    expect(result.pageSize).toBeUndefined()
    expect(result.nextPage).toBeUndefined()
    expect(result.prevPage).toBeUndefined()
  })

  it("parses an empty items array", () => {
    const result = GoalsPageResponseSchema.parse({ items: [] })
    expect(result.items).toEqual([])
  })

  it("parses a response with null nextPage and prevPage", () => {
    const response = {
      items: [],
      page: 1,
      pageSize: 10,
      nextPage: null,
      prevPage: null,
    }
    const result = GoalsPageResponseSchema.parse(response)
    expect(result.nextPage).toBeNull()
    expect(result.prevPage).toBeNull()
  })

  it("rejects missing items field", () => {
    const result = GoalsPageResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects items with invalid goal objects", () => {
    const result = GoalsPageResponseSchema.safeParse({ items: [{ bad: true }] })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for page (string instead of number)", () => {
    const result = GoalsPageResponseSchema.safeParse({
      items: [],
      page: "one",
    })
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Constants
// ============================================================================

describe("MAX_GOALS", () => {
  it("is set to 10", () => {
    expect(MAX_GOALS).toBe(10)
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
  // getGoals
  // --------------------------------------------------------------------------

  describe("getGoals", () => {
    it("returns goals from paginated response", async () => {
      const goals = [makeGoal(), makeGoal({ id: 2 })]
      mockFetchDittoAPIOrThrow.mockResolvedValue({ items: goals })

      const result = await getGoals()
      expect(result).toEqual(goals)
    })

    it("calls fetchDittoAPIOrThrow with correct URL builder and schema", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ items: [] })

      await getGoals()

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(typeof urlBuilder).toBe("function")
      expect(urlBuilder("user123")).toBe("/api/v4/users/user123/goals")
      expect(schema).toBe(GoalsPageResponseSchema)
    })

    it("returns empty array when items is null", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ items: null })

      const result = await getGoals()
      expect(result).toEqual([])
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Network error"))

      await expect(getGoals()).rejects.toThrow("Network error")
    })
  })

  // --------------------------------------------------------------------------
  // getActiveGoals
  // --------------------------------------------------------------------------

  describe("getActiveGoals", () => {
    it("returns active goals", async () => {
      const goals = [makeGoal()]
      mockFetchDittoAPIOrThrow.mockResolvedValue({ goals })

      const result = await getActiveGoals()
      expect(result).toEqual(goals)
    })

    it("uses default limit of MAX_GOALS", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ goals: [] })

      await getActiveGoals()

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe(
        `/api/v4/users/u1/goals/active?limit=${MAX_GOALS}`
      )
    })

    it("uses custom limit when provided", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ goals: [] })

      await getActiveGoals(5)

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/goals/active?limit=5")
    })

    it("calls fetchDittoAPIOrThrow with GetGoalsResponseSchema", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ goals: [] })

      await getActiveGoals()

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(schema).toBe(GetGoalsResponseSchema)
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Unauthorized"))

      await expect(getActiveGoals()).rejects.toThrow("Unauthorized")
    })
  })

  // --------------------------------------------------------------------------
  // createGoal
  // --------------------------------------------------------------------------

  describe("createGoal", () => {
    it("returns the created goal", async () => {
      const goal = makeGoal({ text: "New goal" })
      mockFetchDittoAPIOrThrow.mockResolvedValue(goal)

      const result = await createGoal("New goal")
      expect(result).toEqual(goal)
    })

    it("calls fetchDittoAPIOrThrow with POST method and text body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeGoal())

      await createGoal("Write tests")

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder, schema, options] =
        mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/goals")
      expect(schema).toBe(GoalSchema)
      expect(options).toEqual({ method: "POST", body: { text: "Write tests" } })
    })

    it("sends the exact text provided", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeGoal())

      await createGoal("Goal with special chars: <>&\"'")

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body.text).toBe("Goal with special chars: <>&\"'")
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Create failed"))

      await expect(createGoal("test")).rejects.toThrow("Create failed")
    })
  })

  // --------------------------------------------------------------------------
  // updateGoal
  // --------------------------------------------------------------------------

  describe("updateGoal", () => {
    it("returns the updated goal", async () => {
      const updated = makeGoal({ text: "Updated text" })
      mockFetchDittoAPIOrThrow.mockResolvedValue(updated)

      const result = await updateGoal(1, { text: "Updated text" })
      expect(result).toEqual(updated)
    })

    it("calls fetchDittoAPIOrThrow with PATCH method and goal ID in URL", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeGoal())

      await updateGoal(42, { text: "Updated" })

      const [urlBuilder, schema, options] =
        mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/goals/42")
      expect(schema).toBe(GoalSchema)
      expect(options.method).toBe("PATCH")
    })

    it("sends text update in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeGoal())

      await updateGoal(1, { text: "New text" })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ text: "New text" })
    })

    it("sends completed update in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeGoal())

      await updateGoal(1, { completed: true })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ completed: true })
    })

    it("sends priority update in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeGoal())

      await updateGoal(1, { priority: 5 })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ priority: 5 })
    })

    it("sends multiple fields in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeGoal())

      await updateGoal(1, { text: "Done", completed: true, priority: 0 })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({
        text: "Done",
        completed: true,
        priority: 0,
      })
    })

    it("sends empty updates object", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeGoal())

      await updateGoal(1, {})

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({})
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Update failed"))

      await expect(updateGoal(1, { text: "x" })).rejects.toThrow(
        "Update failed"
      )
    })
  })

  // --------------------------------------------------------------------------
  // swapGoalPriorities
  // --------------------------------------------------------------------------

  describe("swapGoalPriorities", () => {
    it("calls fetchDittoAPIOrThrow with correct URL and body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await swapGoalPriorities(1, 2)

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/goals/swap-priorities")
      expect(options.method).toBe("POST")
      expect(options.body).toEqual({ goal_id_1: 1, goal_id_2: 2 })
    })

    it("returns void on success", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      const result = await swapGoalPriorities(1, 2)
      expect(result).toBeUndefined()
    })

    it("uses z.unknown() as the response schema", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await swapGoalPriorities(1, 2)

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      // z.unknown() accepts any input
      expect(schema.safeParse("anything").success).toBe(true)
      expect(schema.safeParse(null).success).toBe(true)
      expect(schema.safeParse(42).success).toBe(true)
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Swap failed"))

      await expect(swapGoalPriorities(1, 2)).rejects.toThrow("Swap failed")
    })
  })

  // --------------------------------------------------------------------------
  // deleteGoal
  // --------------------------------------------------------------------------

  describe("deleteGoal", () => {
    it("calls fetchDittoAPIOrThrow with DELETE method and goal ID", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await deleteGoal(99)

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/goals/99")
      expect(options.method).toBe("DELETE")
    })

    it("returns void on success", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      const result = await deleteGoal(1)
      expect(result).toBeUndefined()
    })

    it("uses z.unknown() as the response schema", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await deleteGoal(1)

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(schema.safeParse(null).success).toBe(true)
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Delete failed"))

      await expect(deleteGoal(1)).rejects.toThrow("Delete failed")
    })
  })
})
