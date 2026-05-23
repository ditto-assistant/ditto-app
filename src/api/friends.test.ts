import { describe, expect, it } from "vitest"
import {
  FriendshipListSchema,
  FriendshipSchema,
  MemorySharingListSchema,
} from "./friends"

describe("friend schemas", () => {
  it("parses accepted friends and pending requests", () => {
    const accepted = FriendshipSchema.parse({
      id: 42,
      status: "accepted",
      requester: {
        uid: "user-1",
        username: "peyton",
        firstName: "Peyton",
        lastName: "",
      },
      recipient: {
        uid: "user-2",
        username: "morgan",
        firstName: "Morgan",
        lastName: "Lee",
      },
      friend: {
        uid: "user-2",
        username: "morgan",
        firstName: "Morgan",
        lastName: "Lee",
      },
      createdAt: "2026-05-10T12:00:00Z",
      updatedAt: "2026-05-10T12:00:00Z",
    })

    const requests = FriendshipListSchema.parse([
      {
        id: "43",
        status: "pending",
        direction: "incoming",
        requester: {
          uid: "user-3",
          username: "riley",
          firstName: "Riley",
          lastName: "Chen",
        },
        recipient: {
          uid: "user-1",
          username: "peyton",
          firstName: "Peyton",
          lastName: "",
        },
        createdAt: "2026-05-10T12:00:00Z",
        updatedAt: "2026-05-10T12:00:00Z",
      },
    ])

    expect(accepted.id).toBe("42")
    expect(accepted.friend?.username).toBe("morgan")
    expect(requests[0].direction).toBe("incoming")
  })

  it("parses memory sharing responses", () => {
    const parsed = MemorySharingListSchema.parse([
      {
        id: "share-1",
        requesterUid: "user-1",
        targetUid: "user-2",
        friendshipId: 42,
        status: "pending",
        scope: "thread",
        threadId: "thread-1",
        createdAt: "2026-05-10T12:00:00Z",
        updatedAt: "2026-05-10T12:00:00Z",
      },
    ])

    expect(parsed[0].friendshipId).toBe("42")
    expect(parsed[0].requesterUsername).toBe("")
  })
})
