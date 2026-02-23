import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  addThoughtTrainItem,
  createThoughtTrain,
  createThoughtTrainEdge,
  deleteThoughtTrain,
  deleteThoughtTrainEdge,
  GetThoughtTrainsResponseSchema,
  MAX_THOUGHT_TRAINS,
  removeThoughtTrainItem,
  setActiveThoughtTrain,
  updateItemPosition,
  updateNoteContent,
  updateThoughtTrain,
} from "./thoughtTrains"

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

function makeItem(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 1,
    thought_train_id: 10,
    item_type: "subject" as const,
    reference_id: "ref-1",
    label: "Test Subject",
    position: 0,
    x: 100,
    y: 200,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  }
}

function makeEdge(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 1,
    thought_train_id: 10,
    source_item_id: 1,
    target_item_id: 2,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  }
}

function makeTrain(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 10,
    user_id: 1,
    name: "My Train",
    is_active: false,
    items: [makeItem()],
    edges: [makeEdge()],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    ...overrides,
  }
}

// ============================================================================
// Tests: Zod Schemas
// ============================================================================

describe("Zod schemas", () => {
  describe("GetThoughtTrainsResponseSchema", () => {
    it("should parse a valid response with trains, items, and edges", () => {
      const data = {
        thought_trains: [makeTrain()],
      }
      const result = GetThoughtTrainsResponseSchema.parse(data)
      expect(result.thought_trains).toHaveLength(1)
      expect(result.thought_trains[0].name).toBe("My Train")
      expect(result.thought_trains[0].items).toHaveLength(1)
      expect(result.thought_trains[0].edges).toHaveLength(1)
    })

    it("should parse an empty trains array", () => {
      const result = GetThoughtTrainsResponseSchema.parse({
        thought_trains: [],
      })
      expect(result.thought_trains).toHaveLength(0)
    })

    it("should parse a train with no items or edges", () => {
      const data = {
        thought_trains: [makeTrain({ items: [], edges: [] })],
      }
      const result = GetThoughtTrainsResponseSchema.parse(data)
      expect(result.thought_trains[0].items).toHaveLength(0)
      expect(result.thought_trains[0].edges).toHaveLength(0)
    })

    it("should parse a train with multiple items and edges", () => {
      const data = {
        thought_trains: [
          makeTrain({
            items: [
              makeItem({ id: 1 }),
              makeItem({ id: 2 }),
              makeItem({ id: 3 }),
            ],
            edges: [makeEdge({ id: 1 }), makeEdge({ id: 2 })],
          }),
        ],
      }
      const result = GetThoughtTrainsResponseSchema.parse(data)
      expect(result.thought_trains[0].items).toHaveLength(3)
      expect(result.thought_trains[0].edges).toHaveLength(2)
    })

    it("should reject missing thought_trains field", () => {
      expect(() => GetThoughtTrainsResponseSchema.parse({})).toThrow()
    })

    it("should reject thought_trains as non-array", () => {
      expect(() =>
        GetThoughtTrainsResponseSchema.parse({ thought_trains: "not-array" })
      ).toThrow()
    })

    it("should reject a train missing required fields", () => {
      expect(() =>
        GetThoughtTrainsResponseSchema.parse({
          thought_trains: [{ id: 1, name: "Incomplete" }],
        })
      ).toThrow()
    })
  })

  describe("ThoughtTrainItem schema", () => {
    it("should accept all valid item_type values", () => {
      for (const itemType of ["subject", "memory", "note"]) {
        const data = {
          thought_trains: [
            makeTrain({ items: [makeItem({ item_type: itemType })] }),
          ],
        }
        const result = GetThoughtTrainsResponseSchema.parse(data)
        expect(result.thought_trains[0].items[0].item_type).toBe(itemType)
      }
    })

    it("should reject an invalid item_type", () => {
      expect(() =>
        GetThoughtTrainsResponseSchema.parse({
          thought_trains: [
            makeTrain({ items: [makeItem({ item_type: "invalid" })] }),
          ],
        })
      ).toThrow()
    })

    it("should allow optional content field", () => {
      const withContent = {
        thought_trains: [
          makeTrain({ items: [makeItem({ content: "Some note text" })] }),
        ],
      }
      const result = GetThoughtTrainsResponseSchema.parse(withContent)
      expect(result.thought_trains[0].items[0].content).toBe("Some note text")
    })

    it("should accept items without content field", () => {
      const item = makeItem()
      // content is not set in makeItem by default
      const data = { thought_trains: [makeTrain({ items: [item] })] }
      const result = GetThoughtTrainsResponseSchema.parse(data)
      expect(result.thought_trains[0].items[0].content).toBeUndefined()
    })

    it("should reject non-numeric coordinates", () => {
      expect(() =>
        GetThoughtTrainsResponseSchema.parse({
          thought_trains: [
            makeTrain({ items: [makeItem({ x: "not-a-number" })] }),
          ],
        })
      ).toThrow()
    })

    it("should reject non-string reference_id", () => {
      expect(() =>
        GetThoughtTrainsResponseSchema.parse({
          thought_trains: [
            makeTrain({ items: [makeItem({ reference_id: 123 })] }),
          ],
        })
      ).toThrow()
    })
  })

  describe("ThoughtTrainEdge schema", () => {
    it("should reject non-numeric source_item_id", () => {
      expect(() =>
        GetThoughtTrainsResponseSchema.parse({
          thought_trains: [
            makeTrain({ edges: [makeEdge({ source_item_id: "bad" })] }),
          ],
        })
      ).toThrow()
    })

    it("should reject non-numeric target_item_id", () => {
      expect(() =>
        GetThoughtTrainsResponseSchema.parse({
          thought_trains: [
            makeTrain({ edges: [makeEdge({ target_item_id: "bad" })] }),
          ],
        })
      ).toThrow()
    })

    it("should reject edge missing created_at", () => {
      const badEdge = { ...makeEdge() }
      delete (badEdge as Record<string, unknown>).created_at
      expect(() =>
        GetThoughtTrainsResponseSchema.parse({
          thought_trains: [makeTrain({ edges: [badEdge] })],
        })
      ).toThrow()
    })
  })

  describe("ThoughtTrain schema", () => {
    it("should parse is_active as true", () => {
      const data = {
        thought_trains: [makeTrain({ is_active: true })],
      }
      const result = GetThoughtTrainsResponseSchema.parse(data)
      expect(result.thought_trains[0].is_active).toBe(true)
    })

    it("should reject is_active as string", () => {
      expect(() =>
        GetThoughtTrainsResponseSchema.parse({
          thought_trains: [makeTrain({ is_active: "yes" })],
        })
      ).toThrow()
    })

    it("should reject non-numeric user_id", () => {
      expect(() =>
        GetThoughtTrainsResponseSchema.parse({
          thought_trains: [makeTrain({ user_id: "abc" })],
        })
      ).toThrow()
    })
  })
})

// ============================================================================
// Tests: Constants
// ============================================================================

describe("constants", () => {
  it("should export MAX_THOUGHT_TRAINS as 10", () => {
    expect(MAX_THOUGHT_TRAINS).toBe(10)
  })
})

// ============================================================================
// Tests: API Functions
// ============================================================================

describe("API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // --------------------------------------------------------------------------
  // createThoughtTrain
  // --------------------------------------------------------------------------

  describe("createThoughtTrain", () => {
    it("should call fetchDittoAPIOrThrow with POST and name in body", async () => {
      const mockTrain = makeTrain({ name: "New Train" })
      mockFetchDittoAPIOrThrow.mockResolvedValue(mockTrain)

      const result = await createThoughtTrain("New Train")

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
      const [urlFn, schema, options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(typeof urlFn).toBe("function")
      expect(urlFn("user-123")).toBe("/api/v4/users/user-123/thought-trains")
      expect(options.method).toBe("POST")
      expect(options.body).toEqual({ name: "New Train" })
      expect(result).toEqual(mockTrain)
    })

    it("should propagate errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Network error"))

      await expect(createThoughtTrain("Test")).rejects.toThrow("Network error")
    })
  })

  // --------------------------------------------------------------------------
  // updateThoughtTrain
  // --------------------------------------------------------------------------

  describe("updateThoughtTrain", () => {
    it("should call with PATCH method and updates body", async () => {
      const mockTrain = makeTrain({ name: "Renamed" })
      mockFetchDittoAPIOrThrow.mockResolvedValue(mockTrain)

      const result = await updateThoughtTrain(10, { name: "Renamed" })

      const [urlFn, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("u1")).toBe("/api/v4/users/u1/thought-trains/10")
      expect(options.method).toBe("PATCH")
      expect(options.body).toEqual({ name: "Renamed" })
      expect(result).toEqual(mockTrain)
    })

    it("should send empty updates object", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeTrain())

      await updateThoughtTrain(5, {})

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({})
    })

    it("should include trainId in URL path", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeTrain())

      await updateThoughtTrain(42, { name: "Test" })

      const [urlFn] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("abc")).toBe("/api/v4/users/abc/thought-trains/42")
    })
  })

  // --------------------------------------------------------------------------
  // deleteThoughtTrain
  // --------------------------------------------------------------------------

  describe("deleteThoughtTrain", () => {
    it("should call with DELETE method", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await deleteThoughtTrain(10)

      const [urlFn, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("u1")).toBe("/api/v4/users/u1/thought-trains/10")
      expect(options.method).toBe("DELETE")
    })

    it("should return void", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      const result = await deleteThoughtTrain(5)

      expect(result).toBeUndefined()
    })

    it("should use z.unknown() schema for response", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await deleteThoughtTrain(1)

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      // z.unknown() should accept anything
      expect(schema.parse("anything")).toBe("anything")
      expect(schema.parse(null)).toBeNull()
      expect(schema.parse(42)).toBe(42)
    })
  })

  // --------------------------------------------------------------------------
  // addThoughtTrainItem
  // --------------------------------------------------------------------------

  describe("addThoughtTrainItem", () => {
    it("should call with POST and item payload for a subject", async () => {
      const mockItem = makeItem()
      mockFetchDittoAPIOrThrow.mockResolvedValue(mockItem)

      const item = {
        item_type: "subject" as const,
        reference_id: "ref-1",
        label: "My Subject",
      }
      const result = await addThoughtTrainItem(10, item)

      const [urlFn, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("u1")).toBe("/api/v4/users/u1/thought-trains/10/items")
      expect(options.method).toBe("POST")
      expect(options.body).toEqual(item)
      expect(result).toEqual(mockItem)
    })

    it("should include optional x, y coordinates in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeItem())

      const item = {
        item_type: "memory" as const,
        reference_id: "mem-1",
        label: "Memory",
        x: 50,
        y: 75,
      }
      await addThoughtTrainItem(10, item)

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body.x).toBe(50)
      expect(options.body.y).toBe(75)
    })

    it("should include optional content for notes", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(
        makeItem({ item_type: "note" })
      )

      const item = {
        item_type: "note" as const,
        reference_id: "note-1",
        label: "Note Title",
        content: "Note body text",
      }
      await addThoughtTrainItem(10, item)

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body.content).toBe("Note body text")
    })

    it("should propagate errors", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(
        new Error("HTTP 400: Bad request")
      )

      await expect(
        addThoughtTrainItem(10, {
          item_type: "subject",
          reference_id: "ref",
          label: "Label",
        })
      ).rejects.toThrow("HTTP 400: Bad request")
    })
  })

  // --------------------------------------------------------------------------
  // removeThoughtTrainItem
  // --------------------------------------------------------------------------

  describe("removeThoughtTrainItem", () => {
    it("should call with DELETE and correct URL path", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await removeThoughtTrainItem(10, 5)

      const [urlFn, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("u1")).toBe("/api/v4/users/u1/thought-trains/10/items/5")
      expect(options.method).toBe("DELETE")
    })

    it("should return void", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      const result = await removeThoughtTrainItem(10, 1)

      expect(result).toBeUndefined()
    })
  })

  // --------------------------------------------------------------------------
  // updateItemPosition
  // --------------------------------------------------------------------------

  describe("updateItemPosition", () => {
    it("should call with PATCH and x,y in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await updateItemPosition(10, 5, 300, 400)

      const [urlFn, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("u1")).toBe(
        "/api/v4/users/u1/thought-trains/10/items/5/position"
      )
      expect(options.method).toBe("PATCH")
      expect(options.body).toEqual({ x: 300, y: 400 })
    })

    it("should handle zero coordinates", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await updateItemPosition(1, 2, 0, 0)

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ x: 0, y: 0 })
    })

    it("should handle negative coordinates", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await updateItemPosition(1, 2, -100, -200)

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ x: -100, y: -200 })
    })
  })

  // --------------------------------------------------------------------------
  // createThoughtTrainEdge
  // --------------------------------------------------------------------------

  describe("createThoughtTrainEdge", () => {
    it("should call with POST and source/target IDs in body", async () => {
      const mockEdge = makeEdge()
      mockFetchDittoAPIOrThrow.mockResolvedValue(mockEdge)

      const result = await createThoughtTrainEdge(10, 1, 2)

      const [urlFn, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("u1")).toBe("/api/v4/users/u1/thought-trains/10/edges")
      expect(options.method).toBe("POST")
      expect(options.body).toEqual({
        source_item_id: 1,
        target_item_id: 2,
      })
      expect(result).toEqual(mockEdge)
    })

    it("should propagate errors", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Conflict"))

      await expect(createThoughtTrainEdge(10, 1, 2)).rejects.toThrow("Conflict")
    })
  })

  // --------------------------------------------------------------------------
  // deleteThoughtTrainEdge
  // --------------------------------------------------------------------------

  describe("deleteThoughtTrainEdge", () => {
    it("should call with DELETE and correct URL path", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await deleteThoughtTrainEdge(10, 3)

      const [urlFn, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("u1")).toBe("/api/v4/users/u1/thought-trains/10/edges/3")
      expect(options.method).toBe("DELETE")
    })

    it("should return void", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      const result = await deleteThoughtTrainEdge(10, 1)

      expect(result).toBeUndefined()
    })
  })

  // --------------------------------------------------------------------------
  // setActiveThoughtTrain
  // --------------------------------------------------------------------------

  describe("setActiveThoughtTrain", () => {
    it("should call with POST and thought_train_id in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await setActiveThoughtTrain(10)

      const [urlFn, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("u1")).toBe("/api/v4/users/u1/thought-trains/set-active")
      expect(options.method).toBe("POST")
      expect(options.body).toEqual({ thought_train_id: 10 })
    })

    it("should allow null to deactivate all trains", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await setActiveThoughtTrain(null)

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ thought_train_id: null })
    })

    it("should return void", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      const result = await setActiveThoughtTrain(5)

      expect(result).toBeUndefined()
    })
  })

  // --------------------------------------------------------------------------
  // updateNoteContent
  // --------------------------------------------------------------------------

  describe("updateNoteContent", () => {
    it("should call with PATCH and content + label in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await updateNoteContent(10, 5, "Updated content", "Updated title")

      const [urlFn, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("u1")).toBe(
        "/api/v4/users/u1/thought-trains/10/items/5/content"
      )
      expect(options.method).toBe("PATCH")
      expect(options.body).toEqual({
        content: "Updated content",
        label: "Updated title",
      })
    })

    it("should handle empty content string", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await updateNoteContent(1, 2, "", "Empty Note")

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body.content).toBe("")
    })

    it("should return void", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      const result = await updateNoteContent(1, 2, "content", "label")

      expect(result).toBeUndefined()
    })

    it("should propagate errors", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Not found"))

      await expect(
        updateNoteContent(1, 999, "content", "label")
      ).rejects.toThrow("Not found")
    })
  })

  // --------------------------------------------------------------------------
  // URL builder patterns
  // --------------------------------------------------------------------------

  describe("URL builder patterns", () => {
    it("should include userId from the URL builder function for all endpoints", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeTrain())

      await createThoughtTrain("Test")

      const [urlFn] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlFn("user-abc")).toContain("user-abc")
      expect(urlFn("user-xyz")).toContain("user-xyz")
    })

    it("should pass a Zod schema as the second argument for typed endpoints", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeTrain())

      await createThoughtTrain("Test")

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      // ThoughtTrainSchema should reject invalid data
      expect(() => schema.parse({ invalid: true })).toThrow()
    })
  })
})
