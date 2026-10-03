import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  AgentConnectionSchema,
  type ChatAgent,
  ChatAgentSchema,
} from "@/api/chatAgents"
import { ConnectionSchema } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import { buildV2SidebarHierarchy } from "./v2SidebarHierarchy"
import { compareV2Chats } from "./v2ChatsSidebarPrefs"

const at = "2026-09-15T00:00:00.000Z"
const session = (id: string, value: Partial<Session> = {}): Session => ({
  id,
  title: id,
  type: "chat",
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: at,
  updatedAt: at,
  ...value,
})
const agent = (id: string, value: Partial<ChatAgent> = {}): ChatAgent =>
  ChatAgentSchema.parse({
    id,
    name: id,
    mainThreadId: id,
    ...value,
  })
const link = (
  agentId: string,
  kind: string,
  refId: string,
  value: Record<string, unknown> = {}
) =>
  AgentConnectionSchema.parse({
    id: `${agentId}:${kind}:${refId}`,
    agentId,
    kind,
    refId,
    createdAt: at,
    ...value,
  })

beforeEach(() => vi.spyOn(Date, "now").mockReturnValue(Date.parse(at)))
afterEach(() => vi.restoreAllMocks())

describe("buildV2SidebarHierarchy", () => {
  it("leaves Ditto Code tasks and their endpoint out of Chats", () => {
    const codeAgent = "external:inference-c0dec0dec0de"
    const codeEndpoint = session(codeAgent, {
      type: "external",
      title: "inference:ditto-code",
      agentId: codeAgent,
      metadata: {
        kind: "inference_endpoint",
        inference: {
          endpointId: "ep-code",
          slug: "ditto-code",
          systemKind: "ditto-code",
        },
      },
    })
    const task = session("external:inference-c0de7a5k0001", {
      type: "external",
      title: "Add a smoke test",
      agentId: codeAgent,
      metadata: {
        kind: "inference_endpoint",
        inference: {
          endpointId: "ep-code",
          slug: "ditto-code",
          systemKind: "ditto-code",
          session: "code-1",
          harness: "pi",
        },
      },
    })
    const chat = session("chat-kept", { title: "Weekend plans" })
    const result = buildV2SidebarHierarchy(
      [codeEndpoint, task, chat],
      [],
      undefined,
      [
        agent(codeAgent, {
          kind: "inference_endpoint",
          name: "inference:ditto-code",
        }),
      ]
    )
    const rendered = JSON.stringify(result)
    expect(rendered).toContain("Weekend plans")
    expect(rendered).not.toContain("Add a smoke test")
    expect(rendered).not.toContain("ditto-code")
  })

  it("uses scoped provider totals to retain apps beyond the recent page", () => {
    const recent = session("telegram-recent", {
      type: "external",
      metadata: { provider: "telegram" },
    })
    const result = buildV2SidebarHierarchy(
      [recent],
      [],
      undefined,
      [],
      "app_design_owner",
      [
        { provider: "telegram", total: 25 },
        { provider: "slack", total: 18 },
        { provider: "discord", total: 2 },
        { provider: "ditto", total: 6 },
        { provider: "whatsapp", total: 0 },
      ]
    )
    expect(result.connectionGroups.map((group) => group.id).sort()).toEqual([
      "app:discord",
      "app:slack",
      "app:telegram",
    ])
  })
  it("keeps a Space main identity in Main rather than inventing a personal main", () => {
    const kgID = "app_design_owner"
    const id = `main:${kgID}`
    const main = agent(id, { name: "Design", mainThreadId: id, kgId: kgID })
    const child = session("design-child", { agentId: id, kgID })
    const result = buildV2SidebarHierarchy([child], [], undefined, [main], kgID)
    expect(result.main).toMatchObject({
      id: "ditto:main",
      agentId: id,
      mainThreadId: id,
      name: "Design",
    })
    expect(result.main.conversations.map((row) => row.id)).toEqual([
      id,
      "design-child",
    ])
    expect(result.agentGroups).toEqual([])
  })

  it.each([false, true])(
    "reconciles legacy Router history with its unique verified endpoint (canonical history loaded: %s)",
    (canonicalLoaded) => {
      const agentId = "external:inference-aaaaaaaaaaaa"
      const legacy = session(agentId, {
        type: "external",
        agentId,
        metadata: { inference: { slug: "work" } },
      })
      const current = session("current-run", {
        type: "external",
        agentId,
        metadata: { inference: { endpointId: "endpoint-one", slug: "work" } },
      })
      const result = buildV2SidebarHierarchy(
        canonicalLoaded ? [legacy, current] : [legacy],
        [],
        undefined,
        [
          agent(agentId, {
            connections: [link(agentId, "inference_endpoint", "endpoint-one")],
          }),
        ]
      )
      expect(result.connectionGroups).toHaveLength(1)
      expect(result.connectionGroups[0]).toMatchObject({
        id: "router:endpoint-one",
        routerId: "endpoint-one",
        connectionRefId: "endpoint-one",
      })
      expect(
        result.connectionGroups[0].conversations.map((row) => row.id).sort()
      ).toEqual((canonicalLoaded ? ["current-run", agentId] : [agentId]).sort())
      expect(result.connectionGroups[0].connections).toHaveLength(1)
    }
  )

  it.each([{ revokedAt: at }, { expiresAt: at }, { agentId: "another-agent" }])(
    "does not reconcile legacy Router history through an inactive or mismatched link (%j)",
    (value) => {
      const agentId = "external:inference-aaaaaaaaaaaa"
      const result = buildV2SidebarHierarchy(
        [
          session(agentId, {
            type: "external",
            agentId,
            metadata: { inference: { slug: "work" } },
          }),
        ],
        [],
        undefined,
        [
          agent(agentId, {
            connections: [
              link(agentId, "inference_endpoint", "endpoint-one", value),
            ],
          }),
        ]
      )
      expect(
        result.connectionGroups.find((row) => row.routerId === agentId)
          ?.conversations
      ).toHaveLength(1)
      expect(
        result.connectionGroups.find((row) => row.routerId === "endpoint-one")
          ?.conversations ?? []
      ).toHaveLength(0)
    }
  )

  it("keeps explicit Router metadata authoritative over a linked fallback", () => {
    const agentId = "external:inference-aaaaaaaaaaaa"
    const result = buildV2SidebarHierarchy(
      [
        session("explicit", {
          type: "external",
          agentId,
          metadata: { inference: { endpointId: agentId } },
        }),
      ],
      [],
      undefined,
      [
        agent(agentId, {
          connections: [link(agentId, "inference_endpoint", "endpoint-one")],
        }),
      ]
    )
    expect(
      result.connectionGroups
        .find((row) => row.routerId === agentId)
        ?.conversations.map((row) => row.id)
    ).toEqual(["explicit"])
  })

  it("does not guess a Router endpoint from ambiguous links or a matching slug", () => {
    const agentId = "external:inference-aaaaaaaaaaaa"
    const result = buildV2SidebarHierarchy(
      [
        session(agentId, {
          type: "external",
          agentId,
          metadata: { inference: { slug: "work" } },
        }),
      ],
      [],
      undefined,
      [
        agent(agentId, {
          connections: [
            link(agentId, "inference_endpoint", "endpoint-one", {
              name: "work",
            }),
            link(agentId, "inference_endpoint", "endpoint-two", {
              name: "work",
            }),
          ],
        }),
      ]
    )
    expect(result.connectionGroups).toHaveLength(3)
    expect(
      result.connectionGroups.find((row) => row.routerId === agentId)
        ?.conversations
    ).toHaveLength(1)
    expect(
      result.connectionGroups
        .filter((row) => row.connections?.length)
        .every((row) => row.conversations.length === 0)
    ).toBe(true)
  })

  it("pins the real Main thread first without a new-chat placeholder", () => {
    const result = buildV2SidebarHierarchy([
      session("main", { title: "My daily notes" }),
      session("later", { agentId: "main", updatedAt: "2026-09-16T00:00:00Z" }),
    ])
    expect(result.main.conversations.map((row) => row.id)).toEqual([
      "main",
      "later",
    ])
    expect(result.main.conversations[0].title).toBe("My daily notes")
    expect(result.main.threads?.map((row) => row.id)).toEqual(["later"])
    expect(result.flatThreads.some((row) => row.id === null)).toBe(false)
    expect(result.main.folderKey).toBe("agent:main")
  })

  it("uses every non-connector API agent and preserves authoritative activity", () => {
    const result = buildV2SidebarHierarchy(
      [
        session("gtm-main", { title: "Launch planning", agentId: "gtm" }),
        session("gtm-child", {
          agentId: "gtm",
          updatedAt: "2026-09-20T00:00:00Z",
        }),
      ],
      [],
      undefined,
      [
        agent("gtm", {
          mainThreadId: "gtm-main",
          name: "Ditto GTM",
          threadCount: 37,
          lastActivityAt: new Date("2026-09-14T00:00:00Z"),
        }),
        agent("mcp", { kind: "mcp" }),
        agent("cli", { kind: "agent_account" }),
        agent("router", { kind: "inference_endpoint" }),
        agent("empty"),
        agent("remote-dm", { kind: "connector" }),
        agent("archived", { status: "archived" }),
      ]
    )
    expect(result.agentGroups.map((row) => row.id).sort()).toEqual([
      "agent:cli",
      "agent:empty",
      "agent:gtm",
      "agent:mcp",
      "agent:router",
    ])
    const gtm = result.agentGroups.find((row) => row.agentId === "gtm")!
    expect(gtm).toMatchObject({
      kind: "agent",
      folderKey: "agent:gtm",
      threadCount: 37,
      updatedAt: "2026-09-14T00:00:00.000Z",
    })
    expect(gtm.conversations.map((row) => row.title)).toEqual([
      "Launch planning",
      "gtm-child",
    ])
    expect(
      result.agentGroups.find((row) => row.agentId === "empty")
        ?.conversations[0]
    ).toMatchObject({ id: "empty", title: "Main thread" })
    expect(result.agentGroups.every((row) => row.subtitle === "")).toBe(true)
  })

  it("retains old external threads without a consolidated external group", () => {
    const result = buildV2SidebarHierarchy([
      session("external:agent-one", {
        type: "external",
        agentId: "external:agent-one",
        metadata: { source: "My CLI" },
      }),
      session("unprojected", {
        type: "external",
        metadata: { source: "Older MCP client" },
      }),
      session("legacy-child", {
        type: "external",
        metadata: { agentId: "external:agent-one", source: "My CLI" },
      }),
      session("plain"),
    ])
    expect(result.agentGroups).toHaveLength(1)
    expect(result.agentGroups[0]).toMatchObject({
      kind: "agent",
      agentId: "external:agent-one",
      name: "My CLI",
    })
    expect(result.agentGroups[0].threads?.map((row) => row.id)).toEqual([
      "legacy-child",
    ])
    expect(result.main.conversations.map((row) => row.id)).toContain(
      "unprojected"
    )
    expect(
      result.flatThreads.find((row) => row.id === "unprojected")?.detail
    ).toBe("Older MCP client")
    expect(
      [...result.agentGroups, ...result.connectionGroups].some(
        (row) => row.kind === "agents"
      )
    ).toBe(false)
  })

  it("groups connector DMs by provider with stable preferences and real titles", () => {
    const result = buildV2SidebarHierarchy(
      [
        session("mom", {
          type: "external",
          agentId: "mom",
          title: "Mom",
          metadata: { provider: "telegram", connectionId: "telegram-1" },
        }),
        session("design", {
          type: "external",
          title: "Design group",
          metadata: { provider: "Telegram", connectionId: "telegram-1" },
        }),
      ],
      [
        ConnectionSchema.parse({
          id: "telegram-1",
          provider: "telegram",
          status: "active",
          agentId: "connector-account",
          logoKey: "telegram",
        }),
      ],
      undefined,
      [
        agent("mom", { kind: "connector" }),
        agent("main", {
          connections: [
            link("main", "connector", "telegram-1", {
              metadata: { provider: "telegram" },
            }),
          ],
        }),
      ]
    )
    expect(result.agentGroups).toHaveLength(0)
    expect(result.connectionGroups).toHaveLength(1)
    expect(result.connectionGroups[0]).toMatchObject({
      id: "app:telegram",
      name: "Telegram",
      folderKey: "telegram",
      resourceAgentId: "connector-account",
      linkedAgentIds: ["main"],
    })
    expect(
      result.connectionGroups[0].conversations.map((row) => row.title).sort()
    ).toEqual(["Design group", "Mom"])
    expect(result.flatThreads.find((row) => row.id === "mom")?.detail).toBe(
      "Telegram"
    )
  })

  it("omits unrelated account connections from a Space but preserves personal sources", () => {
    const connections = [
      ConnectionSchema.parse({
        id: "global-slack",
        provider: "slack",
        status: "active",
        agentId: "personal-bot",
      }),
    ]
    const writing = agent("main:writing", { kgId: "writing" })
    expect(
      buildV2SidebarHierarchy([], connections, undefined, [writing], "writing")
        .connectionGroups
    ).toEqual([])
    expect(
      buildV2SidebarHierarchy([], connections).connectionGroups.map(
        (row) => row.provider
      )
    ).toEqual(["slack"])
  })

  it("keeps live Space-linked account connections without unrelated same-provider owners", () => {
    const connections = [
      ConnectionSchema.parse({
        id: "shared-slack",
        provider: "slack",
        status: "active",
        agentId: "linked-bot",
      }),
      ConnectionSchema.parse({
        id: "other-slack",
        provider: "slack",
        status: "active",
        agentId: "personal-bot",
      }),
      ConnectionSchema.parse({
        id: "revoked-telegram",
        provider: "telegram",
        status: "active",
        agentId: "old-bot",
      }),
    ]
    const writing = agent("writer", {
      kgId: "writing",
      connections: [
        link("writer", "connector", "shared-slack"),
        link("writer", "connector", "revoked-telegram", { revokedAt: at }),
      ],
    })
    const result = buildV2SidebarHierarchy(
      [],
      connections,
      undefined,
      [writing],
      "writing"
    )
    expect(result.connectionGroups).toHaveLength(1)
    expect(result.connectionGroups[0]).toMatchObject({
      provider: "slack",
      resourceAgentId: "linked-bot",
      linkedAgentIds: ["writer"],
    })
  })

  it("retains a Space session's provider without borrowing an unverified account resource owner", () => {
    const result = buildV2SidebarHierarchy(
      [
        session("space-dm", {
          type: "external",
          kgID: "writing",
          metadata: { provider: "telegram" },
        }),
      ],
      [
        ConnectionSchema.parse({
          id: "personal-telegram",
          provider: "telegram",
          status: "active",
          agentId: "personal-bot",
        }),
      ],
      undefined,
      [],
      "writing"
    )
    expect(result.connectionGroups).toHaveLength(1)
    expect(result.connectionGroups[0].provider).toBe("telegram")
    expect(result.connectionGroups[0].resourceAgentId).not.toBe("personal-bot")
  })

  it("shows connected providers with no loaded DMs and avoids a false account scope", () => {
    const result = buildV2SidebarHierarchy(
      [],
      [
        ConnectionSchema.parse({
          id: "one",
          provider: "telegram",
          status: "active",
          agentId: "account-one",
        }),
        ConnectionSchema.parse({
          id: "two",
          provider: "telegram",
          status: "error",
          agentId: "account-two",
        }),
        ConnectionSchema.parse({
          id: "old",
          provider: "slack",
          status: "disconnected",
        }),
      ]
    )
    expect(result.connectionGroups).toHaveLength(1)
    expect(result.connectionGroups[0]).toMatchObject({
      name: "Telegram",
      status: "error",
      conversations: [],
    })
    expect(result.connectionGroups[0].resourceAgentId).toBeUndefined()
  })

  it("dedupes shared MCP links and multiple router profiles without losing badges", () => {
    const result = buildV2SidebarHierarchy([], [], undefined, [
      agent("a", {
        connections: [
          link("a", "mcp_oauth", "shared", {
            name: "Claude",
            isWriteOwner: true,
          }),
          link("a", "inference_endpoint", "work"),
          link("a", "inference_endpoint", "personal"),
        ],
      }),
      agent("b", {
        connections: [
          link("b", "mcp_oauth", "shared", { name: "Claude" }),
          link("b", "inference_endpoint", "work", { isWriteOwner: true }),
        ],
      }),
    ])
    expect(result.connectionGroups).toHaveLength(3)
    const shared = result.connectionGroups.find(
      (row) => row.connectionRefId === "shared"
    )!
    expect(shared).toMatchObject({
      kind: "connection",
      linkedAgentIds: ["a", "b"],
      agentId: "a",
      mainThreadId: "a",
    })
    expect(shared.conversations.map((row) => row.id)).toEqual(["a", "b"])
    expect(
      result.connectionGroups.find((row) => row.routerId === "work")?.agentId
    ).toBe("b")
    expect(
      result.agentGroups.find((row) => row.agentId === "a")?.connections
    ).toHaveLength(3)
    expect(result.flatThreads.map((row) => row.id).sort()).toEqual([
      "a",
      "b",
      "main",
    ])
    expect(result.flatThreads.find((row) => row.id === "a")).toMatchObject({
      detail: "a · Main thread",
      sourceContactId: "agent:a",
    })
  })

  it("does not invent a write destination for multiple reader-only links", () => {
    const result = buildV2SidebarHierarchy([], [], undefined, [
      agent("a", { connections: [link("a", "mcp", "shared")] }),
      agent("b", { connections: [link("b", "mcp", "shared")] }),
    ])
    expect(result.connectionGroups[0].agentId).toBeUndefined()
    expect(result.connectionGroups[0].mainThreadId).toBeUndefined()
    expect(result.connectionGroups[0].linkedAgentIds).toEqual(["a", "b"])
  })

  it("omits revoked and expired associations while retaining stored date strings", () => {
    const source = agent("a", {
      connections: [
        link("a", "cli", "live", {
          expiresAt: "2026-09-16",
          metadata: { logoKey: "terminal" },
        }),
        link("a", "mcp", "revoked", { revokedAt: at }),
        link("a", "mcp", "expired", { expiresAt: at }),
      ],
    })
    const cached = JSON.parse(JSON.stringify(source)) as ChatAgent
    const result = buildV2SidebarHierarchy([], [], undefined, [cached])
    expect(result.connectionGroups.map((row) => row.connectionRefId)).toEqual([
      "live",
    ])
    expect(result.agentGroups[0].connections).toHaveLength(1)
    expect(result.connectionGroups[0]).toMatchObject({
      name: "CLI",
      logoKey: "terminal",
      agentId: "a",
    })
  })

  it("dedupes overlapping lanes, excludes search cards, and leaves inputs unchanged", () => {
    const rows = [
      session("same", { title: "Older" }),
      session("same", { title: "Newer", updatedAt: "2026-09-16" }),
    ]
    const original = JSON.stringify(rows)
    const result = buildV2SidebarHierarchy(rows)
    expect(result.main.threads).toHaveLength(1)
    expect(result.main.threads?.[0].title).toBe("Newer")
    expect(JSON.stringify(rows)).toBe(original)
  })

  it("keeps manual order keyed by stable identities as activity changes", () => {
    const result = buildV2SidebarHierarchy([], [], undefined, [
      agent("a"),
      agent("b"),
    ])
    expect(
      [...result.agentGroups]
        .sort(
          compareV2Chats("manual", {
            isUnread: () => false,
            manualOrder: ["agent:b", "agent:a"],
          })
        )
        .map((row) => row.id)
    ).toEqual(["agent:b", "agent:a"])
  })
})
