import { describe, expect, it } from "vitest"
import {
  ChatSidebarItemSchema,
  ChatSidebarListSchema,
  chatSidebarListUrl,
  ChatSidebarMarkReadSchema,
  ChatSidebarReadAllSchema,
  dedupeAgents,
} from "@/api/chatSidebar"
import { ChatAgentSchema } from "@/api/chatAgents"

const now = "2026-09-13T18:00:00.000Z"

describe("chat sidebar API adapters", () => {
  it("keeps a page whose threads include router sessions or an unknown kind", () => {
    const item = (id: string, threadKind: string) => ({
      id,
      kgID: "",
      type: "external",
      title: id,
      status: "active",
      pinned: false,
      metadata: {},
      createdAt: now,
      updatedAt: now,
      threadKind,
    })
    const router = ChatSidebarItemSchema.parse(item("r1", "router_session"))
    expect(router.threadKind).toBe("router_session")
    // A kind this build does not know reads as absent instead of rejecting
    // the whole sidebar ("Couldn't load chats").
    const future = ChatSidebarItemSchema.parse(item("f1", "some_future_kind"))
    expect(future.id).toBe("f1")
    expect(future.threadKind).toBeUndefined()
  })

  it("encodes independent directory and exact agent chat scopes", () => {
    const directory = new URL(
      chatSidebarListUrl("user", {
        kgID: "space",
        view: "agents",
        agentLimit: 50,
        agentCursor: "next",
        q: "Claude Code",
      }),
      "https://example.test"
    )
    expect(Object.fromEntries(directory.searchParams)).toEqual({
      status: "active",
      kg: "space",
      view: "agents",
      agentLimit: "50",
      agentCursor: "next",
      q: "Claude Code",
    })
    const chats = new URL(
      chatSidebarListUrl("user", {
        kgID: "space",
        agentId: "Agent:Case",
        limit: 30,
      }),
      "https://example.test"
    )
    expect(chats.searchParams.get("agentId")).toBe("Agent:Case")
    expect(chats.searchParams.get("view")).toBeNull()
  })
  it("loads typed Router and MCP sessions under their Ditto", () => {
    const response = ChatSidebarListSchema.parse({
      items: [
        {
          id: "router",
          type: "external",
          threadKind: "router_session",
          agentId: "ditto",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "mcp",
          type: "chat",
          threadKind: "mcp_session",
          agentId: "ditto",
          createdAt: now,
          updatedAt: now,
        },
      ],
    })

    expect(
      response.items.map((item) => [item.agentId, item.threadKind])
    ).toEqual([
      ["ditto", "router_session"],
      ["ditto", "mcp_session"],
    ])
  })

  it.each(["recent", "pinned"])(
    "loads the %s lane when a pinned seeded chat has a compact numeric-string ID",
    (lane) => {
      const seeded = {
        id: "seeded-pin",
        createdAt: now,
        updatedAt: now,
        pinned: true,
        metadata: { thought_train_id: "12345" },
      }
      const response = ChatSidebarListSchema.parse({
        items:
          lane === "recent" ? [{ ...seeded, id: "recent", pinned: false }] : [],
        pinned: { items: [seeded] },
      })
      expect(response.pinned.items).toHaveLength(1)
      expect(response.pinned.items[0].metadata?.thought_train_id).toBe(12345)
      if (lane === "recent")
        expect(response.items[0].metadata?.thought_train_id).toBe(12345)
    }
  )

  it.each([12345, undefined])("preserves a legacy seeded ID of %s", (id) => {
    const item = ChatSidebarItemSchema.parse({
      id: "seeded",
      createdAt: now,
      updatedAt: now,
      metadata: { thought_train_id: id },
    })
    expect(item.metadata?.thought_train_id).toBe(id)
  })

  it.each(["", "not-an-id", "12.5", "9007199254740993", null, true])(
    "does not invent a seeded ID from %s",
    (id) => {
      expect(
        ChatSidebarItemSchema.safeParse({
          id: "seeded",
          createdAt: now,
          updatedAt: now,
          metadata: { thought_train_id: id },
        }).success
      ).toBe(false)
    }
  )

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

  it("keeps an agent's waiting approvals apart from its unread count", () => {
    const response = ChatSidebarListSchema.parse({
      items: [],
      nextCursor: "",
      agents: [
        {
          id: "ops",
          kind: "inference_endpoint",
          name: "Ops",
          unreadMessages: 1,
          pendingApprovals: 2,
        },
        { id: "older", kind: "inference_endpoint", name: "Older backend" },
      ],
    })
    expect(response.agents[0]?.pendingApprovals).toBe(2)
    expect(response.agents[0]?.unreadMessages).toBe(1)
    // An older backend sends nothing: unknown, not zero.
    expect(response.agents[1]?.pendingApprovals).toBeUndefined()
  })

  it("scopes a lane to one Router by endpoint identity", () => {
    const params = new URL(
      chatSidebarListUrl("user-1", {
        kgID: "user_memories_user-1",
        provider: "router",
        router: "ep-work",
        limit: 30,
      }),
      "https://example.test"
    ).searchParams

    // "router" is the product vocabulary; the backend maps it onto the stored
    // `inference` provider and applies the endpoint scope inside the SQL lane.
    expect(params.get("provider")).toBe("router")
    expect(params.get("router")).toBe("ep-work")
    expect(params.get("limit")).toBe("30")
  })

  it("sends no Router scope when a chat app asks for its own lane", () => {
    const params = new URL(
      chatSidebarListUrl("user-1", { kgID: "", provider: "telegram" }),
      "https://example.test"
    ).searchParams

    expect(params.get("status")).toBe("active")
    expect(params.get("provider")).toBe("telegram")
    expect(params.has("router")).toBe(false)
  })

  it("supports requesting archived chats for a specific provider", () => {
    const params = new URL(
      chatSidebarListUrl("user-1", {
        kgID: "",
        provider: "googlemessages",
        status: "archived",
      }),
      "https://example.test"
    ).searchParams

    expect(params.get("status")).toBe("archived")
    expect(params.get("provider")).toBe("googlemessages")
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

  it("validates read-all response scopes against the allowed union", () => {
    const valid = ChatSidebarReadAllSchema.parse({
      scope: "provider",
      provider: "slack",
      markedChats: 3,
      markedMessages: 9,
      readAt: now,
    })
    expect(valid.scope).toBe("provider")
    expect(valid.markedChats).toBe(3)
    expect(() =>
      ChatSidebarReadAllSchema.parse({ scope: "providerX", markedChats: 1 })
    ).toThrow()
  })
})

describe("dedupeAgents", () => {
  it("drops the legacy Instruction keeper from every agent list, and only it", () => {
    const agent = (id: string, name: string) =>
      ChatAgentSchema.parse({ id, name, kind: "chat", status: "active" })
    const listed = dedupeAgents([
      agent("helper", "Helper"),
      agent("ditto-instruction-sync", "Instruction keeper"),
      agent("helper", "Helper again"),
      agent("ditto-instruction-sync-2", "Someone's own agent"),
    ])
    expect(listed.map((row) => row.id)).toEqual([
      "helper",
      "ditto-instruction-sync-2",
    ])
  })
})
