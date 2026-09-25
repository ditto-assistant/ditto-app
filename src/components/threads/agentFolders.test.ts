import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  buildAgentSidebarModel,
  inferAgentKind,
  isMainThread,
  promoteStableId,
  promoteStablePinnedId,
  reconcileStableOrder,
  reconcileStablePinnedOrder,
  sessionAgentId,
} from "./agentFolders"

function session(overrides: Partial<Session> & { id: string }): Session {
  return {
    type: "chat",
    title: overrides.id,
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-09-04T00:00:00.000Z",
    updatedAt: "2026-09-04T00:00:00.000Z",
    ...overrides,
  }
}

function agent(overrides: Partial<ChatAgent> & { id: string }): ChatAgent {
  return {
    kind: "chat",
    name: overrides.id,
    mainThreadId: overrides.id,
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 1,
    lastActivityAt: null,
    metadata: {},
    connections: [],
    ...overrides,
  }
}

describe("agentFolders", () => {
  it("preserves retained order, removes missing IDs, and appends new IDs", () => {
    expect(reconcileStableOrder(["a", "b", "gone"], ["b", "new", "a"])).toEqual(
      ["a", "b", "new"]
    )
    expect(promoteStableId(["a", "b", "c"], "b")).toEqual(["b", "a", "c"])
    expect(
      reconcileStablePinnedOrder(
        ["a", "b", "c"],
        ["a", "b", "c"],
        (id) => id === "b"
      )
    ).toEqual(["b", "a", "c"])
    expect(
      promoteStablePinnedId(["pinned", "a", "b"], "b", (id) =>
        id.startsWith("pinned")
      )
    ).toEqual(["pinned", "b", "a"])
    expect(
      reconcileStablePinnedOrder(
        ["pinned", "a", "removed"],
        ["pinned", "a"],
        (id) => id === "pinned"
      )
    ).toEqual(["pinned", "a"])
    expect(
      reconcileStablePinnedOrder(["pinned", "a"], [], (id) => id === "pinned")
    ).toEqual([])
  })
  it("resolves agent identity with and without agentId", () => {
    expect(sessionAgentId(session({ id: "a", agentId: "x" }))).toBe("x")
    expect(
      sessionAgentId(
        session({
          id: "s1",
          type: "external",
          metadata: { inference: { parentThreadId: "ep-main" } },
        })
      )
    ).toBe("ep-main")
    expect(sessionAgentId(session({ id: "solo" }))).toBe("solo")
    expect(isMainThread(session({ id: "solo" }))).toBe(true)
    expect(
      isMainThread(session({ id: "t", agentId: "x", threadKind: "normal" }))
    ).toBe(false)
  })

  it("infers agent kinds from thread metadata on older backends", () => {
    expect(inferAgentKind(session({ id: "main" }))).toBe("main")
    expect(inferAgentKind(session({ id: "chat-1" }))).toBe("chat")
    expect(
      inferAgentKind(
        session({ id: "ep", type: "external", metadata: { inference: {} } })
      )
    ).toBe("inference_endpoint")
    expect(
      inferAgentKind(
        session({
          id: "tg",
          type: "external",
          metadata: { provider: "telegram" },
        })
      )
    ).toBe("connector")
    expect(
      inferAgentKind(session({ id: "external:agent-x-1", type: "external" }))
    ).toBe("agent_account")
    expect(
      inferAgentKind(session({ id: "external:cursor", type: "external" }))
    ).toBe("mcp")
  })

  it("groups threads under agents with the main thread first and main threads loose", () => {
    const model = buildAgentSidebarModel(
      [
        session({
          id: "t2",
          title: "Deploy",
          agentId: "work",
          threadKind: "normal",
          updatedAt: "2026-09-04T12:00:00.000Z",
        }),
        session({
          id: "work",
          title: "Work",
          agentId: "work",
          threadKind: "main",
          updatedAt: "2026-09-04T10:00:00.000Z",
        }),
        session({
          id: "t1",
          title: "Standup",
          agentId: "work",
          threadKind: "normal",
          updatedAt: "2026-09-04T11:00:00.000Z",
        }),
        session({
          id: "m1",
          title: "Groceries",
          agentId: "main",
          threadKind: "normal",
        }),
      ],
      [agent({ id: "work", name: "Work" }), agent({ id: "main", kind: "main" })]
    )
    expect(model.mainThreads.map((s) => s.id)).toEqual(["m1"])
    expect(model.chatFolders).toHaveLength(1)
    expect(model.chatFolders[0].label).toBe("Work")
    expect(model.chatFolders[0].mainThread.id).toBe("work")
    expect(model.chatFolders[0].threads.map((s) => s.id)).toEqual(["t2", "t1"])
  })

  it("synthesizes a main thread for an agent whose row is not loaded", () => {
    const model = buildAgentSidebarModel(
      [session({ id: "t1", agentId: "ghost", threadKind: "normal" })],
      [agent({ id: "ghost", name: "Ghost", mainThreadId: "ghost" })]
    )
    expect(model.chatFolders[0].mainThread.id).toBe("ghost")
    expect(model.chatFolders[0].mainThread.title).toBe("Ghost")
    expect(model.chatFolders[0].threads.map((s) => s.id)).toEqual(["t1"])
  })

  it("synthesizes a main thread when the agent's dates were persisted as strings", () => {
    // The query cache is persisted to storage, so a rehydrated agent carries
    // ISO strings where the schema normally yields Dates. This used to throw
    // "toISOString is not a function" and blank the sidebar after a graph switch.
    const rehydrated = {
      ...agent({ id: "moved", name: "Moved", mainThreadId: "moved" }),
      createdAt: "2026-09-05T10:00:00.000Z",
      updatedAt: "2026-09-05T11:00:00.000Z",
      lastActivityAt: "2026-09-05T12:00:00.000Z",
    } as unknown as ChatAgent
    const model = buildAgentSidebarModel([], [rehydrated])
    expect(model.chatFolders[0].mainThread.id).toBe("moved")
    expect(model.chatFolders[0].mainThread.updatedAt).toBe(
      "2026-09-05T12:00:00.000Z"
    )
  })

  it("keeps connector and router sessions inside their owning Dittos", () => {
    const model = buildAgentSidebarModel(
      [
        session({
          id: "tg-1",
          title: "Alice",
          type: "external",
          metadata: { provider: "telegram", connector: "Telegram" },
        }),
        session({
          id: "tg-2",
          title: "Bob",
          type: "external",
          metadata: { provider: "telegram", connector: "Telegram" },
        }),
        session({
          id: "ep",
          title: "inference:work",
          type: "external",
          metadata: { inference: { slug: "work", session: "" } },
        }),
        session({
          id: "ep-s1",
          title: "work · codex 1",
          type: "external",
          metadata: {
            inference: { slug: "work", session: "1", parentThreadId: "ep" },
          },
        }),
      ],
      undefined
    )
    expect(model.chatFolders).toHaveLength(3)
    expect(
      model.chatFolders.find((folder) => folder.agentId === "tg-1")?.agentKind
    ).toBe("connector")
    expect(
      model.chatFolders.find((folder) => folder.agentId === "tg-2")?.agentKind
    ).toBe("connector")
    const router = model.chatFolders.find((folder) => folder.agentId === "ep")
    expect(router?.agentKind).toBe("inference_endpoint")
    expect(router?.mainThread.id).toBe("ep")
    expect(router?.threads.map((s) => s.id)).toEqual(["ep-s1"])
  })

  it("sorts pinned agents first, then by most recent activity across threads", () => {
    const model = buildAgentSidebarModel(
      [
        session({ id: "a", title: "A", updatedAt: "2026-09-04T09:00:00.000Z" }),
        session({
          id: "b",
          title: "B",
          updatedAt: "2026-09-04T08:00:00.000Z",
          pinned: true,
        }),
        session({ id: "c", title: "C", updatedAt: "2026-09-04T07:00:00.000Z" }),
        session({
          id: "c-t",
          title: "C thread",
          agentId: "c",
          threadKind: "normal",
          updatedAt: "2026-09-04T10:00:00.000Z",
        }),
      ],
      undefined
    )
    expect(model.chatFolders.map((f) => f.agentId)).toEqual(["b", "c", "a"])
  })
})
