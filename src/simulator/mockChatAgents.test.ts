import { afterEach, describe, expect, it, vi } from "vitest"
import {
  ChatAgentMoveResultSchema,
  ChatAgentSchema,
  ChatAgentThreadSchema,
  ChatAgentThreadsResponseSchema,
} from "@/api/chatAgents"
import { ChatPlacementResponseSchema } from "@/api/chatPlacement"
import {
  ConversationMoveBackResponseSchema,
  ConversationMoveResponseSchema,
} from "@/api/conversationMove"
import { ChatSidebarListSchema } from "@/api/chatSidebar"
import { AgentToolsResponseSchema } from "@/api/agentTools"
import { AgentArtifactListResultSchema } from "@/api/agentArtifacts"
import { fetchDittoAPI } from "./mockFetchDittoAPI"
import {
  simulatorChatAgentRows,
  simulatorConversationsBySession,
  simulatorSessions,
} from "./mockChatState"
import { restoreSimulatorAgentCustomizations } from "./simulatorAgentCustomizations"
import { handleMockChatAgents } from "./mockChatAgents"
import { handleMockChatSidebar } from "./mockChatSidebar"
import {
  clearSimulatorOverrides,
  setSimulatorOverride,
} from "./simulatorOverrides"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

const sidebar = `/api/v3/users/${SIMULATOR_USER_ID}/chat-sidebar`

afterEach(() => {
  clearSimulatorOverrides()
  vi.unstubAllGlobals()
  for (let i = simulatorChatAgentRows.length - 1; i >= 0; i--) {
    if (simulatorChatAgentRows[i]!.id.startsWith("sim-created-agent-"))
      simulatorChatAgentRows.splice(i, 1)
  }
  for (let i = simulatorSessions.length - 1; i >= 0; i--) {
    if (simulatorSessions[i]!.id.startsWith("sim-thread-"))
      simulatorSessions.splice(i, 1)
  }
})

describe("shared agent scenario", () => {
  it("answers only for its own agent and leaves the messages alone", () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        key === "ditto:sim:shared-agent" ? "owner" : null,
      setItem: () => {},
      removeItem: () => {},
    })
    const peer = "/api/v5/peer/agents"
    expect(
      handleMockChatAgents(`${peer}/avery/agent_main`)?.body
    ).toMatchObject({ agent: { owner_account_answers: true } })
    expect(handleMockChatAgents(`${peer}/avery/agent_main/messages`)).toBeNull()
    expect(handleMockChatAgents(`${peer}/robin/agent_main`)).toBeNull()
  })
})

describe("simulator agent and chat mutations", () => {
  it("keeps legacy avatar fields through an outfit change and reload", () => {
    const store = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    })
    const id = "sim-created-agent-paper"
    const legacy = { body: 2, tint: 1, headwear: 6, eyewear: 0, extra: 0 }
    const row = {
      id,
      kind: "chat" as const,
      name: "Ops",
      mainThreadId: id,
      pinned: false,
      metadata: { avatar: { ...legacy, unrelated: "ignore" } },
    }
    simulatorChatAgentRows.push(row)
    const result = handleMockChatAgents(`/api/v5/chat-agents/${id}`, {
      method: "PATCH",
      body: { avatar: { outfit: "tie" } },
    })
    const expected = { ...legacy, outfit: "tie" }
    expect(result?.status).toBe(200)
    expect(row.metadata.avatar).toEqual(expected)
    const restored = { ...row, metadata: { avatar: {} } }
    restoreSimulatorAgentCustomizations([restored])
    expect(restored.metadata.avatar).toEqual(expected)
  })

  it("returns the new status when an agent is archived and restored", () => {
    const path = "/api/v5/chat-agents/sim-chat-agent"
    for (const status of ["archived", "active"]) {
      const patched = handleMockChatAgents(path, {
        method: "PATCH",
        body: { status },
      })
      expect(patched?.body).toMatchObject({ status })
    }
  })

  it("keeps Launch's legacy agent, main chat and artifact namespace consistent", async () => {
    const directory = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${sidebar}?view=agents&agentLimit=50`)?.body
    )
    expect(
      directory.agents.find((agent) => agent.id === "sim-history-long")
    ).toMatchObject({
      name: "Launch",
      mainThreadId: "sim-history-long",
      threadCount: 1,
    })
    const launch = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${sidebar}?agentId=sim-history-long`)?.body
    )
    expect(launch.items).toMatchObject([
      {
        id: "sim-history-long",
        agentId: "sim-history-long",
        threadKind: "main",
        title: "Launch",
      },
    ])
    const main = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${sidebar}?agentId=main`)?.body
    )
    expect(main.items.map((item) => item.id)).not.toContain("sim-history-long")
    expect(
      main.items.find((item) => item.id === "sim-images-gallery")
    ).toMatchObject({ agentId: "main", threadKind: "normal" })
    const artifacts = await fetchDittoAPI(
      "/api/v5/agents/sim-history-long/artifacts",
      AgentArtifactListResultSchema
    )
    if (!artifacts.ok) throw artifacts.err
    expect(artifacts.ok.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Launch Partner Checklist",
          agentId: "sim-history-long",
        }),
      ])
    )
  })

  it("serves the editor tool catalog without a real backend fallthrough", async () => {
    const network = vi.fn(() => {
      throw new Error("unexpected real backend request")
    })
    vi.stubGlobal("fetch", network)
    const result = await fetchDittoAPI(
      `/api/v2/users/${SIMULATOR_USER_ID}/agent-tools`,
      AgentToolsResponseSchema
    )
    expect(result.ok?.tools[0]?.name).toBe("search_memory")
    expect(network).not.toHaveBeenCalled()
  })

  it("creates a named agent with a main chat, then a separate owned chat visible after refetch", async () => {
    const network = vi.fn(() => {
      throw new Error("unexpected real backend request")
    })
    vi.stubGlobal("fetch", network)
    const created = await fetchDittoAPI(
      "/api/v5/chat-agents",
      ChatAgentSchema,
      { method: "POST", body: { name: "Launch researcher" } }
    )
    if (!created.ok) throw created.err
    expect(created.ok.name).toBe("Launch researcher")
    const newChat = await fetchDittoAPI(
      `/api/v5/chat-agents/${created.ok.id}/threads`,
      ChatAgentThreadSchema,
      { method: "POST", body: { title: "Competitor notes" } }
    )
    if (!newChat.ok) throw newChat.err
    expect(newChat.ok.agentId).toBe(created.ok.id)
    expect(newChat.ok.threadKind).toBe("normal")
    expect(newChat.ok.id).not.toBe(created.ok.mainThreadId)
    const refetched = await fetchDittoAPI(
      `/api/v5/chat-agents/${created.ok.id}/threads`,
      ChatAgentThreadsResponseSchema
    )
    expect(refetched.ok?.items.map((row) => row.id)).toEqual(
      expect.arrayContaining([newChat.ok.id, created.ok.mainThreadId])
    )
    const lane = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${sidebar}?agentId=${created.ok.id}`)?.body
    )
    expect(lane.items.map((row) => row.title).sort()).toEqual([
      "Competitor notes",
      "Main chat",
    ])
    expect(lane.agents[0]?.threadCount).toBe(2)
    expect(network).not.toHaveBeenCalled()
  })

  it("preserves graph scope on agent creation and chat creation", () => {
    const agent = ChatAgentSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents", {
        method: "POST",
        body: { name: "Space planner", kg: "app_sim_research" },
      })?.body
    )
    expect(
      handleMockChatAgents(`/api/v5/chat-agents/${agent.id}/threads`, {
        method: "POST",
      })?.status
    ).toBe(404)
    const chat = ChatAgentThreadSchema.parse(
      handleMockChatAgents(
        `/api/v5/chat-agents/${agent.id}/threads?kg=app_sim_research`,
        { method: "POST", body: { title: "Scoped notes" } }
      )?.body
    )
    expect(chat.agentId).toBe(agent.id)
    expect(
      ChatSidebarListSchema.parse(
        handleMockChatSidebar(`${sidebar}?agentId=${agent.id}`)?.body
      ).items
    ).toEqual([])
    const scoped = ChatSidebarListSchema.parse(
      handleMockChatSidebar(
        `${sidebar}?kg=app_sim_research&agentId=${agent.id}`
      )?.body
    )
    expect(scoped.items).toHaveLength(2)
  })

  it("surfaces a failed create without fabricating a chat and recovers on retry", async () => {
    const path = "/api/v5/chat-agents/sim-chat-agent/threads"
    setSimulatorOverride(path, {
      method: "POST",
      status: 503,
      body: { error: "Chat creation temporarily unavailable" },
      times: 1,
    })
    const before = simulatorSessions.length
    const failed = await fetchDittoAPI(path, ChatAgentThreadSchema, {
      method: "POST",
      body: { title: "Retry me" },
    })
    expect(failed.err).toBeDefined()
    expect(simulatorSessions).toHaveLength(before)
    const retry = await fetchDittoAPI(path, ChatAgentThreadSchema, {
      method: "POST",
      body: { title: "Retry me" },
    })
    expect(retry.ok?.agentId).toBe("sim-chat-agent")
    expect(simulatorSessions).toHaveLength(before + 1)
  })
})

describe("simulator chat placement", () => {
  const place = (agentID: string, message: string) =>
    ChatPlacementResponseSchema.parse(
      handleMockChatAgents(`/api/v5/chat-agents/${agentID}/placement`, {
        method: "POST",
        body: { message },
      })?.body
    )

  it("places a message that names one of Main's chats and sends anything else to Main", () => {
    const created = ChatAgentThreadSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents/main/threads", {
        method: "POST",
        body: { title: "Lisbon trip" },
      })?.body
    )

    expect(place("main", "what should we book for the Lisbon trip")).toEqual({
      placed: true,
      threadID: created.id,
      title: "Lisbon trip",
      reason: "matched",
      confidence: 0.95,
    })
    expect(place("main", "what is the weather tomorrow")).toMatchObject({
      placed: false,
      threadID: "",
      reason: "no_match",
    })
    expect(place("main", "   ")).toMatchObject({
      placed: false,
      reason: "empty_message",
    })
  })

  it("prefers the chat whose whole title the message names", () => {
    const short = ChatAgentThreadSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents/main/threads", {
        method: "POST",
        body: { title: "Garden" },
      })?.body
    )
    const long = ChatAgentThreadSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents/main/threads", {
        method: "POST",
        body: { title: "Garden planning" },
      })?.body
    )

    // Whichever was created first, "Garden planning" names the longer one.
    expect(place("main", "more on the garden planning").threadID).toBe(long.id)
    expect(place("main", "water the garden today").threadID).toBe(short.id)
  })

  it("answers 404 for an agent that does not exist", () => {
    expect(
      handleMockChatAgents("/api/v5/chat-agents/no-such-agent/placement", {
        method: "POST",
        body: { message: "anything" },
      })
    ).toMatchObject({ status: 404 })
  })

  it("treats the fixtures' agent-less chats as Main's", () => {
    expect(
      place("main", "can you rerun the Workflow Proposal QA checks")
    ).toMatchObject({
      placed: true,
      threadID: "sim-workflow-proposal",
      title: "Workflow Proposal QA",
    })
  })

  it("never offers another agent's chat", () => {
    const agent = ChatAgentSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents", {
        method: "POST",
        body: { name: "Budget agent" },
      })?.body
    )
    handleMockChatAgents(`/api/v5/chat-agents/${agent.id}/threads`, {
      method: "POST",
      body: { title: "Lisbon budget" },
    })

    expect(place("main", "update the Lisbon budget")).toMatchObject({
      placed: false,
      reason: "no_match",
    })
  })
})

describe("simulator conversation move", () => {
  const move = (threadID: string, fromPairID: string) =>
    handleMockChatAgents(`/api/v5/chat-agents/main/threads/${threadID}/move`, {
      method: "POST",
      body: { fromPairID },
    })

  it("moves a placed conversation into a new chat under the same agent", () => {
    const source = ChatAgentThreadSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents/main/threads", {
        method: "POST",
        body: { title: "Lisbon trip" },
      })?.body
    )
    const pair = (id: string, minute: number, start = false) => ({
      id,
      timestamp: new Date(Date.UTC(2026, 8, 30, 12, minute)),
      ...(start ? { metadata: { conversationStart: "home" } } : {}),
    })
    // Newest first, as the store keeps them.
    simulatorConversationsBySession.set(source.id, [
      pair("weather-2", 11),
      pair("weather-1", 10, true),
      pair("trip-1", 0),
    ])

    const result = move(source.id, "weather-1")

    expect(result?.status).toBe(201)
    const moved = ConversationMoveResponseSchema.parse(result?.body)
    expect(moved.movedPairs).toBe(2)
    expect(moved.thread.id).not.toBe(source.id)
    expect(moved.thread.agentId).toBe("main")
    expect(
      simulatorConversationsBySession.get(source.id)?.map((item) => item.id)
    ).toEqual(["trip-1"])
    expect(
      simulatorConversationsBySession
        .get(moved.thread.id)
        ?.map((item) => item.id)
    ).toEqual(["weather-2", "weather-1"])

    simulatorConversationsBySession.delete(source.id)
    simulatorConversationsBySession.delete(moved.thread.id)
  })

  it("refuses to move a whole chat or a message it does not hold", () => {
    const source = ChatAgentThreadSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents/main/threads", {
        method: "POST",
        body: { title: "Short chat" },
      })?.body
    )
    simulatorConversationsBySession.set(source.id, [
      { id: "only-1", timestamp: new Date(Date.UTC(2026, 8, 30, 12, 0)) },
    ])

    expect(move(source.id, "only-1")).toMatchObject({
      status: 409,
      body: { code: "move_nothing_before" },
    })
    expect(move(source.id, "missing")).toMatchObject({
      status: 404,
      body: { code: "move_not_found" },
    })
    expect(
      simulatorConversationsBySession.get(source.id)?.map((item) => item.id)
    ).toEqual(["only-1"])

    simulatorConversationsBySession.delete(source.id)
  })

  it("refuses to move another agent's chat, as if it did not exist", () => {
    const agent = ChatAgentSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents", {
        method: "POST",
        body: { name: "Budget agent" },
      })?.body
    )
    const theirs = ChatAgentThreadSchema.parse(
      handleMockChatAgents(`/api/v5/chat-agents/${agent.id}/threads`, {
        method: "POST",
        body: { title: "Lisbon budget" },
      })?.body
    )
    simulatorConversationsBySession.set(theirs.id, [
      {
        id: "budget-2",
        timestamp: new Date(Date.UTC(2026, 8, 30, 12, 10)),
        metadata: { conversationStart: "home" },
      },
      { id: "budget-1", timestamp: new Date(Date.UTC(2026, 8, 30, 12, 0)) },
    ])

    expect(move(theirs.id, "budget-2")).toMatchObject({
      status: 404,
      body: { code: "not_found" },
    })
    expect(
      simulatorConversationsBySession.get(theirs.id)?.map((item) => item.id)
    ).toEqual(["budget-2", "budget-1"])

    simulatorConversationsBySession.delete(theirs.id)
  })
})

describe("simulator conversation move back", () => {
  const post = (threadID: string, action: string, body: object = {}) =>
    handleMockChatAgents(
      `/api/v5/chat-agents/main/threads/${threadID}/${action}`,
      { method: "POST", body }
    )
  const pair = (id: string, minute: number, start = false) => ({
    id,
    timestamp: new Date(Date.UTC(2026, 8, 30, 12, minute)),
    ...(start ? { metadata: { conversationStart: "home" } } : {}),
  })
  const idsIn = (threadID: string) =>
    simulatorConversationsBySession.get(threadID)?.map((item) => item.id)

  it("returns a moved conversation to the chat it came from and retires the new one", () => {
    const source = ChatAgentThreadSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents/main/threads", {
        method: "POST",
        body: { title: "Lisbon trip" },
      })?.body
    )
    simulatorConversationsBySession.set(source.id, [
      pair("trip-2", 20, true),
      pair("weather-1", 10, true),
      pair("trip-1", 0),
    ])
    const moved = ConversationMoveResponseSchema.parse(
      post(source.id, "move", { fromPairID: "weather-1" })?.body
    )
    // The new chat remembers where it came from.
    expect(moved.thread.metadata?.movedFrom?.threadID).toBe(source.id)
    // Something more is said in the new chat before the reader changes their mind.
    simulatorConversationsBySession.set(moved.thread.id, [
      pair("weather-2", 15),
      pair("weather-1", 10, true),
    ])

    const result = post(moved.thread.id, "move-back")

    expect(result?.status).toBe(200)
    expect(ConversationMoveBackResponseSchema.parse(result?.body)).toEqual({
      originThreadID: source.id,
      movedPairs: 2,
    })
    expect(idsIn(source.id)).toEqual([
      "trip-2",
      "weather-2",
      "weather-1",
      "trip-1",
    ])
    expect(simulatorSessions.some((row) => row.id === moved.thread.id)).toBe(
      false
    )
    expect(simulatorConversationsBySession.has(moved.thread.id)).toBe(false)

    simulatorConversationsBySession.delete(source.id)
  })

  it("refuses for a chat that was not moved, or whose origin is gone", () => {
    const source = ChatAgentThreadSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents/main/threads", {
        method: "POST",
        body: { title: "Lisbon trip" },
      })?.body
    )
    simulatorConversationsBySession.set(source.id, [
      pair("weather-1", 10, true),
      pair("trip-1", 0),
    ])
    expect(post(source.id, "move-back")).toMatchObject({
      status: 409,
      body: { code: "move_no_origin" },
    })

    const moved = ConversationMoveResponseSchema.parse(
      post(source.id, "move", { fromPairID: "weather-1" })?.body
    )
    simulatorSessions.splice(
      simulatorSessions.findIndex((row) => row.id === source.id),
      1
    )
    expect(post(moved.thread.id, "move-back")).toMatchObject({
      status: 409,
      body: { code: "move_origin_gone" },
    })
    expect(idsIn(moved.thread.id)).toEqual(["weather-1"])

    simulatorConversationsBySession.delete(source.id)
    simulatorConversationsBySession.delete(moved.thread.id)
  })

  it("refuses to move back another agent's chat, or into another agent's chat", () => {
    const agent = ChatAgentSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents", {
        method: "POST",
        body: { name: "Budget agent" },
      })?.body
    )
    const theirs = ChatAgentThreadSchema.parse(
      handleMockChatAgents(`/api/v5/chat-agents/${agent.id}/threads`, {
        method: "POST",
        body: { title: "Lisbon budget" },
      })?.body
    )
    simulatorConversationsBySession.set(theirs.id, [
      pair("budget-2", 10, true),
      pair("budget-1", 0),
    ])
    const theirMove = ConversationMoveResponseSchema.parse(
      handleMockChatAgents(
        `/api/v5/chat-agents/${agent.id}/threads/${theirs.id}/move`,
        { method: "POST", body: { fromPairID: "budget-2" } }
      )?.body
    )

    // Main's route cannot move back a chat that belongs to another agent.
    expect(post(theirMove.thread.id, "move-back")).toMatchObject({
      status: 404,
      body: { code: "not_found" },
    })
    expect(idsIn(theirMove.thread.id)).toEqual(["budget-2"])

    // Nor can one of Main's chats be sent back into another agent's chat.
    const mine = ChatAgentThreadSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents/main/threads", {
        method: "POST",
        body: { title: "Lisbon trip" },
      })?.body
    )
    const mineRow = simulatorSessions.find((row) => row.id === mine.id)!
    mineRow.metadata = {
      ...mineRow.metadata,
      movedFrom: { threadID: theirs.id },
    }
    simulatorConversationsBySession.set(mine.id, [pair("trip-1", 20, true)])
    expect(post(mine.id, "move-back")).toMatchObject({
      status: 409,
      body: { code: "move_origin_gone" },
    })
    expect(idsIn(theirs.id)).toEqual(["budget-1"])
    expect(idsIn(mine.id)).toEqual(["trip-1"])

    for (const id of [theirs.id, theirMove.thread.id, mine.id])
      simulatorConversationsBySession.delete(id)
  })
})

describe("simulator agent thread filtering", () => {
  it("treats missing threadKind as normal, includes folded on status=all, and excludes deleted", () => {
    const agent = ChatAgentSchema.parse(
      handleMockChatAgents("/api/v5/chat-agents", {
        method: "POST",
        body: { name: "Filter test agent" },
      })?.body
    )
    const now = new Date().toISOString()
    const base = {
      userId: SIMULATOR_USER_ID,
      agentId: agent.id,
      type: "chat" as const,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    }
    simulatorSessions.push(
      {
        ...base,
        id: "sim-thread-legacy-normal",
        title: "Legacy plain chat",
        status: "folded",
      },
      {
        ...base,
        id: "sim-thread-deleted-normal",
        title: "Deleted chat",
        status: "deleted",
        threadKind: "normal",
      },
      {
        ...base,
        id: "sim-thread-mcp",
        title: "MCP session",
        status: "active",
        threadKind: "mcp_session",
      }
    )

    const normalAll = ChatAgentThreadsResponseSchema.parse(
      handleMockChatAgents(
        `/api/v5/chat-agents/${agent.id}/threads?status=all&thread_kind=normal&limit=500`,
        { method: "GET" }
      )?.body
    )
    expect(normalAll.items.map((row) => row.id)).toContain(
      "sim-thread-legacy-normal"
    )
    expect(normalAll.items.map((row) => row.id)).not.toContain(
      "sim-thread-deleted-normal"
    )
    expect(normalAll.items.map((row) => row.id)).not.toContain("sim-thread-mcp")

    const mcpOnly = ChatAgentThreadsResponseSchema.parse(
      handleMockChatAgents(
        `/api/v5/chat-agents/${agent.id}/threads?status=all&thread_kind=mcp_session`,
        { method: "GET" }
      )?.body
    )
    expect(mcpOnly.items.map((row) => row.id)).toEqual(["sim-thread-mcp"])
  })
})

describe("simulator agent merge", () => {
  it("hands the source's chats to the target and removes the source", () => {
    const create = (name: string) =>
      ChatAgentSchema.parse(
        handleMockChatAgents("/api/v5/chat-agents", {
          method: "POST",
          body: { name },
        })?.body
      )
    const target = create("Merge target")
    const source = create("Merge source")
    const merge = (sourceAgentIds: string[]) =>
      handleMockChatAgents(`/api/v5/chat-agents/${target.id}/merge`, {
        method: "POST",
        body: { sourceAgentIds },
      })
    expect(merge([target.id])?.status).toBe(400)
    expect(merge(["no-such-agent"])?.status).toBe(404)

    const merged = merge([source.id])
    expect(merged?.status).toBe(200)
    expect(ChatAgentMoveResultSchema.parse(merged?.body).moved.threads).toBe(1)
    const threads = (id: string) =>
      handleMockChatAgents(
        `/api/v5/chat-agents/${id}/threads?status=all&thread_kind=normal&limit=500`
      )
    expect(threads(source.id)?.status).toBe(404)
    expect(
      ChatAgentThreadsResponseSchema.parse(threads(target.id)?.body).items.map(
        (row) => row.id
      )
    ).toEqual([source.mainThreadId])
  })
})
