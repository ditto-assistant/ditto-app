import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ChatSidebarListSchema } from "@/api/chatSidebar"
import type { Session } from "@/api/sessions"
import { buildAgentSidebarModel } from "@/components/threads/agentFolders"
import { simulatorChatAgentRows, simulatorSessions } from "./mockChatState"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import { resetSimulatorFlags, setSimulatorFlags } from "./simulatorFlags"
import {
  handleMockChatSidebar,
  resetMockChatSidebarState,
  simulatorSessionsForGraph,
} from "./mockChatSidebar"

const base = `/api/v3/users/${SIMULATOR_USER_ID}/chat-sidebar`

describe("mock chat sidebar handler", () => {
  it("uses the current agent scope for legacy sessions after a scope change", () => {
    const agent = {
      id: "test-sidebar-scope-agent",
      kind: "chat" as const,
      name: "Test agent",
      mainThreadId: "test-sidebar-scope-session",
      pinned: false,
      kgId: "app_test_first",
    }
    const session = {
      ...simulatorSessions[0]!,
      id: "test-sidebar-scope-session",
      agentId: agent.id,
      kgID: undefined,
      metadata: null,
    }
    const duplicate = { ...agent, kgId: "app_test_duplicate" }
    simulatorChatAgentRows.push(agent, duplicate)
    simulatorSessions.push(session)
    try {
      expect(simulatorSessionsForGraph("app_test_first")).toContain(session)
      expect(simulatorSessionsForGraph("app_test_duplicate")).not.toContain(
        session
      )
      agent.kgId = "app_test_second"
      expect(simulatorSessionsForGraph("app_test_first")).not.toContain(session)
      expect(simulatorSessionsForGraph("app_test_second")).toContain(session)
    } finally {
      simulatorChatAgentRows.pop()
      simulatorChatAgentRows.pop()
      simulatorSessions.pop()
    }
  })

  it("renders an agent main thread once when agent metadata is present", () => {
    const body = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?q=Research`)?.body
    )
    const model = buildAgentSidebarModel(body.items, body.agents)
    const research = model.chatFolders.find(
      (folder) => folder.mainThread.id === "sim-agent-research-main"
    )
    expect(research).toBeDefined()
    expect(
      research?.threads.some(
        (thread) => thread.id === "sim-agent-research-main"
      )
    ).toBe(false)
  })
  beforeEach(() => {
    resetMockChatSidebarState()
  })

  afterEach(() => {
    resetMockChatSidebarState()
  })

  it("returns bounded metadata pages with stable scoped cursors", () => {
    const first = handleMockChatSidebar(`${base}?limit=2&pinnedLimit=1`)
    expect(first?.status).toBe(200)
    const firstBody = ChatSidebarListSchema.parse(first?.body)

    expect(firstBody.items).toHaveLength(2)
    expect(firstBody.nextCursor).toContain("%1F")
    expect(decodeURIComponent(firstBody.nextCursor)).toContain(
      `${SIMULATOR_USER_ID}::recent`
    )

    const second = handleMockChatSidebar(
      `${base}?limit=2&cursor=${encodeURIComponent(firstBody.nextCursor)}`
    )
    const secondBody = ChatSidebarListSchema.parse(second?.body)

    expect(secondBody.items.map((item) => item.id)).not.toContain(
      firstBody.items[0]?.id
    )
    expect(secondBody.items.map((item) => item.id)).not.toContain(
      firstBody.items[1]?.id
    )
  })

  it("continues from a descending tuple when the cursor row moves", () => {
    const first = handleMockChatSidebar(`${base}?limit=2`)
    const firstBody = ChatSidebarListSchema.parse(first?.body)
    const cursorRow = simulatorSessions.find(
      (session) => session.id === firstBody.items[1]?.id
    )
    if (!cursorRow) throw new Error("missing cursor row")
    const previousUpdatedAt = cursorRow.updatedAt
    cursorRow.updatedAt = "2026-09-13T00:00:00.000Z"
    try {
      const second = handleMockChatSidebar(
        `${base}?limit=2&cursor=${encodeURIComponent(firstBody.nextCursor)}`
      )
      expect(second?.status).toBe(200)
      const secondBody = ChatSidebarListSchema.parse(second?.body)

      expect(secondBody.items.map((item) => item.id)).not.toContain(
        firstBody.items[0]?.id
      )
      expect(secondBody.items.map((item) => item.id)).not.toContain(
        firstBody.items[1]?.id
      )
    } finally {
      cursorRow.updatedAt = previousUpdatedAt
    }
  })

  it("continues from a descending tuple when the cursor row disappears", () => {
    const first = handleMockChatSidebar(`${base}?limit=2`)
    const firstBody = ChatSidebarListSchema.parse(first?.body)
    const cursorRow = simulatorSessions.find(
      (session) => session.id === firstBody.items[1]?.id
    )
    if (!cursorRow) throw new Error("missing cursor row")
    const previousStatus = cursorRow.status
    cursorRow.status = "archived"
    try {
      const second = handleMockChatSidebar(
        `${base}?limit=2&cursor=${encodeURIComponent(firstBody.nextCursor)}`
      )
      expect(second?.status).toBe(200)
      const secondBody = ChatSidebarListSchema.parse(second?.body)

      expect(secondBody.items.map((item) => item.id)).not.toContain(
        firstBody.items[0]?.id
      )
      expect(secondBody.items.map((item) => item.id)).not.toContain(
        firstBody.items[1]?.id
      )
    } finally {
      cursorRow.status = previousStatus
    }
  })

  it("rejects malformed and cross-scope cursors instead of restarting", () => {
    expect(handleMockChatSidebar(`${base}?cursor=not-a-cursor`)?.status).toBe(
      400
    )

    const telegram = handleMockChatSidebar(`${base}?q=telegram&limit=1`)
    const telegramBody = ChatSidebarListSchema.parse(telegram?.body)
    expect(telegramBody.nextCursor).not.toBe("")

    const crossScope = handleMockChatSidebar(
      `${base}?q=slack&limit=1&cursor=${encodeURIComponent(
        telegramBody.nextCursor
      )}`
    )
    expect(crossScope?.status).toBe(400)
    expect(crossScope?.body).toMatchObject({ error: "bad_cursor" })
  })

  it("rejects unsupported request providers and accepts googlemessages", () => {
    const unsupported = handleMockChatSidebar(`${base}?provider=imap`)
    expect(unsupported?.status).toBe(400)
    expect(unsupported?.body).toMatchObject({ error: "bad_provider" })
    expect(handleMockChatSidebar(`${base}?provider=foo-telegram`)?.status).toBe(
      400
    )

    const googleMessages = handleMockChatSidebar(
      `${base}?provider=googlemessages`
    )
    expect(googleMessages?.status).toBe(200)
    const body = ChatSidebarListSchema.parse(googleMessages?.body)
    expect(body.items).toEqual([])
  })

  it("searches title and connection metadata without reading messages", () => {
    const result = handleMockChatSidebar(
      `${base}?q=${encodeURIComponent("telegram")}&limit=5`
    )
    const body = ChatSidebarListSchema.parse(result?.body)

    expect(body.items.length).toBeGreaterThan(0)
    expect(
      body.items.every((item) => item.metadata?.provider === "telegram")
    ).toBe(true)
    expect(body.agents.length).toBeGreaterThan(0)
    expect(body.agents[0]?.connections[0]?.kind).toBe("connector")
  })

  describe("searches exactly the backend's columns", () => {
    const session = (id: string, patch: Partial<Session>): Session => ({
      id,
      type: "chat",
      title: "Plain row",
      status: "active",
      pinned: false,
      metadata: null,
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-04-01T00:00:00.000Z",
      ...patch,
    })
    const metadata = (value: Record<string, unknown>) =>
      value as unknown as Session["metadata"]
    const search = (q: string) =>
      ChatSidebarListSchema.parse(
        handleMockChatSidebar(
          `${base}?q=${encodeURIComponent(q)}&limit=100&pinnedLimit=50`
        )?.body
      )
    const rowIds = (body: ReturnType<typeof search>) =>
      [...body.items, ...body.pinned.items].map((item) => item.id)
    const withSessions = (added: Session[], run: () => void) => {
      simulatorSessions.push(...added)
      try {
        run()
      } finally {
        simulatorSessions.splice(
          simulatorSessions.length - added.length,
          added.length
        )
      }
    }

    // ListChatSidebarThreads: title plus these metadata keys, case-insensitive.
    it.each([
      ["title", { title: "ZQ-Title-Token" }],
      ["metadata.chat", { metadata: metadata({ chat: "ZQ-Title-Token" }) }],
      [
        "metadata.connector",
        { metadata: metadata({ connector: "ZQ-Title-Token" }) },
      ],
      [
        "metadata.threadId",
        { metadata: metadata({ threadId: "ZQ-Title-Token" }) },
      ],
      [
        "metadata.threadKind",
        { metadata: metadata({ threadKind: "ZQ-Title-Token" }) },
      ],
      [
        "metadata.contactName",
        { metadata: metadata({ contactName: "ZQ-Title-Token" }) },
      ],
      [
        "metadata.contactHandle",
        { metadata: metadata({ contactHandle: "ZQ-Title-Token" }) },
      ],
    ] as const)("matches a row by %s", (_field, patch) => {
      withSessions([session("zq-allowed", patch)], () => {
        expect(rowIds(search("zq-title-token"))).toEqual(["zq-allowed"])
      })
    })

    it("matches rows by their agent's name and description", () => {
      const byName = search("ops agent")
      expect(rowIds(byName)).toEqual(
        expect.arrayContaining([
          "sim-agent-ops-main",
          ...Array.from({ length: 11 }, (_, i) => `sim-agent-ops-t${i + 1}`),
        ])
      )
      expect(byName.agents.map((agent) => agent.id)).toContain(
        "sim-chat-agent-ops"
      )

      withSessions(
        [
          session("zq-described-main", {
            agentId: "zq-described",
            threadKind: "main",
            metadata: metadata({ description: "Watches ZQ-Description-Token" }),
          }),
          // No metadata of its own: only the joined agent can match it.
          session("zq-described-child", {
            agentId: "zq-described",
            threadKind: "normal",
            updatedAt: "2026-03-01T00:00:00.000Z",
          }),
        ],
        () => {
          const body = search("zq-description-token")
          expect(rowIds(body).sort()).toEqual([
            "zq-described-child",
            "zq-described-main",
          ])
          expect(body.agents.map((agent) => agent.id)).toEqual(["zq-described"])
        }
      )
    })

    it("never matches columns the backend does not search", () => {
      const excluded = session("zq-excluded-id-token", {
        metadata: metadata({
          provider: "zq-provider-token",
          logoKey: "zq-logo-token",
          source: "zq-source-token",
          latestSenderName: "zq-sender-token",
          // Only the AGENT's description is searched, never a thread's.
          description: "zq-thread-description-token",
          inference: { slug: "zq-slug-token", harness: "zq-harness-token" },
        }),
      })
      withSessions([excluded], () => {
        for (const q of [
          "zq-excluded-id-token",
          "zq-provider-token",
          "zq-logo-token",
          "zq-source-token",
          "zq-sender-token",
          "zq-thread-description-token",
          "zq-slug-token",
          "zq-harness-token",
        ]) {
          const body = search(q)
          expect(rowIds(body), q).toEqual([])
          expect(body.agents, q).toEqual([])
        }
      })
      // Agent ids are not searched either; only name and description are.
      expect(
        search("sim-chat-agent-ops").agents.map((agent) => agent.id)
      ).toEqual([])
    })
  })

  it("keeps non-main graph scope isolated from main fixtures", () => {
    const result = handleMockChatSidebar(
      `${base}?kg=app_omniaura_simulator&limit=5`
    )
    const body = ChatSidebarListSchema.parse(result?.body)

    expect(body.items).toEqual([])
    expect(body.agents).toEqual([])
    expect(body.agentsTotal).toBe(0)
  })

  it("lists agents independently of recent chat pages, including quiet agents", () => {
    const first = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?view=agents&agentLimit=2`)?.body
    )
    expect(first.items).toEqual([])
    expect(first.pinned.items).toEqual([])
    expect(first.agents).toHaveLength(2)
    expect(first.agentNextCursor).not.toBe("")
    expect(first.agentsTotal).toBeGreaterThan(50)
    const second = ChatSidebarListSchema.parse(
      handleMockChatSidebar(
        `${base}?view=agents&agentLimit=2&agentCursor=${encodeURIComponent(first.agentNextCursor)}`
      )?.body
    )
    expect(second.agents).toHaveLength(2)
    expect(
      second.agents.every(
        (row) => !first.agents.some((prior) => prior.id === row.id)
      )
    ).toBe(true)
    const quiet = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?view=agents&q=scratch&agentLimit=2`)?.body
    )
    expect(quiet.agents.map((row) => row.id)).toEqual(["sim-chat-agent-empty"])
    expect(quiet.items).toEqual([])
  })

  it("isolates agent pages, pinned rows, search and cursors by exact owner", () => {
    const first = ChatSidebarListSchema.parse(
      handleMockChatSidebar(
        `${base}?agentId=sim-chat-agent-ops&limit=2&pinnedLimit=1`
      )?.body
    )
    expect(first.items).toHaveLength(2)
    expect(first.pinned.items).toHaveLength(1)
    expect(
      [...first.items, ...first.pinned.items].every(
        (row) => row.agentId === "sim-chat-agent-ops"
      )
    ).toBe(true)
    expect(first.agents.map((row) => row.id)).toEqual(["sim-chat-agent-ops"])
    const second = ChatSidebarListSchema.parse(
      handleMockChatSidebar(
        `${base}?agentId=sim-chat-agent-ops&limit=2&cursor=${encodeURIComponent(first.nextCursor)}`
      )?.body
    )
    expect(
      second.items.every(
        (row) => !first.items.some((prior) => prior.id === row.id)
      )
    ).toBe(true)
    expect(
      handleMockChatSidebar(
        `${base}?agentId=sim-chat-agent&cursor=${encodeURIComponent(first.nextCursor)}`
      )?.status
    ).toBe(400)
    const unrelated = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?agentId=sim-chat-agent&q=Ops`)?.body
    )
    expect(unrelated.items).toEqual([])
    expect(unrelated.agents).toEqual([])
    const main = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?agentId=main&limit=100`)?.body
    )
    expect(main.items.length).toBeGreaterThan(1)
    expect(main.items.every((row) => row.agentId === "main")).toBe(true)
  })

  it("provides one-chat agents, named connections, and an isolated space", () => {
    const directory = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?view=agents&agentLimit=100`)?.body
    )
    expect(
      directory.agents.find((row) => row.id === "sim-chat-agent-planning")
        ?.threadCount
    ).toBe(1)
    expect(
      directory.agents.find((row) => row.id === "sim-chat-agent")?.threadCount
    ).toBe(4)
    expect(directory.agents.find((row) => row.id === "main")?.kind).toBe("main")
    expect(
      directory.agents.find((row) => row.id === "external:inference-sim-ep")
        ?.connections[0]?.name
    ).toBe("Claude Code")
    expect(
      directory.agents.some((row) => row.id === "sim-space-research-agent")
    ).toBe(false)
    const scoped = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?kg=app_sim_research&view=agents`)?.body
    )
    expect(scoped.agents.map((row) => row.id)).toEqual([
      "sim-space-research-agent",
    ])
    const wrongAgent = ChatSidebarListSchema.parse(
      handleMockChatSidebar(
        `${base}?kg=app_sim_research&agentId=sim-chat-agent`
      )?.body
    )
    expect(wrongAgent.items).toEqual([])
    expect(wrongAgent.agents).toEqual([])
  })

  it("excludes messaging and empty-provider connector rows before LIMIT on excludeConnectors=1 while keeping inference_endpoint and firstPartyApps", () => {
    const now = Date.parse("2026-12-02T18:00:00Z")
    const connectorRows = Array.from({ length: 59 }, (_, index) => ({
      id: `external:discord-flood-${index}`,
      kind: "connector" as const,
      name: `Discord chat ${index}`,
      mainThreadId: `external:discord-flood-${index}`,
      pinned: false,
      kgId: "",
      metadata: { provider: "discord", source: "discord" },
      lastActivityAt: new Date(now + (60 - index) * 60_000),
    }))
    const emptyProviderConnector = {
      id: "external:connector-empty-provider",
      kind: "connector" as const,
      name: "Blank provider connector",
      mainThreadId: "external:connector-empty-provider",
      pinned: false,
      kgId: "",
      metadata: { provider: "   " },
      lastActivityAt: new Date(now + 61 * 60_000),
    }
    const personalAgent = {
      id: "sim-personal-buried-agent",
      kind: "chat" as const,
      name: "Buried Personal Agent",
      mainThreadId: "sim-personal-buried-agent-main",
      pinned: false,
      kgId: "",
      metadata: { description: "Should still appear on page 1" },
      lastActivityAt: new Date(now - 24 * 60 * 60 * 1000),
    }
    const routerAgent = {
      id: "sim-legacy-router-endpoint",
      kind: "inference_endpoint" as const,
      name: "inference:laptop",
      mainThreadId: "sim-legacy-router-endpoint",
      pinned: false,
      kgId: "",
      metadata: { inference: { endpointId: "ep-laptop", slug: "laptop" } },
      lastActivityAt: new Date(now - 25 * 60 * 60 * 1000),
    }
    const firstPartyApp = {
      id: "sim-first-party-claude",
      kind: "chat" as const,
      name: "Claude",
      mainThreadId: "sim-first-party-claude-main",
      pinned: false,
      kgId: "",
      metadata: {
        mcpAutoCreated: true,
        sidebarApp: {
          placement: "apps",
          category: "ai",
          slug: "claude",
          displayName: "Claude",
          logoKey: "claude",
        },
      },
      lastActivityAt: new Date(now - 26 * 60 * 60 * 1000),
    }
    const added = [
      ...connectorRows,
      emptyProviderConnector,
      personalAgent,
      routerAgent,
      firstPartyApp,
    ]
    simulatorChatAgentRows.push(...added)
    try {
      // Without excludeConnectors=1, the 60 newer connector rows fill page 1 (limit 50).
      const unscoped = ChatSidebarListSchema.parse(
        handleMockChatSidebar(`${base}?view=agents&agentLimit=50`)?.body
      )
      expect(unscoped.agents.some((row) => row.id === personalAgent.id)).toBe(
        false
      )

      // With excludeConnectors=1, connector rows (including blank-provider
      // connectors) are excluded before LIMIT, while Ditto agents,
      // inference_endpoint Router rows, and page-1 firstPartyApps survive.
      const filtered = ChatSidebarListSchema.parse(
        handleMockChatSidebar(
          `${base}?view=agents&excludeConnectors=1&agentLimit=50`
        )?.body
      )
      expect(filtered.agents.some((row) => row.id === personalAgent.id)).toBe(
        true
      )
      expect(filtered.agents.some((row) => row.id === routerAgent.id)).toBe(
        true
      )
      expect(
        filtered.firstPartyApps?.some((row) => row.id === firstPartyApp.id)
      ).toBe(true)
      expect(filtered.agents.some((row) => row.kind === "connector")).toBe(
        false
      )

      // An explicit provider=ditto request also excludes a connector whose
      // metadata overrides provider with whitespace.
      const dittoProvider = ChatSidebarListSchema.parse(
        handleMockChatSidebar(
          `${base}?view=agents&provider=ditto&agentLimit=100`
        )?.body
      )
      expect(
        dittoProvider.agents.some((row) => row.id === emptyProviderConnector.id)
      ).toBe(false)

      // Reusing an unscoped cursor with excludeConnectors=1 returns 400.
      expect(
        handleMockChatSidebar(
          `${base}?view=agents&excludeConnectors=1&agentCursor=${encodeURIComponent(unscoped.agentNextCursor)}`
        )?.status
      ).toBe(400)
    } finally {
      simulatorChatAgentRows.splice(
        simulatorChatAgentRows.length - added.length,
        added.length
      )
    }
  })

  it.each([
    "view=recent",
    "view=agents&cursor=bad",
    "view=agents&pinnedCursor=bad",
    "view=agents&router=true",
    "view=agents&agentLimit=0",
    "view=agents&agentLimit=1.5",
    "view=agents&agentLimit=NaN",
    `agentId=${"a".repeat(513)}`,
  ])("rejects invalid directory requests: %s", (query) => {
    expect(handleMockChatSidebar(`${base}?${query}`)?.status).toBe(400)
  })

  it("rejects directory cursors reused in a different view, search or graph", () => {
    const first = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?view=agents&agentLimit=2`)?.body
    )
    for (const query of [
      "q=research",
      "view=agents&q=research",
      "view=agents&kg=app_sim_research",
    ]) {
      expect(
        handleMockChatSidebar(
          `${base}?${query}&agentCursor=${encodeURIComponent(first.agentNextCursor)}`
        )?.status
      ).toBe(400)
    }
  })

  it("caps generic pages at 100 and pinned pages at 50", () => {
    const generic = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?limit=999`)?.body
    )
    expect(generic.items).toHaveLength(100)

    const changed = simulatorSessions
      .filter((session) => session.status === "active")
      .slice(0, 60)
    const previous = changed.map((session) => ({
      session,
      pinned: session.pinned,
    }))
    for (const session of changed) session.pinned = true
    try {
      const pinned = ChatSidebarListSchema.parse(
        handleMockChatSidebar(`${base}?limit=1&pinnedLimit=999`)?.body
      )
      expect(pinned.pinned.items).toHaveLength(50)
    } finally {
      for (const item of previous) item.session.pinned = item.pinned
    }
  })

  it("drops chat apps whose flags are off from the counts", () => {
    const providers = () =>
      (
        handleMockChatSidebar(`${base}/counts`)!.body as {
          providers: Array<{ provider: string }>
        }
      ).providers.map((row) => row.provider)
    expect(providers()).toContain("discord")
    try {
      setSimulatorFlags({ discord: false })
      expect(providers()).not.toContain("discord")
      expect(providers()).toContain("ditto")
      // telegram / whatsapp / slack / chat_connectors are retired flags
      // (always on): turning them off changes nothing.
      setSimulatorFlags({
        telegram: false,
        whatsapp: false,
        slack: false,
        chat_connectors: false,
      })
      expect(providers()).toContain("telegram")
    } finally {
      resetSimulatorFlags()
    }
  })

  it("hides a flagged-off chat app from list, unread, item and read too", () => {
    type Rows = { items: Array<{ id: string; provider: string }> }
    const providersIn = (path: string) =>
      (handleMockChatSidebar(path)!.body as Rows).items.map(
        (item) => item.provider
      )
    const discordId = (
      handleMockChatSidebar(`${base}?provider=discord&limit=1`)!.body as Rows
    ).items[0]?.id
    expect(discordId).toBeTruthy()
    const itemPath = `${base}/items/${encodeURIComponent(discordId!)}`
    try {
      setSimulatorFlags({ discord: false })
      expect(providersIn(`${base}?limit=100`)).not.toContain("discord")
      expect(providersIn(`${base}/unread?limit=100`)).not.toContain("discord")
      expect(handleMockChatSidebar(itemPath)?.status).toBe(404)
      expect(
        handleMockChatSidebar(`${itemPath}/read`, {
          method: "POST",
          body: JSON.stringify({ readToken: "x" }),
        })?.status
      ).toBe(404)
      // Other chat apps are unaffected by one app's flag.
      expect(providersIn(`${base}?limit=100`)).toContain("slack")
      expect(providersIn(`${base}?limit=100`)).toContain("telegram")
    } finally {
      resetSimulatorFlags()
    }
    expect(handleMockChatSidebar(itemPath)?.status).toBe(200)
  })

  it("normalizes providers to backend provider names", () => {
    const counts = handleMockChatSidebar(`${base}/counts`)?.body as {
      providers: Array<{ provider: string }>
    }
    expect(counts.providers.map((row) => row.provider).sort()).toEqual(
      expect.arrayContaining(["ditto", "inference", "telegram"])
    )
    expect(
      counts.providers.every((row) =>
        [
          "ditto",
          "inference",
          "googlemessages",
          "telegram",
          "whatsapp",
          "slack",
          "discord",
        ].includes(row.provider)
      )
    ).toBe(true)

    const inference = handleMockChatSidebar(`${base}?q=inference&limit=5`)
      ?.body as {
      items: Array<{ provider: string }>
    }
    expect(inference.items.some((item) => item.provider === "inference")).toBe(
      true
    )
  })

  it("orders agents by descending activity tuple including descending id ties", () => {
    // Connector rows: each is its own agent, so both rows carry one.
    const lower = simulatorSessions.find(
      (session) => session.id === "external:telegram-sim-8"
    )
    const higher = simulatorSessions.find(
      (session) => session.id === "external:telegram-sim-9"
    )
    if (!lower || !higher) throw new Error("missing tie sessions")
    const previous = [
      { session: lower, title: lower.title, updatedAt: lower.updatedAt },
      { session: higher, title: higher.title, updatedAt: higher.updatedAt },
    ]
    lower.title = "tie-order lower"
    higher.title = "tie-order higher"
    lower.updatedAt = "2026-09-13T00:00:00.000Z"
    higher.updatedAt = "2026-09-13T00:00:00.000Z"
    try {
      const body = ChatSidebarListSchema.parse(
        handleMockChatSidebar(`${base}?q=tie-order&limit=5`)?.body
      )
      expect(body.agents.map((agent) => agent.id).slice(0, 2)).toEqual([
        "external:telegram-sim-9",
        "external:telegram-sim-8",
      ])
    } finally {
      for (const item of previous) {
        item.session.title = item.title
        item.session.updatedAt = item.updatedAt
      }
    }
  })

  it("returns only the agents of returned rows when not searching", () => {
    const body = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?limit=2&pinnedLimit=1&agentLimit=50`)?.body
    )
    const rowAgentIds = new Set(
      [...body.items, ...body.pinned.items].map((item) => item.agentId)
    )

    expect(body.agentNextCursor).toBe("")
    expect(body.agents.length).toBeGreaterThan(0)
    expect(body.agents.every((agent) => rowAgentIds.has(agent.id))).toBe(true)
    // agentsTotal still counts the whole scope, like CountChatSidebarAgents.
    expect(body.agentsTotal).toBeGreaterThan(body.agents.length)
  })

  it("pages standalone agent search in fixed 100-agent pages ignoring agentLimit", () => {
    const added = Array.from({ length: 105 }, (_, index) => ({
      id: `sim-archive-specialist-${index}`,
      type: "chat" as const,
      title: `Archive specialist ${String(index).padStart(3, "0")}`,
      status: "active",
      pinned: false,
      metadata: null,
      // Each specialist is its own agent's main thread.
      agentId: `sim-archive-specialist-${index}`,
      threadKind: "main" as const,
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: new Date(Date.UTC(2020, 0, 1) + index * 60_000).toISOString(),
    }))
    simulatorSessions.push(...added)
    const archiveIds = (agents: Array<{ id: string }>) =>
      agents
        .map((agent) => agent.id)
        .filter((id) => id.startsWith("sim-archive-specialist-"))
    try {
      const q = encodeURIComponent("archive specialist")
      const first = ChatSidebarListSchema.parse(
        handleMockChatSidebar(
          `${base}?q=${q}&limit=1&pinnedLimit=1&agentLimit=5`
        )?.body
      )
      expect(archiveIds(first.agents)).toHaveLength(100)
      expect(first.agentNextCursor).not.toBe("")

      const second = ChatSidebarListSchema.parse(
        handleMockChatSidebar(
          `${base}?q=${q}&limit=1&pinnedLimit=1&agentCursor=${encodeURIComponent(
            first.agentNextCursor
          )}`
        )?.body
      )
      expect(second.agentNextCursor).toBe("")
      expect(
        new Set([...archiveIds(first.agents), ...archiveIds(second.agents)])
          .size
      ).toBe(105)
    } finally {
      simulatorSessions.splice(
        simulatorSessions.length - added.length,
        added.length
      )
    }
  })

  it("associates only the agents rows actually store, keeping connector agents", () => {
    const registered = new Set<string>()
    let cursor = ""
    for (let page = 0; page < 10; page += 1) {
      const body = ChatSidebarListSchema.parse(
        handleMockChatSidebar(
          `${base}?limit=100&pinnedLimit=50${
            cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""
          }`
        )?.body
      )
      const rows = [...body.items, ...body.pinned.items]
      const rowAgentIds = new Set(
        rows.map((item) => item.agentId).filter(Boolean)
      )
      expect(new Set(body.agents.map((agent) => agent.id))).toEqual(rowAgentIds)
      for (const agent of body.agents) registered.add(agent.id)
      cursor = body.nextCursor
      if (!cursor) break
    }
    expect(cursor).toBe("")

    // Plain chats that never had an agent stay agent-less.
    expect(registered.has("sim-sidebar-agent-1")).toBe(false)
    // No default lane: a standalone agent never rides along with rows.
    expect(registered.has("sim-chat-agent-empty")).toBe(false)
    // Connector and endpoint identities survive the normalization.
    expect(registered.has("external:telegram-sim-1")).toBe(true)
    expect(registered.has("external:inference-sim-ep")).toBe(true)
    expect(registered.has("sim-chat-agent-ops")).toBe(true)
  })

  it("finds a standalone agent with no session through server search", () => {
    const body = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?q=scratch`)?.body
    )
    expect(body.items).toEqual([])
    expect(body.pinned.items).toEqual([])
    expect(body.agents.map((agent) => agent.id)).toEqual([
      "sim-chat-agent-empty",
    ])
    expect(body.agents[0]).toMatchObject({
      name: "Scratch agent",
      mainThreadId: "sim-agent-empty-main",
      kind: "chat",
    })

    const model = buildAgentSidebarModel(body.items, body.agents)
    expect(model.chatFolders.map((folder) => folder.agentId)).toEqual([
      "sim-chat-agent-empty",
    ])
    expect(model.chatFolders[0]?.threads).toEqual([])

    const counts = handleMockChatSidebar(`${base}/counts`)?.body as {
      agentsTotal: number
    }
    const unscoped = ChatSidebarListSchema.parse(
      handleMockChatSidebar(`${base}?limit=1&pinnedLimit=1`)?.body
    )
    expect(unscoped.agentsTotal).toBe(counts.agentsTotal)
    expect(
      handleMockChatSidebar(`${base}?kg=app_omniaura_simulator&q=scratch`)?.body
    ).toMatchObject({ agents: [], agentsTotal: 0 })
  })

  it("reports counts and unread rows, then marks one selected item read", () => {
    const counts = handleMockChatSidebar(`${base}/counts`)
    expect(counts?.body).toMatchObject({
      unreadTotal: expect.any(Number),
      unreadMessages: expect.any(Number),
    })

    const unread = handleMockChatSidebar(`${base}/unread?limit=1`)
    expect(unread?.status).toBe(200)
    const unreadBody = unread?.body as {
      items: Array<{ id: string; readToken: string; unreadMessages: number }>
    }
    const item = unreadBody.items[0]
    expect(item?.readToken).toMatch(/^sim-read:/)
    expect(item?.unreadMessages).toBeGreaterThan(0)

    const selected = handleMockChatSidebar(`${base}/items/${item.id}`)
    expect(selected?.body).toMatchObject({
      item: { id: item.id, readToken: item.readToken },
    })

    const read = handleMockChatSidebar(`${base}/items/${item.id}/read`, {
      method: "POST",
      body: JSON.stringify({ readToken: item.readToken }),
    })
    expect(read?.status).toBe(200)
    expect(read?.body).toMatchObject({
      id: item.id,
      marked: true,
      item: { id: item.id, unread: false, unreadMessages: 0 },
    })
  })

  it("rejects a stale read token", () => {
    const unread = handleMockChatSidebar(`${base}/unread?limit=1`)
    expect(unread).not.toBeNull()
    const item = (
      unread!.body as {
        items: Array<{ id: string; readToken: string }>
      }
    ).items[0]

    const result = handleMockChatSidebar(`${base}/items/${item.id}/read`, {
      method: "POST",
      body: JSON.stringify({ readToken: `${item.readToken}:stale` }),
    })

    expect(result?.status).toBe(409)
    expect(result?.body).toMatchObject({
      id: item.id,
      marked: false,
    })
  })

  it("reflects pin state from existing simulator session mutation", () => {
    const target = simulatorSessions.find(
      (session) => session.status === "active" && !session.pinned
    )
    if (!target) throw new Error("missing active simulator session")
    const previous = target.pinned
    target.pinned = true
    try {
      const result = handleMockChatSidebar(`${base}?limit=1&pinnedLimit=5`)
      const body = ChatSidebarListSchema.parse(result?.body)

      expect(body.pinned.items.map((item) => item.id)).toContain(target.id)
    } finally {
      target.pinned = previous
    }
  })

  it("bulk marks provider and all unread chats read via POST /chat-sidebar/read-all", () => {
    const countsBefore = handleMockChatSidebar(`${base}/counts`)
    if (!countsBefore) throw new Error("Missing countsBefore response")
    const providersBefore = (
      countsBefore.body as {
        providers: Array<{ provider: string; unread?: number }>
      }
    ).providers
    const unreadConnector = providersBefore.find(
      (entry) => entry.provider !== "ditto" && (entry.unread ?? 0) > 0
    )
    expect(unreadConnector).toBeDefined()

    const markedProvider = handleMockChatSidebar(`${base}/read-all`, {
      method: "POST",
      body: JSON.stringify({
        scope: "provider",
        provider: unreadConnector!.provider,
      }),
    })
    expect(markedProvider?.status).toBe(200)
    if (!markedProvider) throw new Error("Missing markedProvider response")
    expect(
      (markedProvider.body as { markedChats: number }).markedChats
    ).toBeGreaterThan(0)

    const countsAfterProvider = handleMockChatSidebar(`${base}/counts`)
    if (!countsAfterProvider)
      throw new Error("Missing countsAfterProvider response")
    const updatedProvider = (
      countsAfterProvider.body as {
        providers: Array<{ provider: string; unread?: number }>
      }
    ).providers.find((entry) => entry.provider === unreadConnector!.provider)
    expect(updatedProvider?.unread ?? 0).toBe(0)

    const markedAll = handleMockChatSidebar(`${base}/read-all`, {
      method: "POST",
      body: JSON.stringify({ scope: "all" }),
    })
    expect(markedAll?.status).toBe(200)
    const countsAfterAll = handleMockChatSidebar(`${base}/counts`)
    if (!countsAfterAll) throw new Error("Missing countsAfterAll response")
    expect((countsAfterAll.body as { unreadTotal: number }).unreadTotal).toBe(0)
  })

  it("filters sidebar list by status=archived without leaking active chats", () => {
    const target = simulatorSessions.find(
      (session) => session.status === "active"
    )
    if (!target) throw new Error("missing active simulator session")
    const previousStatus = target.status
    target.status = "archived"
    try {
      const archivedResult = handleMockChatSidebar(
        `${base}?status=archived&limit=50`
      )
      expect(archivedResult?.status).toBe(200)
      const archivedBody = ChatSidebarListSchema.parse(archivedResult?.body)
      const archivedRows = [...archivedBody.pinned.items, ...archivedBody.items]
      expect(archivedRows.map((item) => item.id)).toContain(target.id)
      expect(archivedRows.every((item) => item.status === "archived")).toBe(
        true
      )

      const activeResult = handleMockChatSidebar(
        `${base}?status=active&limit=50`
      )
      expect(activeResult?.status).toBe(200)
      const activeBody = ChatSidebarListSchema.parse(activeResult?.body)
      const activeIds = [...activeBody.pinned.items, ...activeBody.items].map(
        (item) => item.id
      )
      expect(activeIds).not.toContain(target.id)
    } finally {
      target.status = previousStatus
    }
  })
})
