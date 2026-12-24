import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { ChatSidebarCounts } from "@/api/chatSidebar"
import {
  agentsHomeAgentPatchEpoch,
  clearAgentsHomeSnapshot,
  clearAgentUnreadInHomeSnapshot,
  clearAllAgentsHomeSnapshots,
  patchAgentInHomeSnapshot,
  patchAgentReadInHomeSnapshot,
  readAgentsHomeSnapshot,
  snapshotToAgentDirectoryData,
  writeAgentsHomeCountsSnapshot,
  writeAgentsHomeDirectorySnapshot,
} from "./agentsHomeSnapshot"

const mocks = vi.hoisted(() => ({
  apiBaseURL: "https://api.heyditto.ai",
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => mocks.apiBaseURL,
}))

function makeAgent(overrides: Partial<ChatAgent> = {}): ChatAgent {
  return {
    id: "agent-1",
    kind: "chat",
    name: "Romanee",
    mainThreadId: "agent-1-main",
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 2,
    lastActivityAt: new Date("2026-11-28T10:00:00Z"),
    metadata: {
      avatar: { color: "amber", shape: "cat" },
      description: "Design partner",
    },
    connections: [],
    unreadChats: 1,
    unreadMessages: 3,
    pendingApprovals: 0,
    lastMessage: {
      at: new Date("2026-11-28T10:00:00Z"),
      threadId: "agent-1-main",
      text: "Here's an idea that's new and exciting",
      senderName: "Romanee",
      fromSelf: false,
    },
    ...overrides,
  }
}

function makeMainAgent(overrides: Partial<ChatAgent> = {}): ChatAgent {
  return makeAgent({
    id: "main",
    kind: "main",
    name: "Main Ditto",
    mainThreadId: "main",
    metadata: { avatar: { color: "tide", shape: "round" } },
    unreadChats: 0,
    unreadMessages: 0,
    lastMessage: {
      at: new Date("2026-11-28T10:30:00Z"),
      threadId: "main",
      text: "First one's in — the interrupt button feedback",
      senderName: "Ditto",
      fromSelf: false,
    },
    ...overrides,
  })
}

function makeCounts(
  overrides: Partial<ChatSidebarCounts> = {}
): ChatSidebarCounts {
  return {
    total: 42,
    pinnedTotal: 2,
    unreadTotal: 5,
    unreadMessages: 33,
    agentsTotal: 12,
    providers: [
      {
        provider: "discord",
        total: 4,
        pinned: 0,
        unread: 1,
        unreadMessages: 1,
      },
      {
        provider: "slack",
        total: 18,
        pinned: 1,
        unread: 11,
        unreadMessages: 11,
      },
      {
        provider: "telegram",
        total: 12,
        pinned: 0,
        unread: 15,
        unreadMessages: 15,
      },
      {
        provider: "whatsapp",
        total: 8,
        pinned: 0,
        unread: 6,
        unreadMessages: 6,
      },
    ],
    routers: [],
    ...overrides,
  }
}

describe("agentsHomeSnapshot", () => {
  const NOW = Date.parse("2026-11-28T11:00:00Z")

  beforeEach(() => {
    localStorage.clear()
    clearAllAgentsHomeSnapshots()
    mocks.apiBaseURL = "https://api.heyditto.ai"
  })

  it("round-trips agents, Main Ditto appearance, and chat app counts synchronously", () => {
    const main = makeMainAgent({ name: "Jarvis" })
    const romanee = makeAgent()
    const counts = makeCounts()

    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      { agents: [main, romanee], agentsTotal: 2, agentNextCursor: "" },
      NOW
    )
    writeAgentsHomeCountsSnapshot("alice", "", counts, NOW + 100)

    const loaded = readAgentsHomeSnapshot("alice", "", NOW + 200)
    expect(loaded).not.toBeNull()
    expect(loaded!.agents).toHaveLength(2)
    expect(loaded!.agents![0]!.name).toBe("Jarvis")
    expect(loaded!.agents![0]!.metadata.avatar).toEqual({
      color: "tide",
      shape: "round",
    })
    expect(loaded!.agents![0]!.lastMessage?.at).toBeInstanceOf(Date)
    expect(loaded!.agents![1]!.id).toBe("agent-1")
    expect(loaded!.agents![1]!.unreadMessages).toBe(3)
    expect(loaded!.counts?.providers.map((p) => p.provider)).toEqual([
      "discord",
      "slack",
      "telegram",
      "whatsapp",
    ])

    const seeded = snapshotToAgentDirectoryData(loaded!)
    expect(seeded?.pages[0].agents).toHaveLength(2)
    expect(seeded?.pageParams).toEqual([""])
  })

  it("persists Main Ditto renames and avatar updates immediately, even before a directory fetch", () => {
    const renamedMain = makeMainAgent({
      name: "Friday",
      metadata: { avatar: { color: "rose", shape: "star" } },
    })

    patchAgentInHomeSnapshot("alice", renamedMain, NOW)

    const loaded = readAgentsHomeSnapshot("alice", "", NOW + 50)
    expect(loaded?.agents).toHaveLength(1)
    expect(loaded?.agents?.[0]?.kind).toBe("main")
    expect(loaded?.agents?.[0]?.name).toBe("Friday")
    expect(loaded?.agents?.[0]?.metadata.avatar).toEqual({
      color: "rose",
      shape: "star",
    })
  })

  it("patches an existing agent rename and archive in place while keeping counts intact", () => {
    const main = makeMainAgent()
    const romanee = makeAgent()
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      { agents: [main, romanee], agentsTotal: 2, agentNextCursor: "" },
      NOW
    )
    writeAgentsHomeCountsSnapshot("alice", "", makeCounts(), NOW)

    patchAgentInHomeSnapshot(
      "alice",
      makeAgent({
        name: "Romanee V2",
        status: "archived",
      }),
      NOW + 100
    )

    const loaded = readAgentsHomeSnapshot("alice", "", NOW + 200)
    expect(loaded?.agents?.find((a) => a.id === "agent-1")?.name).toBe(
      "Romanee V2"
    )
    expect(loaded?.agents?.find((a) => a.id === "agent-1")?.status).toBe(
      "archived"
    )
    expect(loaded?.counts?.providers).toHaveLength(4)
  })

  it("mirrors per-agent and bulk mark-read updates into the snapshot", () => {
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      {
        agents: [
          makeMainAgent({ unreadMessages: 2, unreadChats: 1 }),
          makeAgent(),
        ],
        agentsTotal: 2,
        agentNextCursor: "",
      },
      NOW
    )

    patchAgentReadInHomeSnapshot("alice", "", "agent-1", 3, NOW + 10)
    let loaded = readAgentsHomeSnapshot("alice", "", NOW + 20)
    expect(
      loaded?.agents?.find((a) => a.id === "agent-1")?.unreadMessages
    ).toBe(0)
    expect(loaded?.agents?.find((a) => a.id === "main")?.unreadMessages).toBe(2)

    clearAgentUnreadInHomeSnapshot("alice", "", undefined, NOW + 30)
    loaded = readAgentsHomeSnapshot("alice", "", NOW + 40)
    expect(loaded?.agents?.find((a) => a.id === "main")?.unreadMessages).toBe(0)
  })

  // Mark all read on Main also acknowledges its waiting approval cards, so a
  // cold launch from the snapshot must not bring the approvals badge back.
  // A Space's Main row carries the id `main:<kgID>` while the menu asks for
  // "main".
  it("clears approval counts for an approvals-only Space Main row", () => {
    const kg = "app_1_alice"
    writeAgentsHomeDirectorySnapshot(
      "alice",
      kg,
      {
        agents: [
          makeMainAgent({
            id: `main:${kg}`,
            kgId: kg,
            unreadMessages: 0,
            unreadChats: 0,
            pendingApprovals: 8,
          }),
          makeAgent({
            kgId: kg,
            unreadMessages: 0,
            unreadChats: 0,
            pendingApprovals: 2,
          }),
        ],
        agentsTotal: 2,
        agentNextCursor: "",
      },
      NOW
    )

    clearAgentUnreadInHomeSnapshot("alice", kg, { agentId: "main" }, NOW + 10)

    const loaded = readAgentsHomeSnapshot("alice", kg, NOW + 20)
    expect(
      loaded?.agents?.find((a) => a.id === `main:${kg}`)?.pendingApprovals
    ).toBe(0)
    expect(
      loaded?.agents?.find((a) => a.id === "agent-1")?.pendingApprovals
    ).toBe(2)
  })

  it("adopts authoritative empty directories instead of resurrecting deleted agents", () => {
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      { agents: [makeAgent()], agentsTotal: 1, agentNextCursor: "" },
      NOW
    )
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      { agents: [], agentsTotal: 0, agentNextCursor: "" },
      NOW + 100
    )

    const loaded = readAgentsHomeSnapshot("alice", "", NOW + 200)
    expect(loaded?.agents).toEqual([])
  })

  it("strips plaintext connection keys and truncates oversized preview snippets", () => {
    const agent = makeAgent({
      connections: [
        {
          id: "conn-1",
          agentId: "agent-1",
          kind: "mcp_api_key",
          refId: "ref-1",
          name: "CLI",
          sessionCooldownSeconds: 600,
          createdAt: new Date("2026-11-28T09:00:00Z"),
          lastUsedAt: null,
          expiresAt: null,
          revokedAt: null,
          key: "secret-mcp-key-should-not-persist",
        },
      ],
      lastMessage: {
        at: new Date("2026-11-28T10:00:00Z"),
        threadId: "agent-1-main",
        text: "x".repeat(500),
        senderName: "Romanee",
        fromSelf: false,
      },
    })

    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      { agents: [agent], agentsTotal: 1, agentNextCursor: "" },
      NOW
    )

    const loaded = readAgentsHomeSnapshot("alice", "", NOW + 100)
    expect(loaded?.agents?.[0]?.connections?.[0]?.key).toBeUndefined()
    expect(loaded?.agents?.[0]?.lastMessage?.text.length).toBe(240)
    expect(JSON.stringify(loaded)).not.toContain("secret-mcp-key")
  })

  it("isolates snapshots by account, Space, and API host, and clears one account cleanly", () => {
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      {
        agents: [makeMainAgent({ name: "Alice Ditto" })],
        agentsTotal: 1,
        agentNextCursor: "",
      },
      NOW
    )
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "space-1",
      {
        agents: [
          makeMainAgent({
            id: "main:space-1",
            kgId: "space-1",
            name: "Space Ditto",
          }),
        ],
        agentsTotal: 1,
        agentNextCursor: "",
      },
      NOW
    )
    writeAgentsHomeDirectorySnapshot(
      "bob",
      "",
      {
        agents: [makeMainAgent({ name: "Bob Ditto" })],
        agentsTotal: 1,
        agentNextCursor: "",
      },
      NOW
    )

    expect(readAgentsHomeSnapshot("alice", "", NOW)?.agents?.[0]?.name).toBe(
      "Alice Ditto"
    )
    expect(
      readAgentsHomeSnapshot("alice", "space-1", NOW)?.agents?.[0]?.name
    ).toBe("Space Ditto")
    expect(readAgentsHomeSnapshot("bob", "", NOW)?.agents?.[0]?.name).toBe(
      "Bob Ditto"
    )

    clearAgentsHomeSnapshot("alice")
    expect(readAgentsHomeSnapshot("alice", "", NOW)).toBeNull()
    expect(readAgentsHomeSnapshot("alice", "space-1", NOW)).toBeNull()
    expect(readAgentsHomeSnapshot("bob", "", NOW)?.agents?.[0]?.name).toBe(
      "Bob Ditto"
    )

    // Punctuation-distinct API hosts must never collide on storage key.
    mocks.apiBaseURL = "https://api-a.example.com"
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      {
        agents: [makeMainAgent({ name: "Hyphen Host" })],
        agentsTotal: 1,
        agentNextCursor: "",
      },
      NOW
    )
    mocks.apiBaseURL = "https://api.a.example.com"
    expect(readAgentsHomeSnapshot("alice", "", NOW)).toBeNull()
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      {
        agents: [makeMainAgent({ name: "Dot Host" })],
        agentsTotal: 1,
        agentNextCursor: "",
      },
      NOW
    )
    mocks.apiBaseURL = "https://api-a.example.com"
    expect(readAgentsHomeSnapshot("alice", "", NOW)?.agents?.[0]?.name).toBe(
      "Hyphen Host"
    )
    mocks.apiBaseURL = "https://api.a.example.com"
    expect(readAgentsHomeSnapshot("alice", "", NOW)?.agents?.[0]?.name).toBe(
      "Dot Host"
    )
  })

  it("drops expired, oversized, or corrupted snapshots", () => {
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      { agents: [makeMainAgent()], agentsTotal: 1, agentNextCursor: "" },
      NOW
    )
    const eightDaysLater = NOW + 8 * 24 * 60 * 60 * 1000
    expect(readAgentsHomeSnapshot("alice", "", eightDaysLater)).toBeNull()

    const aliceKey = `ditto:agents-home:v1:${encodeURIComponent("https://api.heyditto.ai")}:alice:`
    localStorage.setItem(aliceKey, "{corrupted")
    expect(readAgentsHomeSnapshot("alice", "", NOW)).toBeNull()
    expect(localStorage.getItem(aliceKey)).toBeNull()

    localStorage.setItem(aliceKey, "x".repeat(200 * 1024))
    expect(readAgentsHomeSnapshot("alice", "", NOW)).toBeNull()
    expect(localStorage.getItem(aliceKey)).toBeNull()
  })

  it("rewrites an identical snapshot if the stored entry was removed or expired", () => {
    const page = {
      agents: [makeMainAgent({ name: "Jarvis" })],
      agentsTotal: 1,
      agentNextCursor: "",
    }
    writeAgentsHomeDirectorySnapshot("alice", "", page, NOW)
    expect(readAgentsHomeSnapshot("alice", "", NOW)?.agents?.[0]?.name).toBe(
      "Jarvis"
    )

    // External storage removal (or eviction) leaves in-memory dedupe stale
    // unless writeSnapshotRecord checks storage before skipping.
    localStorage.removeItem(
      `ditto:agents-home:v1:${encodeURIComponent("https://api.heyditto.ai")}:alice:`
    )
    writeAgentsHomeDirectorySnapshot("alice", "", page, NOW + 1000)
    expect(
      readAgentsHomeSnapshot("alice", "", NOW + 1000)?.agents?.[0]?.name
    ).toBe("Jarvis")

    // Expiry also clears the stored entry and allows the same payload to be rewritten.
    const eightDaysLater = NOW + 8 * 24 * 60 * 60 * 1000
    expect(readAgentsHomeSnapshot("alice", "", eightDaysLater)).toBeNull()
    writeAgentsHomeDirectorySnapshot("alice", "", page, eightDaysLater + 1000)
    expect(
      readAgentsHomeSnapshot("alice", "", eightDaysLater + 1000)?.agents?.[0]
        ?.name
    ).toBe("Jarvis")
  })

  it("preserves agentNextCursor when duplicate agent IDs are deduped below the 50-agent cap", () => {
    const main = makeMainAgent()
    const agent = makeAgent({ id: "agent-dup", name: "Dup Agent" })
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      {
        agents: [main, agent, { ...agent }],
        agentsTotal: 25,
        agentNextCursor: "cursor-page-2",
      },
      NOW
    )
    const loaded = readAgentsHomeSnapshot("alice", "", NOW)
    expect(loaded?.agents?.map((item) => item.id)).toEqual([
      "main",
      "agent-dup",
    ])
    expect(loaded?.agentNextCursor).toBe("cursor-page-2")
  })

  it("refreshes savedAt on identical refreshes so the 7-day TTL does not expire while active", () => {
    const page = {
      agents: [makeMainAgent({ name: "Jarvis" })],
      agentsTotal: 1,
      agentNextCursor: "",
    }
    writeAgentsHomeDirectorySnapshot("alice", "", page, NOW)
    const sixDaysLater = NOW + 6 * 24 * 60 * 60 * 1000
    writeAgentsHomeDirectorySnapshot("alice", "", page, sixDaysLater)
    const eightDaysAfterOriginal = NOW + 8 * 24 * 60 * 60 * 1000
    const loaded = readAgentsHomeSnapshot("alice", "", eightDaysAfterOriginal)
    expect(loaded?.savedAt).toBe(sixDaysLater)
    expect(loaded?.agents?.[0]?.name).toBe("Jarvis")
  })

  it("bumps the agent patch epoch even when a renamed non-Main agent is absent from the snapshot", () => {
    const before = agentsHomeAgentPatchEpoch("alice", "")
    patchAgentInHomeSnapshot(
      "alice",
      makeAgent({ id: "agent-new", name: "Renamed New" }),
      NOW
    )
    expect(agentsHomeAgentPatchEpoch("alice", "")).toBe(before + 1)
    expect(readAgentsHomeSnapshot("alice", "", NOW)).toBeNull()
  })

  it("preserves cached firstPartyApps when omitted and clears them on an authoritative empty array", () => {
    const claude = makeAgent({
      id: "ai-claude",
      name: "Claude",
      metadata: {
        sidebarApp: {
          placement: "apps",
          category: "ai",
          slug: "claude",
          logoKey: "claude",
        },
        logoKey: "claude",
      },
    })
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      {
        agents: [makeMainAgent()],
        firstPartyApps: [claude],
        agentsTotal: 1,
        agentNextCursor: "",
      },
      NOW
    )
    expect(
      readAgentsHomeSnapshot("alice", "", NOW)?.firstPartyApps?.map((a) => a.id)
    ).toEqual(["ai-claude"])

    // Omitting firstPartyApps keeps previously cached apps intact.
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      {
        agents: [makeMainAgent({ name: "Jarvis" })],
        agentsTotal: 1,
        agentNextCursor: "",
      },
      NOW + 1000
    )
    expect(
      readAgentsHomeSnapshot("alice", "", NOW + 1000)?.firstPartyApps?.map(
        (a) => a.id
      )
    ).toEqual(["ai-claude"])

    // An authoritative empty array clears cached firstPartyApps.
    writeAgentsHomeDirectorySnapshot(
      "alice",
      "",
      {
        agents: [makeMainAgent({ name: "Jarvis" })],
        firstPartyApps: [],
        agentsTotal: 1,
        agentNextCursor: "",
      },
      NOW + 2000
    )
    expect(
      readAgentsHomeSnapshot("alice", "", NOW + 2000)?.firstPartyApps
    ).toEqual([])
  })

  it("drops legacy unscoped directory entries, firstPartyApps, and cursors while preserving counts", () => {
    const aliceKey = `ditto:agents-home:v1:${encodeURIComponent("https://api.heyditto.ai")}:alice:`
    localStorage.setItem(
      aliceKey,
      JSON.stringify({
        version: 1,
        savedAt: NOW,
        agentsSavedAt: NOW,
        countsSavedAt: NOW,
        agents: [makeAgent({ id: "connector-1", kind: "connector" })],
        firstPartyApps: [makeAgent({ id: "ai-claude", name: "Claude" })],
        agentsTotal: 600,
        agentNextCursor: "unscoped-cursor",
        counts: makeCounts(),
      })
    )

    const loaded = readAgentsHomeSnapshot("alice", "", NOW)
    expect(loaded).not.toBeNull()
    expect(loaded?.agents).toBeUndefined()
    expect(loaded?.firstPartyApps).toBeUndefined()
    expect(loaded?.agentsTotal).toBeUndefined()
    expect(loaded?.agentNextCursor).toBeUndefined()
    expect(loaded?.counts?.providers).toHaveLength(4)

    // Without counts, a legacy directory-only snapshot is discarded completely.
    localStorage.setItem(
      aliceKey,
      JSON.stringify({
        version: 1,
        savedAt: NOW,
        agents: [makeAgent({ id: "connector-1", kind: "connector" })],
        firstPartyApps: [makeAgent({ id: "ai-claude", name: "Claude" })],
        agentNextCursor: "unscoped-cursor",
      })
    )
    expect(readAgentsHomeSnapshot("alice", "", NOW)).toBeNull()
    expect(localStorage.getItem(aliceKey)).toBeNull()
  })
})
