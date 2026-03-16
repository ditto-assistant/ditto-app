import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  BookmarkedPairSchema,
  createBookmark,
  createCollection,
  deleteBookmark,
  deleteCollection,
  getBookmarks,
  getCollections,
  PairCollectionSchema,
  updateCollection,
} from "./bookmarks"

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

function makeCollection(
  overrides: Partial<z.infer<typeof PairCollectionSchema>> = {}
): z.infer<typeof PairCollectionSchema> {
  return {
    id: "col-1",
    user_id: "user-1",
    title: "Coding Help",
    description: "Helpful programming discussions",
    created_at: new Date("2026-01-15T10:00:00Z"),
    updated_at: new Date("2026-01-15T10:00:00Z"),
    ...overrides,
  }
}

function makeBookmark(
  overrides: Partial<z.infer<typeof BookmarkedPairSchema>> = {}
): z.infer<typeof BookmarkedPairSchema> {
  return {
    id: "bm-1",
    user_id: "user-1",
    collection_id: "col-1",
    conversation_id: "conv-123",
    bookmarked_at: new Date("2026-01-20T14:00:00Z"),
    user_message: "How do I write tests?",
    assistant_message: "Here is how you write tests...",
    ...overrides,
  }
}

// ============================================================================
// Schema Tests: PairCollectionSchema
// ============================================================================

describe("PairCollectionSchema", () => {
  it("parses a valid collection object", () => {
    const raw = {
      id: "col-1",
      user_id: "user-1",
      title: "My Collection",
      description: "A description",
      created_at: "2026-01-15T10:00:00Z",
      updated_at: "2026-01-15T10:00:00Z",
    }
    const result = PairCollectionSchema.parse(raw)
    expect(result.id).toBe("col-1")
    expect(result.user_id).toBe("user-1")
    expect(result.title).toBe("My Collection")
    expect(result.description).toBe("A description")
    expect(result.created_at).toBeInstanceOf(Date)
    expect(result.updated_at).toBeInstanceOf(Date)
  })

  it("coerces date strings to Date objects", () => {
    const raw = {
      id: "col-1",
      user_id: "user-1",
      title: "Test",
      created_at: "2026-02-01T12:30:00Z",
      updated_at: "2026-02-01T13:00:00Z",
    }
    const result = PairCollectionSchema.parse(raw)
    expect(result.created_at).toEqual(new Date("2026-02-01T12:30:00Z"))
    expect(result.updated_at).toEqual(new Date("2026-02-01T13:00:00Z"))
  })

  it("coerces numeric timestamps to Date objects", () => {
    const timestamp = Date.now()
    const raw = {
      id: "col-1",
      user_id: "user-1",
      title: "Test",
      created_at: timestamp,
      updated_at: timestamp,
    }
    const result = PairCollectionSchema.parse(raw)
    expect(result.created_at).toEqual(new Date(timestamp))
    expect(result.updated_at).toEqual(new Date(timestamp))
  })

  it("allows description to be optional", () => {
    const raw = {
      id: "col-1",
      user_id: "user-1",
      title: "No Description",
      created_at: "2026-01-15T10:00:00Z",
      updated_at: "2026-01-15T10:00:00Z",
    }
    const result = PairCollectionSchema.parse(raw)
    expect(result.description).toBeUndefined()
  })

  it("rejects missing required field: id", () => {
    const raw = {
      user_id: "user-1",
      title: "Test",
      created_at: "2026-01-15T10:00:00Z",
      updated_at: "2026-01-15T10:00:00Z",
    }
    const result = PairCollectionSchema.safeParse(raw)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: user_id", () => {
    const raw = {
      id: "col-1",
      title: "Test",
      created_at: "2026-01-15T10:00:00Z",
      updated_at: "2026-01-15T10:00:00Z",
    }
    const result = PairCollectionSchema.safeParse(raw)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: title", () => {
    const raw = {
      id: "col-1",
      user_id: "user-1",
      created_at: "2026-01-15T10:00:00Z",
      updated_at: "2026-01-15T10:00:00Z",
    }
    const result = PairCollectionSchema.safeParse(raw)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: created_at", () => {
    const raw = {
      id: "col-1",
      user_id: "user-1",
      title: "Test",
      updated_at: "2026-01-15T10:00:00Z",
    }
    const result = PairCollectionSchema.safeParse(raw)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: updated_at", () => {
    const raw = {
      id: "col-1",
      user_id: "user-1",
      title: "Test",
      created_at: "2026-01-15T10:00:00Z",
    }
    const result = PairCollectionSchema.safeParse(raw)
    expect(result.success).toBe(false)
  })

  it("rejects non-string id", () => {
    const raw = {
      id: 123,
      user_id: "user-1",
      title: "Test",
      created_at: "2026-01-15T10:00:00Z",
      updated_at: "2026-01-15T10:00:00Z",
    }
    const result = PairCollectionSchema.safeParse(raw)
    expect(result.success).toBe(false)
  })

  it("rejects non-string title", () => {
    const raw = {
      id: "col-1",
      user_id: "user-1",
      title: 42,
      created_at: "2026-01-15T10:00:00Z",
      updated_at: "2026-01-15T10:00:00Z",
    }
    const result = PairCollectionSchema.safeParse(raw)
    expect(result.success).toBe(false)
  })

  it("rejects invalid date strings", () => {
    const raw = {
      id: "col-1",
      user_id: "user-1",
      title: "Test",
      created_at: "not-a-date",
      updated_at: "2026-01-15T10:00:00Z",
    }
    const result = PairCollectionSchema.safeParse(raw)
    expect(result.success).toBe(false)
  })

  it("rejects empty object", () => {
    const result = PairCollectionSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects null", () => {
    const result = PairCollectionSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined", () => {
    const result = PairCollectionSchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("allows extra fields (strip by default)", () => {
    const raw = {
      id: "col-1",
      user_id: "user-1",
      title: "Test",
      created_at: "2026-01-15T10:00:00Z",
      updated_at: "2026-01-15T10:00:00Z",
      extra_field: "ignored",
    }
    const result = PairCollectionSchema.safeParse(raw)
    expect(result.success).toBe(true)
  })
})

// ============================================================================
// Schema Tests: BookmarkedPairSchema
// ============================================================================

describe("BookmarkedPairSchema", () => {
  it("parses a valid bookmark with all fields", () => {
    const raw = {
      id: "bm-1",
      user_id: "user-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
      bookmarked_at: "2026-01-20T14:00:00Z",
      user_message: "Hello",
      assistant_message: "Hi there!",
    }
    const result = BookmarkedPairSchema.parse(raw)
    expect(result.id).toBe("bm-1")
    expect(result.user_id).toBe("user-1")
    expect(result.collection_id).toBe("col-1")
    expect(result.conversation_id).toBe("conv-123")
    expect(result.bookmarked_at).toBeInstanceOf(Date)
    expect(result.user_message).toBe("Hello")
    expect(result.assistant_message).toBe("Hi there!")
  })

  it("coerces bookmarked_at date string to Date object", () => {
    const raw = {
      id: "bm-1",
      user_id: "user-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
      bookmarked_at: "2026-03-15T08:30:00Z",
    }
    const result = BookmarkedPairSchema.parse(raw)
    expect(result.bookmarked_at).toEqual(new Date("2026-03-15T08:30:00Z"))
  })

  it("allows user_message to be optional", () => {
    const raw = {
      id: "bm-1",
      user_id: "user-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
      bookmarked_at: "2026-01-20T14:00:00Z",
      assistant_message: "Response only",
    }
    const result = BookmarkedPairSchema.parse(raw)
    expect(result.user_message).toBeUndefined()
    expect(result.assistant_message).toBe("Response only")
  })

  it("allows assistant_message to be optional", () => {
    const raw = {
      id: "bm-1",
      user_id: "user-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
      bookmarked_at: "2026-01-20T14:00:00Z",
      user_message: "Question only",
    }
    const result = BookmarkedPairSchema.parse(raw)
    expect(result.user_message).toBe("Question only")
    expect(result.assistant_message).toBeUndefined()
  })

  it("allows both messages to be optional", () => {
    const raw = {
      id: "bm-1",
      user_id: "user-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
      bookmarked_at: "2026-01-20T14:00:00Z",
    }
    const result = BookmarkedPairSchema.parse(raw)
    expect(result.user_message).toBeUndefined()
    expect(result.assistant_message).toBeUndefined()
  })

  it("rejects missing required field: id", () => {
    const raw = {
      user_id: "user-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
      bookmarked_at: "2026-01-20T14:00:00Z",
    }
    expect(BookmarkedPairSchema.safeParse(raw).success).toBe(false)
  })

  it("rejects missing required field: user_id", () => {
    const raw = {
      id: "bm-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
      bookmarked_at: "2026-01-20T14:00:00Z",
    }
    expect(BookmarkedPairSchema.safeParse(raw).success).toBe(false)
  })

  it("rejects missing required field: collection_id", () => {
    const raw = {
      id: "bm-1",
      user_id: "user-1",
      conversation_id: "conv-123",
      bookmarked_at: "2026-01-20T14:00:00Z",
    }
    expect(BookmarkedPairSchema.safeParse(raw).success).toBe(false)
  })

  it("rejects missing required field: conversation_id", () => {
    const raw = {
      id: "bm-1",
      user_id: "user-1",
      collection_id: "col-1",
      bookmarked_at: "2026-01-20T14:00:00Z",
    }
    expect(BookmarkedPairSchema.safeParse(raw).success).toBe(false)
  })

  it("rejects missing required field: bookmarked_at", () => {
    const raw = {
      id: "bm-1",
      user_id: "user-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
    }
    expect(BookmarkedPairSchema.safeParse(raw).success).toBe(false)
  })

  it("rejects non-string id", () => {
    const raw = {
      id: 999,
      user_id: "user-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
      bookmarked_at: "2026-01-20T14:00:00Z",
    }
    expect(BookmarkedPairSchema.safeParse(raw).success).toBe(false)
  })

  it("rejects invalid bookmarked_at date", () => {
    const raw = {
      id: "bm-1",
      user_id: "user-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
      bookmarked_at: "not-a-date",
    }
    expect(BookmarkedPairSchema.safeParse(raw).success).toBe(false)
  })

  it("rejects empty object", () => {
    expect(BookmarkedPairSchema.safeParse({}).success).toBe(false)
  })

  it("rejects null", () => {
    expect(BookmarkedPairSchema.safeParse(null).success).toBe(false)
  })

  it("allows extra fields (strip by default)", () => {
    const raw = {
      id: "bm-1",
      user_id: "user-1",
      collection_id: "col-1",
      conversation_id: "conv-123",
      bookmarked_at: "2026-01-20T14:00:00Z",
      extra: "data",
    }
    expect(BookmarkedPairSchema.safeParse(raw).success).toBe(true)
  })
})

// ============================================================================
// Composite Schema Tests: GetCollectionsResponseSchema & GetBookmarksResponseSchema
// ============================================================================

describe("GetCollectionsResponseSchema (via getCollections)", () => {
  it("validates response with empty collections array", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ collections: [] })

    const result = await getCollections()
    expect(result.collections).toEqual([])
  })

  it("validates response with multiple collections", async () => {
    const collections = [
      makeCollection(),
      makeCollection({ id: "col-2", title: "Second" }),
    ]
    mockFetchDittoAPIOrThrow.mockResolvedValue({ collections })

    const result = await getCollections()
    expect(result.collections).toHaveLength(2)
  })
})

describe("GetBookmarksResponseSchema (via getBookmarks)", () => {
  it("validates response with empty bookmarks array", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ bookmarks: [] })

    const result = await getBookmarks()
    expect(result.bookmarks).toEqual([])
  })

  it("validates response with multiple bookmarks", async () => {
    const bookmarks = [
      makeBookmark(),
      makeBookmark({ id: "bm-2", conversation_id: "conv-456" }),
    ]
    mockFetchDittoAPIOrThrow.mockResolvedValue({ bookmarks })

    const result = await getBookmarks()
    expect(result.bookmarks).toHaveLength(2)
  })
})

// ============================================================================
// API Function Tests
// ============================================================================

describe("Bookmarks API Functions", () => {
  beforeEach(() => {
    mockFetchDittoAPIOrThrow.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // --------------------------------------------------------------------------
  // createCollection
  // --------------------------------------------------------------------------

  describe("createCollection", () => {
    it("returns the created collection", async () => {
      const collection = makeCollection()
      mockFetchDittoAPIOrThrow.mockResolvedValue(collection)

      const result = await createCollection({
        title: "Coding Help",
        description: "Programming discussions",
      })
      expect(result).toEqual(collection)
    })

    it("calls fetchDittoAPIOrThrow with POST method and body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeCollection())

      await createCollection({ title: "New Collection", description: "Desc" })

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder, schema, options] =
        mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/collections")
      expect(schema).toBe(PairCollectionSchema)
      expect(options).toEqual({
        method: "POST",
        body: { title: "New Collection", description: "Desc" },
      })
    })

    it("sends correct body without optional description", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeCollection())

      await createCollection({ title: "No Desc" })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ title: "No Desc" })
    })

    it("preserves special characters in title", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeCollection())

      await createCollection({ title: "Collection <>&\"'" })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body.title).toBe("Collection <>&\"'")
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Create failed"))

      await expect(createCollection({ title: "test" })).rejects.toThrow(
        "Create failed"
      )
    })
  })

  // --------------------------------------------------------------------------
  // getCollections
  // --------------------------------------------------------------------------

  describe("getCollections", () => {
    it("returns collections response", async () => {
      const response = { collections: [makeCollection()] }
      mockFetchDittoAPIOrThrow.mockResolvedValue(response)

      const result = await getCollections()
      expect(result).toEqual(response)
    })

    it("calls fetchDittoAPIOrThrow with GET method (default)", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ collections: [] })

      await getCollections()

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder, _schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/collections")
      // Should not pass options (defaults to GET)
      expect(mockFetchDittoAPIOrThrow.mock.calls[0]).toHaveLength(2)
    })

    it("uses GetCollectionsResponseSchema for validation", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ collections: [] })

      await getCollections()

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      // Schema should accept a valid collections response
      const validResponse = {
        collections: [
          {
            id: "col-1",
            user_id: "user-1",
            title: "Test",
            created_at: "2026-01-15T10:00:00Z",
            updated_at: "2026-01-15T10:00:00Z",
          },
        ],
      }
      expect(schema.safeParse(validResponse).success).toBe(true)
    })

    it("schema rejects response without collections key", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ collections: [] })

      await getCollections()

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(schema.safeParse({ items: [] }).success).toBe(false)
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Fetch failed"))

      await expect(getCollections()).rejects.toThrow("Fetch failed")
    })
  })

  // --------------------------------------------------------------------------
  // updateCollection
  // --------------------------------------------------------------------------

  describe("updateCollection", () => {
    it("returns the updated collection", async () => {
      const updated = makeCollection({ title: "Updated Title" })
      mockFetchDittoAPIOrThrow.mockResolvedValue(updated)

      const result = await updateCollection("col-1", { title: "Updated Title" })
      expect(result).toEqual(updated)
    })

    it("calls fetchDittoAPIOrThrow with PATCH method and collection ID in URL", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeCollection())

      await updateCollection("col-42", { title: "New Title" })

      const [urlBuilder, schema, options] =
        mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/collections/col-42")
      expect(schema).toBe(PairCollectionSchema)
      expect(options.method).toBe("PATCH")
    })

    it("sends title update in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeCollection())

      await updateCollection("col-1", { title: "New Title" })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ title: "New Title" })
    })

    it("sends description update in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeCollection())

      await updateCollection("col-1", { description: "New description" })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ description: "New description" })
    })

    it("sends both title and description in body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeCollection())

      await updateCollection("col-1", { title: "Title", description: "Desc" })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ title: "Title", description: "Desc" })
    })

    it("sends empty updates object", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeCollection())

      await updateCollection("col-1", {})

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({})
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Update failed"))

      await expect(updateCollection("col-1", { title: "x" })).rejects.toThrow(
        "Update failed"
      )
    })
  })

  // --------------------------------------------------------------------------
  // deleteCollection
  // --------------------------------------------------------------------------

  describe("deleteCollection", () => {
    it("calls fetchDittoAPIOrThrow with DELETE method and collection ID", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await deleteCollection("col-99")

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/collections/col-99")
      expect(options.method).toBe("DELETE")
    })

    it("returns void on success", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      const result = await deleteCollection("col-1")
      expect(result).toBeUndefined()
    })

    it("uses z.void() as the response schema", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await deleteCollection("col-1")

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      // z.void() accepts undefined
      expect(schema.safeParse(undefined).success).toBe(true)
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Delete failed"))

      await expect(deleteCollection("col-1")).rejects.toThrow("Delete failed")
    })
  })

  // --------------------------------------------------------------------------
  // createBookmark
  // --------------------------------------------------------------------------

  describe("createBookmark", () => {
    it("returns the created bookmark", async () => {
      const bookmark = makeBookmark()
      mockFetchDittoAPIOrThrow.mockResolvedValue(bookmark)

      const result = await createBookmark({
        collection_id: "col-1",
        conversation_id: "conv-123",
        user_message: "How do I write tests?",
        assistant_message: "Here is how...",
      })
      expect(result).toEqual(bookmark)
    })

    it("calls fetchDittoAPIOrThrow with POST method and body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeBookmark())

      await createBookmark({
        collection_id: "col-1",
        conversation_id: "conv-123",
        user_message: "Hello",
        assistant_message: "Hi",
      })

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder, schema, options] =
        mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/bookmarks")
      expect(schema).toBe(BookmarkedPairSchema)
      expect(options).toEqual({
        method: "POST",
        body: {
          collection_id: "col-1",
          conversation_id: "conv-123",
          user_message: "Hello",
          assistant_message: "Hi",
        },
      })
    })

    it("sends body without optional messages", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeBookmark())

      await createBookmark({
        collection_id: "col-1",
        conversation_id: "conv-123",
      })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({
        collection_id: "col-1",
        conversation_id: "conv-123",
      })
    })

    it("sends body with only user_message", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeBookmark())

      await createBookmark({
        collection_id: "col-1",
        conversation_id: "conv-123",
        user_message: "Only user msg",
      })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body.user_message).toBe("Only user msg")
      expect(options.body.assistant_message).toBeUndefined()
    })

    it("sends body with only assistant_message", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeBookmark())

      await createBookmark({
        collection_id: "col-1",
        conversation_id: "conv-123",
        assistant_message: "Only assistant msg",
      })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body.user_message).toBeUndefined()
      expect(options.body.assistant_message).toBe("Only assistant msg")
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Bookmark failed"))

      await expect(
        createBookmark({ collection_id: "col-1", conversation_id: "conv-1" })
      ).rejects.toThrow("Bookmark failed")
    })
  })

  // --------------------------------------------------------------------------
  // getBookmarks
  // --------------------------------------------------------------------------

  describe("getBookmarks", () => {
    it("returns bookmarks response", async () => {
      const response = { bookmarks: [makeBookmark()] }
      mockFetchDittoAPIOrThrow.mockResolvedValue(response)

      const result = await getBookmarks()
      expect(result).toEqual(response)
    })

    it("calls fetchDittoAPIOrThrow without collection filter", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ bookmarks: [] })

      await getBookmarks()

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/bookmarks")
    })

    it("appends collection_id query parameter when provided", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ bookmarks: [] })

      await getBookmarks("col-42")

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe(
        "/api/v4/users/u1/bookmarks?collection_id=col-42"
      )
    })

    it("encodes special characters in collection_id", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ bookmarks: [] })

      await getBookmarks("col with spaces & special=chars")

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      const url = urlBuilder("u1")
      expect(url).toContain(
        "collection_id=col%20with%20spaces%20%26%20special%3Dchars"
      )
    })

    it("does not append query param for undefined collectionId", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ bookmarks: [] })

      await getBookmarks(undefined)

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/bookmarks")
    })

    it("does not append query param for empty string collectionId", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ bookmarks: [] })

      await getBookmarks("")

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      // Empty string is falsy, so no query param appended
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/bookmarks")
    })

    it("uses GetBookmarksResponseSchema for validation", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ bookmarks: [] })

      await getBookmarks()

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      const validResponse = {
        bookmarks: [
          {
            id: "bm-1",
            user_id: "user-1",
            collection_id: "col-1",
            conversation_id: "conv-123",
            bookmarked_at: "2026-01-20T14:00:00Z",
          },
        ],
      }
      expect(schema.safeParse(validResponse).success).toBe(true)
    })

    it("schema rejects response without bookmarks key", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ bookmarks: [] })

      await getBookmarks()

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(schema.safeParse({ items: [] }).success).toBe(false)
    })

    it("defaults to GET method (no options passed)", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue({ bookmarks: [] })

      await getBookmarks()

      // Only url and schema should be passed, no options
      expect(mockFetchDittoAPIOrThrow.mock.calls[0]).toHaveLength(2)
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Fetch failed"))

      await expect(getBookmarks()).rejects.toThrow("Fetch failed")
    })
  })

  // --------------------------------------------------------------------------
  // deleteBookmark
  // --------------------------------------------------------------------------

  describe("deleteBookmark", () => {
    it("calls fetchDittoAPIOrThrow with DELETE method and bookmark ID", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await deleteBookmark("bm-99")

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [urlBuilder, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/bookmarks/bm-99")
      expect(options.method).toBe("DELETE")
    })

    it("returns void on success", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      const result = await deleteBookmark("bm-1")
      expect(result).toBeUndefined()
    })

    it("uses z.void() as the response schema", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await deleteBookmark("bm-1")

      const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(schema.safeParse(undefined).success).toBe(true)
    })

    it("includes bookmark ID in URL path", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await deleteBookmark("bookmark-with-long-id-123")

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("user-abc")).toBe(
        "/api/v4/users/user-abc/bookmarks/bookmark-with-long-id-123"
      )
    })

    it("propagates errors from fetchDittoAPIOrThrow", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Delete failed"))

      await expect(deleteBookmark("bm-1")).rejects.toThrow("Delete failed")
    })
  })
})
