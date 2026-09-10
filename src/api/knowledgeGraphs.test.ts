import { beforeEach, describe, expect, it, vi } from "vitest"

const fetchDittoAPIOrThrowMock = vi.hoisted(() => vi.fn())

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: fetchDittoAPIOrThrowMock,
}))

import {
  dismissKnowledgeGraphShare,
  KnowledgeGraphShareToMeSchema,
  subscribeKnowledgeGraph,
} from "./knowledgeGraphs"

beforeEach(() => {
  fetchDittoAPIOrThrowMock.mockReset()
})

describe("incoming knowledge graph shares", () => {
  it("retains the exact graph id from the invitation payload", () => {
    const share = KnowledgeGraphShareToMeSchema.parse({
      id: 1,
      graphUserId: "owner-uid",
      kgId: "user_memories_owner-uid",
      graphUsername: "sharedhandle",
    })

    expect(share.kgId).toBe("user_memories_owner-uid")
  })

  it("subscribes to the invitation's exact graph instead of re-resolving its handle", async () => {
    fetchDittoAPIOrThrowMock.mockResolvedValue({})

    await subscribeKnowledgeGraph("sharedhandle", "user_memories_owner-uid")

    expect(fetchDittoAPIOrThrowMock.mock.calls[0][0]("friend-uid")).toBe(
      "/api/v4/users/friend-uid/kg/subscriptions"
    )
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][2]).toEqual({
      method: "POST",
      body: {
        username: "sharedhandle",
        kgId: "user_memories_owner-uid",
      },
    })
  })

  it("dismisses the invitation by exact graph id", async () => {
    fetchDittoAPIOrThrowMock.mockResolvedValue(undefined)

    await dismissKnowledgeGraphShare(
      "sharedhandle",
      "app_private-graph_owner-uid"
    )

    expect(fetchDittoAPIOrThrowMock.mock.calls[0][0]("friend-uid")).toBe(
      "/api/v4/users/friend-uid/kg/shared-with-me/sharedhandle/dismiss?kgId=app_private-graph_owner-uid"
    )
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][2]).toEqual({
      method: "POST",
    })
  })
})
