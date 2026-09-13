import { describe, expect, it } from "vitest"
import {
  ChatSidebarItemSchema,
  ChatSidebarListSchema,
  ChatSidebarMarkReadSchema,
} from "@/api/chatSidebar"

const now = "2026-09-13T18:00:00.000Z"

describe("chat sidebar API adapters", () => {
  it("preserves unread fields without inventing ditto provider metadata", () => {
    const item = ChatSidebarItemSchema.parse({
      id: "thread-1",
      kgID: "",
      type: "chat",
      title: "Work",
      status: "active",
      pinned: false,
      metadata: { source: "router" },
      createdAt: now,
      updatedAt: now,
      provider: "ditto",
      unread: true,
      unreadMessages: 4,
      readToken: "opaque-read-token",
    })

    expect(item.unread).toBe(true)
    expect(item.unreadMessages).toBe(4)
    expect(item.readToken).toBe("opaque-read-token")
    expect(item.metadata?.provider).toBeUndefined()
    expect(item.metadata?.source).toBe("router")
  })

  it("preserves bounded agent connections from the backend", () => {
    const response = ChatSidebarListSchema.parse({
      items: [],
      nextCursor: "",
      agentsTotal: 12,
      pinned: {
        items: [],
        nextCursor: "",
        total: 0,
        returned: 0,
        hasMore: false,
      },
      agents: [
        {
          id: "agent-1",
          kind: "inference_endpoint",
          name: "Research",
          mainThreadId: "thread-1",
          kgId: "",
          status: "active",
          provider: "inference",
          pinned: false,
          threadCount: 1,
          lastActivityAt: now,
          createdAt: now,
          updatedAt: now,
          metadata: {},
          connections: [
            {
              id: "conn-1",
              agentId: "agent-1",
              kind: "inference_endpoint",
              refId: "ep-1",
              name: "Research endpoint",
              sessionCooldownSeconds: 600,
              createdAt: now,
              lastUsedAt: null,
              expiresAt: null,
              revokedAt: null,
            },
          ],
        },
      ],
    })

    expect(response.agents[0]?.connections[0]?.refId).toBe("ep-1")
    expect(response.agentsTotal).toBe(12)
  })

  it("accepts authoritative mark-read item payloads", () => {
    const response = ChatSidebarMarkReadSchema.parse({
      id: "thread-1",
      provider: "ditto",
      marked: true,
      readAt: now,
      unreadMessages: 2,
      item: {
        id: "thread-1",
        kgID: "",
        type: "chat",
        title: "Work",
        status: "active",
        pinned: false,
        metadata: null,
        createdAt: now,
        updatedAt: now,
        unread: true,
        unreadMessages: 2,
        readToken: "new-token",
      },
    })

    expect(response.item?.readToken).toBe("new-token")
    expect(response.item?.unread).toBe(true)
    expect(response.unreadMessages).toBe(2)
  })
})
