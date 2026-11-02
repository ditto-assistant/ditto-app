import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatAgentThreadSchema } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

const kg = "app_sim_writing"
const id = `main:${kg}`
const base = `/api/v3/users/${SIMULATOR_USER_ID}/sessions`
const path = (sessionId = "main", scope = kg) =>
  `${base}/${encodeURIComponent(sessionId)}?kg=${scope}`
let saved: Map<string, string>
let network: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.resetModules()
  saved = new Map()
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

describe("canonical personally-owned Space Main simulator contract", () => {
  it("handles canonical reads and writes through both API wrappers without network", async () => {
    const { fetchDittoAPI } = await import("./mockFetchDittoAPI")
    const { fetchWithDittoHeaders } = await import("./mockFetch")
    const read = await fetchDittoAPI(path(), SessionSchema)
    expect(read.ok).toMatchObject({ id, kgID: kg, agentId: id })
    const response = await fetchWithDittoHeaders(path(id), {
      method: "PATCH",
      body: JSON.stringify({
        title: "Writing partner",
        metadata: { description: "Local only" },
      }),
    })
    expect(response.status).toBe(200)
    expect(SessionSchema.parse(await response.json())).toMatchObject({
      id,
      title: "Writing partner",
    })
    expect(
      (await fetchDittoAPI(path(), SessionSchema)).ok?.metadata?.description
    ).toBe("Local only")
    // First test after vi.resetModules() pays the cold import of every
    // simulator module, including the src/simulator/routes table.
  }, 20_000)

  it("returns virtual canonical metadata for aliases without creating a session or agent", async () => {
    const { handleMockAgentSettings } = await import("./mockAgentSettings")
    const { simulatorSessions, simulatorChatAgentRows } =
      await import("./mockChatState")
    const before = [simulatorSessions.length, simulatorChatAgentRows.length]
    for (const requested of ["main", id]) {
      const response = handleMockAgentSettings(path(requested))!
      expect(response.status).toBe(200)
      expect(SessionSchema.parse(response.body)).toMatchObject({
        id,
        agentId: id,
        kgID: kg,
        title: "Main Ditto",
        threadKind: "main",
        metadata: {},
        createdAt: "0001-01-01T00:00:00Z",
        updatedAt: "0001-01-01T00:00:00Z",
      })
    }
    expect([simulatorSessions.length, simulatorChatAgentRows.length]).toEqual(
      before
    )
    expect(saved.size).toBe(0)
  })

  it("materializes once on settings save, propagates the name, and reloads the exact identity", async () => {
    const { handleMockAgentSettings } = await import("./mockAgentSettings")
    const { simulatorChatAgentsForGraph, simulatorSessionsForGraph } =
      await import("./mockChatSidebar")
    const first = handleMockAgentSettings(path(), {
      method: "PATCH",
      body: {
        title: "Writing partner",
        metadata: { description: "Keep drafts concise", policy: "preserved" },
      },
    })!
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ id, agentId: id, kgID: kg })
    expect(simulatorChatAgentsForGraph(kg)).toMatchObject([
      { id, name: "Writing partner", mainThreadId: id, kind: "chat", kgId: kg },
    ])
    handleMockAgentSettings(path(id), {
      method: "PATCH",
      body: {
        metadata: { description: "Revised details" },
      },
    })
    expect(simulatorSessionsForGraph(kg)).toHaveLength(1)
    // Canonical Main uses the backend's atomic metadata merge; ordinary agent
    // sessions keep their existing wholesale replacement contract.
    expect(simulatorSessionsForGraph(kg)[0]?.metadata).toMatchObject({
      description: "Revised details",
      policy: "preserved",
    })
    vi.resetModules()
    const reloaded = await import("./mockAgentSettings")
    expect(reloaded.handleMockAgentSettings(path())?.body).toMatchObject({
      id,
      title: "Writing partner",
      metadata: { description: "Revised details", policy: "preserved" },
    })
    const directory = await import("./mockChatSidebar")
    expect(directory.simulatorChatAgentsForGraph(kg)).toHaveLength(1)
    expect(
      directory.simulatorChatAgentsForGraph("").some((agent) => agent.id === id)
    ).toBe(false)
  })

  it.each(["main", id])(
    "creates a distinct child with canonical owner through %s",
    async (requested) => {
      const { handleMockChatAgents } = await import("./mockChatAgents")
      const { simulatorSessionsForGraph } = await import("./mockChatSidebar")
      const response = handleMockChatAgents(
        `/api/v5/chat-agents/${encodeURIComponent(requested)}/threads?kg=${kg}`,
        {
          method: "POST",
          body: { title: "Draft outline" },
        }
      )!
      expect(response.status).toBe(201)
      const child = ChatAgentThreadSchema.parse(response.body)
      expect(child).toMatchObject({
        agentId: id,
        threadKind: "normal",
        title: "Draft outline",
      })
      expect(child.id).not.toBe(id)
      expect(
        simulatorSessionsForGraph(kg).map((session) => session.id)
      ).toEqual(expect.arrayContaining([id, child.id]))
      expect(
        simulatorSessionsForGraph("").some((session) => session.id === child.id)
      ).toBe(false)
    }
  )

  it("rejects wrong graph, shared, company and unregistered missing Mains without insertion", async () => {
    const { handleMockAgentSettings } = await import("./mockAgentSettings")
    const { handleMockChatAgents } = await import("./mockChatAgents")
    const { simulatorSessions } = await import("./mockChatState")
    const before = simulatorSessions.length
    for (const [requested, scope] of [
      [id, ""],
      [id, "app_sim_research"],
      ["main", "app_weather_simulator"],
      ["main", "app_omniaura_simulator"],
      ["main", "app_unknown_simulator"],
    ]) {
      for (const method of ["GET", "PATCH"])
        expect(
          handleMockAgentSettings(path(requested, scope), {
            method,
            body: { title: "Must not save" },
          })?.status
        ).toBe(404)
      expect(
        handleMockChatAgents(
          `/api/v5/chat-agents/${encodeURIComponent(requested!)}/threads?kg=${scope}`,
          { method: "POST" }
        )?.status
      ).toBe(404)
    }
    expect(simulatorSessions).toHaveLength(before)
  })

  it("preserves an exact-graph legacy literal main and rejects a duplicate canonical main", async () => {
    const { handleMockAgentSettings } = await import("./mockAgentSettings")
    const { simulatorSessions, simulatorChatAgentRows } =
      await import("./mockChatState")
    const main = simulatorSessions.find((session) => session.id === "main")!
    main.kgID = kg
    const agent = simulatorChatAgentRows.find((row) => row.id === "main")!
    agent.kgId = kg
    expect(handleMockAgentSettings(path())?.body).toMatchObject({
      id: "main",
      kgID: kg,
    })
    expect(handleMockAgentSettings(path(id))?.status).toBe(404)
    expect(
      handleMockAgentSettings(path(id), {
        method: "PATCH",
        body: { title: "Duplicate" },
      })?.status
    ).toBe(404)
  })
})
