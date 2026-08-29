import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  friendDisplayName,
  FriendProfileSchema,
  friendshipCounterpart,
  FriendshipSchema,
  FriendshipsSchema,
  FriendUserSchema,
  getFriendRequests,
  getFriends,
  removeFriendship,
  searchUsers,
  sendFriendRequest,
  updateFriendship,
  UserSearchResultsSchema,
} from "./friends"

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

function makeFriendUser(
  overrides: Partial<z.infer<typeof FriendUserSchema>> = {}
): z.infer<typeof FriendUserSchema> {
  return {
    uid: "friend-1",
    username: "jordanlee",
    firstName: "Jordan",
    lastName: "Lee",
    ...overrides,
  }
}

function makeFriendship(
  overrides: Partial<z.infer<typeof FriendshipSchema>> = {}
): z.infer<typeof FriendshipSchema> {
  return {
    id: 1,
    status: "accepted",
    direction: "outgoing",
    requester: makeFriendUser({ uid: "me", username: "mayarivera" }),
    recipient: makeFriendUser(),
    friend: makeFriendUser(),
    friendEmail: null,
    createdAt: "2026-06-01T10:00:00Z",
    updatedAt: "2026-06-01T10:00:00Z",
    ...overrides,
  }
}

// ============================================================================
// Schema Tests
// ============================================================================

describe("FriendUserSchema", () => {
  it("parses a full user", () => {
    const result = FriendUserSchema.parse({
      uid: "u1",
      username: "maya",
      firstName: "Maya",
      lastName: "Rivera",
    })
    expect(result.uid).toBe("u1")
    expect(result.username).toBe("maya")
  })

  it("defaults missing optional fields", () => {
    const result = FriendUserSchema.parse({ uid: "u1" })
    expect(result.username).toBe("")
    expect(result.firstName).toBe("")
    expect(result.lastName).toBe("")
  })

  it("accepts null optional fields", () => {
    const result = FriendUserSchema.parse({
      uid: "u1",
      username: null,
      firstName: null,
      lastName: null,
    })
    expect(result.uid).toBe("u1")
  })

  it("rejects missing uid", () => {
    expect(FriendUserSchema.safeParse({ username: "x" }).success).toBe(false)
  })
})

describe("FriendProfileSchema", () => {
  it("normalizes the public profile avatar field", () => {
    expect(
      FriendProfileSchema.parse({
        avatar_url: "https://cdn.example.com/friends/maya.png",
      })
    ).toEqual({
      avatarURL: "https://cdn.example.com/friends/maya.png",
    })
  })

  it("uses an empty avatar when the profile has no picture", () => {
    expect(FriendProfileSchema.parse({})).toEqual({ avatarURL: "" })
    expect(FriendProfileSchema.parse({ avatar_url: null })).toEqual({
      avatarURL: "",
    })
  })
})

describe("FriendshipSchema", () => {
  it("parses a full friendship", () => {
    const raw = {
      id: 7,
      status: "pending",
      direction: "incoming",
      requester: { uid: "u2", username: "sam" },
      recipient: { uid: "me" },
      friend: { uid: "u2", username: "sam" },
      friendEmail: null,
      createdAt: "2026-06-01T10:00:00Z",
      updatedAt: "2026-06-02T10:00:00Z",
    }
    const result = FriendshipSchema.parse(raw)
    expect(result.id).toBe(7)
    expect(result.status).toBe("pending")
    expect(result.direction).toBe("incoming")
    expect(result.requester.uid).toBe("u2")
    expect(result.friend?.username).toBe("sam")
  })

  it("allows omitted direction, recipient, friend, friendEmail", () => {
    const raw = {
      id: 1,
      status: "accepted",
      requester: { uid: "u1" },
    }
    const result = FriendshipSchema.parse(raw)
    expect(result.direction).toBeUndefined()
    expect(result.recipient).toBeUndefined()
    expect(result.friend).toBeUndefined()
    expect(result.friendEmail).toBeUndefined()
    expect(result.createdAt).toBe("")
    expect(result.updatedAt).toBe("")
  })

  it("allows null recipient/friend for email invites", () => {
    const raw = {
      id: 2,
      status: "pending",
      direction: "outgoing",
      requester: { uid: "me" },
      recipient: null,
      friend: null,
      friendEmail: "invitee@example.com",
    }
    const result = FriendshipSchema.parse(raw)
    expect(result.friend).toBeNull()
    expect(result.friendEmail).toBe("invitee@example.com")
  })

  it("rejects non-numeric id", () => {
    const raw = {
      id: "1",
      status: "accepted",
      requester: { uid: "u1" },
    }
    expect(FriendshipSchema.safeParse(raw).success).toBe(false)
  })

  it("rejects missing requester", () => {
    expect(FriendshipSchema.safeParse({ id: 1, status: "x" }).success).toBe(
      false
    )
  })

  it("parses arrays via FriendshipsSchema", () => {
    const result = FriendshipsSchema.parse([makeFriendship()])
    expect(result).toHaveLength(1)
    expect(FriendshipsSchema.parse([])).toEqual([])
  })
})

describe("UserSearchResultsSchema", () => {
  it("parses an array of users", () => {
    const result = UserSearchResultsSchema.parse([
      { uid: "u1", username: "a", firstName: "A", lastName: "B" },
      { uid: "u2" },
    ])
    expect(result).toHaveLength(2)
  })

  it("rejects non-array payloads", () => {
    expect(UserSearchResultsSchema.safeParse({ users: [] }).success).toBe(false)
  })
})

// ============================================================================
// API Function Tests
// ============================================================================

describe("Friends API Functions", () => {
  beforeEach(() => {
    mockFetchDittoAPIOrThrow.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe("searchUsers", () => {
    it("encodes the query into the search URL", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue([])

      await searchUsers("maya rivera&x")

      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
      const [url, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(url).toBe("/api/v4/users/search?q=maya%20rivera%26x")
      expect(schema).toBe(UserSearchResultsSchema)
    })

    it("returns matched users", async () => {
      const users = [makeFriendUser()]
      mockFetchDittoAPIOrThrow.mockResolvedValue(users)
      expect(await searchUsers("jordan")).toEqual(users)
    })

    it("parses snake_case name fields into FriendUser shape", () => {
      const parsed = UserSearchResultsSchema.parse([
        {
          uid: "u-omar",
          username: "omarzanji",
          first_name: "Omar",
          last_name: "Zanjee",
        },
        { uid: "u-bare" },
      ])
      expect(parsed).toEqual([
        {
          uid: "u-omar",
          username: "omarzanji",
          firstName: "Omar",
          lastName: "Zanjee",
        },
        { uid: "u-bare", username: "", firstName: "", lastName: "" },
      ])
    })
  })

  describe("getFriends", () => {
    it("builds the friends URL from userId", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue([])

      await getFriends()

      const [urlBuilder, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/friends")
      expect(schema).toBe(FriendshipsSchema)
    })
  })

  describe("getFriendRequests", () => {
    it("defaults to direction=all", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue([])

      await getFriendRequests()

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe(
        "/api/v4/users/u1/friends/requests?direction=all"
      )
    })

    it("passes through a direction filter", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue([])

      await getFriendRequests("incoming")

      const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe(
        "/api/v4/users/u1/friends/requests?direction=incoming"
      )
    })
  })

  describe("sendFriendRequest", () => {
    it("POSTs a username body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeFriendship())

      await sendFriendRequest({ username: "jordanlee" })

      const [urlBuilder, schema, options] =
        mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/friends")
      expect(schema).toBe(FriendshipSchema)
      expect(options).toEqual({
        method: "POST",
        body: { username: "jordanlee" },
      })
    })

    it("POSTs an email body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeFriendship())

      await sendFriendRequest({ email: "invitee@example.com" })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ email: "invitee@example.com" })
    })

    it("propagates errors", async () => {
      mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("conflict"))
      await expect(sendFriendRequest({ username: "x" })).rejects.toThrow(
        "conflict"
      )
    })
  })

  describe("updateFriendship", () => {
    it("PATCHes the friendship with a status body", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await updateFriendship(42, "accepted")

      const [urlBuilder, schema, options] =
        mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/friends/42")
      expect(schema.safeParse(undefined).success).toBe(true)
      expect(options).toEqual({
        method: "PATCH",
        body: { status: "accepted" },
      })
    })
  })

  describe("removeFriendship", () => {
    it("DELETEs the friendship", async () => {
      mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

      await removeFriendship(7)

      const [urlBuilder, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(urlBuilder("u1")).toBe("/api/v4/users/u1/friends/7")
      expect(options.method).toBe("DELETE")
    })
  })
})

// ============================================================================
// Display Helper Tests
// ============================================================================

describe("friendDisplayName", () => {
  it("prefers first + last name", () => {
    expect(friendDisplayName(makeFriendUser())).toBe("Jordan Lee")
  })

  it("falls back to username", () => {
    expect(
      friendDisplayName(makeFriendUser({ firstName: "", lastName: "" }))
    ).toBe("jordanlee")
  })

  it("returns empty string for null", () => {
    expect(friendDisplayName(null)).toBe("")
  })
})

describe("friendshipCounterpart", () => {
  it("prefers the friend field", () => {
    const friendship = makeFriendship()
    expect(friendshipCounterpart(friendship)?.uid).toBe("friend-1")
  })

  it("uses the requester for incoming requests without friend", () => {
    const friendship = makeFriendship({
      direction: "incoming",
      friend: null,
      requester: makeFriendUser({ uid: "u9" }),
    })
    expect(friendshipCounterpart(friendship)?.uid).toBe("u9")
  })

  it("uses the recipient for outgoing requests without friend", () => {
    const friendship = makeFriendship({
      direction: "outgoing",
      friend: null,
      recipient: makeFriendUser({ uid: "u8" }),
    })
    expect(friendshipCounterpart(friendship)?.uid).toBe("u8")
  })

  it("returns null for an email invite", () => {
    const friendship = makeFriendship({
      direction: "outgoing",
      friend: null,
      recipient: null,
      friendEmail: "invitee@example.com",
    })
    expect(friendshipCounterpart(friendship)).toBeNull()
  })
})
