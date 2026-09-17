import { afterEach, describe, expect, it, vi } from "vitest"
import {
  ChatAgentSchema,
  ChatAgentThreadSchema,
  ChatAgentThreadsResponseSchema,
} from "@/api/chatAgents"
import { ChatSidebarListSchema } from "@/api/chatSidebar"
import { AgentToolsResponseSchema } from "@/api/agentTools"
import { AgentArtifactListResultSchema } from "@/api/agentArtifacts"
import { fetchDittoAPI } from "./mockFetchDittoAPI"
import { simulatorChatAgentRows, simulatorSessions } from "./mockChatState"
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

describe("simulator agent and chat mutations", () => {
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
