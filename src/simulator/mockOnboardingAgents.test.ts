import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatAgentsResponseSchema } from "@/api/chatAgents"
import { ChatSidebarListSchema } from "@/api/chatSidebar"
import { OnboardingJourneySchema } from "@/api/onboarding"
import { SessionSchema } from "@/api/sessions"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

const journeyPath = "/api/v5/onboarding/journeys"
const agentId = "sim-template-agent"
const threadId = "sim-template-thread"
const sessionPath = `/api/v3/users/${SIMULATOR_USER_ID}/sessions/${threadId}`
let network: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.resetModules()
  const saved = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  })
  network = vi.fn(() => {
    throw new Error("Unexpected real backend fallthrough")
  })
  vi.stubGlobal("fetch", network)
})
afterEach(() => {
  expect(network).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

describe("onboarding agents share the simulator directory and configuration", () => {
  it("makes the created agent and its real main session visible in the same scope", async () => {
    const { fetchDittoAPI } = await import("./mockFetchDittoAPI")
    const initial = await fetchDittoAPI(
      "/api/v5/chat-agents",
      ChatAgentsResponseSchema
    )
    expect(initial.ok?.agents.some((agent) => agent.id === agentId)).toBe(false)
    const created = await fetchDittoAPI(journeyPath, OnboardingJourneySchema, {
      method: "POST",
    })
    expect(created.ok?.agentId).toBe(agentId)
    const directory = await fetchDittoAPI(
      "/api/v5/chat-agents",
      ChatAgentsResponseSchema
    )
    expect(
      directory.ok?.agents.find((agent) => agent.id === agentId)
    ).toMatchObject({
      name: "Docs to Notion assistant",
      mainThreadId: threadId,
      threadCount: 1,
      kgId: "",
    })
    const chats = await fetchDittoAPI(
      `/api/v3/users/${SIMULATOR_USER_ID}/chat-sidebar?agentId=${agentId}`,
      ChatSidebarListSchema
    )
    expect(chats.ok?.items).toEqual([
      expect.objectContaining({ id: threadId, agentId, threadKind: "main" }),
    ])
    const configuration = await fetchDittoAPI(sessionPath, SessionSchema)
    expect(configuration.ok).toMatchObject({
      id: threadId,
      agentId,
      threadKind: "main",
      metadata: {
        description: expect.stringContaining(
          "Confirm the destination before writing"
        ),
        allowed_tools: [],
      },
    })
    const otherScope = await fetchDittoAPI(
      "/api/v5/chat-agents?kg=app_sim_research",
      ChatAgentsResponseSchema
    )
    expect(otherScope.ok?.agents.some((agent) => agent.id === agentId)).toBe(
      false
    )
    expect(
      (await fetchDittoAPI(`${sessionPath}?kg=app_sim_research`, SessionSchema))
        .err
    ).toBeDefined()
  })

  it("keeps configuration edits and avoids duplicate records when setup is reopened", async () => {
    const { fetchDittoAPI } = await import("./mockFetchDittoAPI")
    await fetchDittoAPI(journeyPath, OnboardingJourneySchema, {
      method: "POST",
    })
    const configured = await fetchDittoAPI(sessionPath, SessionSchema, {
      method: "PATCH",
      body: {
        title: "Reviewed Docs assistant",
        allowedTools: ["search_memory"],
        metadata: {
          description: "Confirm each destination",
          custom_policy: "keep",
        },
      },
    })
    expect(configured.err).toBeUndefined()
    await fetchDittoAPI(journeyPath, OnboardingJourneySchema, {
      method: "POST",
    })
    expect((await fetchDittoAPI(sessionPath, SessionSchema)).ok).toMatchObject({
      title: "Reviewed Docs assistant",
      metadata: {
        description: "Confirm each destination",
        custom_policy: "keep",
        allowed_tools: ["search_memory"],
      },
    })
    const { simulatorChatAgentRows, simulatorSessions } =
      await import("./mockChatState")
    expect(
      simulatorChatAgentRows.filter((agent) => agent.id === agentId)
    ).toHaveLength(1)
    expect(
      simulatorSessions.filter((session) => session.id === threadId)
    ).toHaveLength(1)
  })
})
