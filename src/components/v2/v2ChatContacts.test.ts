import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Connection } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import { buildV2ChatContacts } from "./v2ChatContacts"

const session = (id: string, options: Partial<Session> = {}): Session => ({
  id,
  type: "chat",
  title: id,
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-08-28T12:00:00.000Z",
  updatedAt: "2026-08-28T12:00:00.000Z",
  ...options,
})

const telegramConnection: Connection = {
  id: "connection-telegram",
  provider: "Telegram",
  name: "",
  displayName: "Telegram",
  status: "active",
  graphId: "graph-telegram",
  agentId: "agent-telegram",
  messageCount: 20,
  isCatchingUp: false,
  lastSyncedAt: null,
  lastError: "",
  logoKey: "telegram",
}

describe("buildV2ChatContacts", () => {
  it("shows identities at the root and keeps their conversations one level down", () => {
    const contacts = buildV2ChatContacts(
      [
        session("roadmap", { title: "Roadmap" }),
        session("telegram-mom", {
          type: "external",
          title: "Mom",
          metadata: { provider: "telegram", connector: "Telegram" },
        }),
        session("telegram-design", {
          type: "external",
          title: "Design group",
          metadata: { provider: "TELEGRAM", connector: "Telegram" },
          updatedAt: "2026-08-28T13:00:00.000Z",
        }),
      ],
      [telegramConnection]
    )

    expect(contacts.map((contact) => contact.id)).toEqual([
      "ditto:main",
      "app:telegram",
    ])
    expect(contacts[0]).toMatchObject({
      name: "Main Ditto",
      subtitle: "Ditto",
    })
    expect(contacts[0].conversations.map((chat) => chat.title)).toEqual([
      "Main chat",
      "Roadmap",
    ])
    expect(contacts[1]).toMatchObject({
      kind: "app",
      name: "Telegram",
      resourceAgentId: "agent-telegram",
      subtitle: "2 chats",
    })
    expect(contacts[1].conversations.map((chat) => chat.title)).toEqual([
      "Design group",
      "Mom",
    ])
  })

  it("labels an RCS connection as Google Messages instead of its device identifier", () => {
    const contacts = buildV2ChatContacts(
      [
        session("google-messages-family", {
          type: "external",
          title: "Family",
          metadata: {
            provider: "googlemessages",
            connector: "Google Messages",
            connectionId: "connection-google-messages",
          },
        }),
      ],
      [
        {
          ...telegramConnection,
          id: "connection-google-messages",
          provider: "googlemessages",
          name: "+1-FNSgQWs",
          displayName: "+1-FNSgQWs",
          graphId: "graph-google-messages",
          agentId: "agent-google-messages",
          logoKey: "googlemessages",
        },
      ]
    )

    expect(contacts[1]).toMatchObject({
      kind: "app",
      name: "Google Messages",
      provider: "googlemessages",
      logoKey: "googlemessages",
    })
  })

  it("names chat app contacts after their providers instead of account identities", () => {
    const providerCases = [
      ["slack", "Ditto", "Slack"],
      ["discord", "omarzanji", "Discord"],
      ["telegram", "Omar Barazanji", "Telegram"],
      ["whatsapp", "13348037574", "WhatsApp"],
    ] as const
    const contacts = buildV2ChatContacts(
      providerCases.map(([provider], index) =>
        session(`${provider}-chat`, {
          type: "external",
          title: `${provider} thread`,
          metadata: {
            provider,
            connectionId: `${provider}-connection`,
          },
          updatedAt: `2026-08-28T${13 + index}:00:00.000Z`,
        })
      ),
      providerCases.map(([provider, displayName]) => ({
        ...telegramConnection,
        id: `${provider}-connection`,
        provider,
        displayName,
        graphId: `${provider}-graph`,
        agentId: `${provider}-agent`,
        logoKey: provider,
      }))
    )

    expect(
      new Map(
        contacts.slice(1).map((contact) => [contact.provider, contact.name])
      )
    ).toEqual(
      new Map(providerCases.map(([provider, , name]) => [provider, name]))
    )
  })

  it("shows each connected agent with its own chats and connector name", () => {
    const contacts = buildV2ChatContacts([
      session("agent-chat-one", {
        type: "external",
        title: "First run",
        metadata: { source: "Claude Code", agentId: "claimed-agent" },
      }),
      session("agent-chat-two", {
        type: "external",
        title: "Second run",
        metadata: { source: "Claude Code", agentId: "claimed-agent" },
        updatedAt: "2026-08-28T13:00:00.000Z",
      }),
      session("unlinked-agent", {
        type: "external",
        title: "cursor",
        metadata: { source: "Cursor" },
      }),
      session("grok-agent", {
        type: "external",
        title: "grok",
        metadata: { source: "grok" },
        updatedAt: "2026-08-28T14:00:00.000Z",
      }),
    ])

    expect(contacts.slice(1).map((contact) => contact.id)).toEqual([
      "agent:grok",
      "agent:claimed-agent",
      "agent:Cursor",
    ])
    expect(contacts[1]).toMatchObject({
      kind: "agent",
      name: "grok",
      connectorLabel: "grok",
      subtitle: "1 chat",
    })
    expect(contacts[2]).toMatchObject({
      kind: "agent",
      name: "Claude Code",
      connectorLabel: "Claude Code",
      agentId: "claimed-agent",
      threadCount: 2,
    })
    expect(contacts[2].conversations.map((chat) => chat.title)).toEqual([
      "Second run",
      "First run",
    ])
    expect(contacts.some((contact) => contact.name.includes("External"))).toBe(
      false
    )
  })

  it("keeps a lone external agent's resource scope", () => {
    const contacts = buildV2ChatContacts([
      session("only", {
        type: "external",
        title: "claude.ai",
        metadata: { source: "claude.ai", agentId: "claude-agent" },
      }),
    ])
    expect(contacts[1]).toMatchObject({
      id: "agent:claude-agent",
      subtitle: "1 chat",
      resourceAgentId: "claude-agent",
    })
  })

  it("gives every Router its own contact, never one folded row", () => {
    const inference = (slug: string, session_?: string, harness?: string) => ({
      kind: "inference_endpoint",
      source: `inference:${slug}`,
      inference: {
        endpointId: `ep-${slug}`,
        slug,
        session: session_ ?? "",
        harness,
      },
    })
    const contacts = buildV2ChatContacts([
      session("external:inference-work", {
        type: "external",
        title: "inference:work",
        metadata: inference("work"),
      }),
      session("external:inference-work-s1", {
        type: "external",
        title: "Fix the login redirect",
        metadata: inference("work", "9e9a93c3-1", "claude-code"),
        updatedAt: "2026-08-28T15:00:00.000Z",
      }),
      session("external:inference-work-s2", {
        type: "external",
        title: "codex 5282a1f0",
        metadata: inference("work", "5282a1f0-1", "codex"),
        updatedAt: "2026-08-28T14:00:00.000Z",
      }),
      session("external:inference-lab", {
        type: "external",
        title: "inference:lab",
        metadata: inference("lab"),
        updatedAt: "2026-08-28T13:00:00.000Z",
      }),
    ])

    // One row per Router, newest first — not a single "Inference endpoints".
    expect(contacts.slice(1).map((contact) => contact.id)).toEqual([
      "router:ep-work",
      "router:ep-lab",
    ])
    expect(contacts[1]).toMatchObject({
      kind: "router",
      name: "work",
      subtitle: "2 sessions",
      routerId: "ep-work",
      resourceAgentId: "external:inference-work",
    })
    expect(contacts[2]).toMatchObject({
      kind: "router",
      name: "lab",
      subtitle: "0 sessions",
      routerId: "ep-lab",
    })
    // A Router holds only its own threads: the endpoint's own conversation
    // first, then its harness sessions, newest first.
    expect(
      contacts[1].conversations.map((chat) => [chat.title, chat.detail])
    ).toEqual([
      ["work", "Endpoint"],
      ["Fix the login redirect", "Claude Code"],
      ["codex 5282a1f0", "Codex"],
    ])
    expect(
      contacts[2].conversations.map((chat) => [chat.title, chat.detail])
    ).toEqual([["lab", "Endpoint"]])
  })

  it("keeps Ditto Code threads out of Chats — they live in Code", () => {
    const inference = (
      slug: string,
      extra: Record<string, unknown> = {},
      session_ = ""
    ) => ({
      kind: "inference_endpoint",
      source: `inference:${slug}`,
      inference: {
        endpointId: `ep-${slug}`,
        slug,
        session: session_,
        ...extra,
      },
    })
    const contacts = buildV2ChatContacts([
      session("external:inference-work", {
        type: "external",
        title: "inference:work",
        metadata: inference("work"),
      }),
      // The space's Ditto Code endpoint and a task thread, marked by the
      // backend (systemKind / codeTask) ...
      session("external:inference-code", {
        type: "external",
        title: "inference:ditto-code",
        metadata: inference("ditto-code", { systemKind: "ditto-code" }),
      }),
      session("external:inference-code-s1", {
        type: "external",
        title: "Add a smoke test",
        metadata: {
          ...inference("ditto-code-1a2b3c4d", {}, "code-1"),
          codeTask: { jobId: "job-1" },
        },
      }),
      // ... and a legacy child of that exact positively identified endpoint.
      session("external:inference-code-s2", {
        type: "external",
        title: "Rotate the certs",
        metadata: inference("ditto-code", {}, "code-2"),
      }),
    ])
    const titles = contacts.flatMap((contact) => [
      contact.name,
      ...contact.conversations.map((chat) => chat.title),
    ])
    expect(titles).not.toContain("Add a smoke test")
    expect(titles).not.toContain("Rotate the certs")
    expect(titles).not.toContain("ditto-code")
    // The user's own Routers are untouched.
    expect(contacts.map((contact) => contact.id)).toContain("router:ep-work")
  })

  it("scopes a lone endpoint's resources to its main thread", () => {
    // The agent id is what identifies this endpoint, and it has to look like
    // one: the backend mints `external:inference-<12 hex>` and the client
    // accepts nothing else. The earlier fixture set no agentId at all and a
    // non-hex id, so it only ever resolved through the slug — which was never
    // how real data looks, and is no longer an identity on either side.
    const contacts = buildV2ChatContacts([
      session("external:inference-aabbccddeeff", {
        type: "external",
        title: "inference:work",
        agentId: "external:inference-aabbccddeeff",
        metadata: { inference: { slug: "work", session: "" } },
      }),
    ])
    expect(contacts[1]).toMatchObject({
      kind: "router",
      name: "work",
      subtitle: "0 sessions",
      resourceAgentId: "external:inference-aabbccddeeff",
    })
  })

  it("does not invent a Router for a thread that resolves to no endpoint", () => {
    // An inference block alone does not make a Router. Without an endpointId
    // and without an endpoint-shaped agent id there is nothing to identify,
    // and the server agrees: it classifies such a thread as an ordinary chat.
    // Falling back to the slug here would advertise a Router that
    // `counts.routers[]` has no row for and that a scoped request answers
    // empty — and a whitespace slug would key a contact whose id is blank.
    const contacts = buildV2ChatContacts([
      session("slug-only", {
        type: "external",
        title: "inference:orphan",
        metadata: { inference: { slug: "Orphan", session: "" } },
      }),
      session("blank-slug", {
        type: "external",
        title: "inference:blank",
        metadata: { inference: { slug: "   ", session: "" } },
      }),
    ])
    expect(contacts.filter((contact) => contact.kind === "router")).toEqual([])
    expect(contacts.some((contact) => contact.id.startsWith("router:"))).toBe(
      false
    )
  })

  it("folds same-provider accounts into one contact with every chat", () => {
    const second = {
      ...telegramConnection,
      id: "work",
      agentId: "work-agent",
      displayName: "Work",
    }
    const contacts = buildV2ChatContacts(
      [
        session("personal-chat", {
          type: "external",
          metadata: {
            provider: "telegram",
            connectionId: telegramConnection.id,
          },
        }),
        session("work-chat", {
          type: "external",
          metadata: { provider: "telegram", agentId: "work-agent" },
        }),
        session("unknown-chat", {
          type: "external",
          metadata: { provider: "telegram" },
        }),
      ],
      [telegramConnection, second]
    )
    expect(contacts.slice(1)).toHaveLength(1)
    expect(contacts[1]).toMatchObject({
      id: "app:telegram",
      name: "Telegram",
      subtitle: "3 chats",
      resourceAgentId: undefined,
    })
    expect(contacts[1].conversations.map((chat) => chat.id)).toEqual([
      "personal-chat",
      "work-chat",
      "unknown-chat",
    ])
  })

  it("excludes search-card sessions", () => {
    const contacts = buildV2ChatContacts([
      session("search-card", {
        metadata: { searchCard: { version: 1, state: "active" } },
      }),
    ])

    expect(contacts).toHaveLength(1)
    expect(contacts[0].conversations).toHaveLength(1)
  })
})

const agent = (id: string, options: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: `${id}-main`,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...options,
})

describe("buildV2ChatContacts agent grouping", () => {
  it("retains an agent's server thread total before any child reaches the recent page", () => {
    const contacts = buildV2ChatContacts([], [], undefined, [
      agent("ops", { name: "Ops", threadCount: 37 }),
    ])
    const ops = contacts.find((contact) => contact.agentId === "ops")
    expect(ops).toMatchObject({
      threadCount: 37,
      subtitle: "37 chats",
      mainThreadId: "ops-main",
    })
    expect(ops?.conversations.map((row) => row.id)).toEqual(["ops-main"])
  })

  it("retains Main's server count and includes Main in the loaded-count floor", () => {
    const [directoryMain] = buildV2ChatContacts([], [], undefined, [
      agent("main", { kind: "main", mainThreadId: "main", threadCount: 37 }),
    ])
    expect(directoryMain.threadCount).toBe(37)
    const [loadedMain] = buildV2ChatContacts(
      [session("first"), session("second")],
      [],
      undefined,
      [agent("main", { kind: "main", mainThreadId: "main", threadCount: 1 })]
    )
    expect(loadedMain.threadCount).toBe(3)
    expect(buildV2ChatContacts([])[0].threadCount).toBe(1)
  })

  it("does not undercount a named agent's already loaded conversations", () => {
    const contacts = buildV2ChatContacts(
      [session("child", { agentId: "ops", threadKind: "normal" })],
      [],
      undefined,
      [agent("ops", { threadCount: 1 })]
    )
    expect(contacts.find((contact) => contact.agentId === "ops")).toMatchObject(
      {
        threadCount: 2,
        subtitle: "2 chats",
      }
    )
  })

  it("carries an actual Main identity and count for a legacy connected agent", () => {
    const contacts = buildV2ChatContacts([
      session("connected-main", {
        type: "external",
        threadKind: "main",
        metadata: { agentId: "connected", source: "Client" },
      }),
      session("connected-child", {
        type: "external",
        threadKind: "normal",
        metadata: { agentId: "connected", source: "Client" },
      }),
    ])
    expect(
      contacts.find((contact) => contact.id === "agent:connected")
    ).toMatchObject({
      mainThreadId: "connected-main",
      threadCount: 2,
    })
  })

  it("represents canonical Space Main once with its actual chat and child targets", () => {
    const kgID = "app_design_owner"
    const id = `main:${kgID}`
    const main = session(id, {
      agentId: id,
      kgID,
      threadKind: "main",
      title: "Design assistant",
    })
    const child = session("space-child", {
      agentId: id,
      threadKind: "normal",
      title: "Space work",
    })
    const contacts = buildV2ChatContacts(
      [main, child],
      [],
      undefined,
      [agent(id, { mainThreadId: id, kgId: kgID, name: "Design assistant" })],
      kgID
    )
    expect(contacts).toHaveLength(1)
    expect(contacts[0]).toMatchObject({
      id: "ditto:main",
      agentId: id,
      resourceAgentId: id,
      name: "Design assistant",
      threadCount: 2,
    })
    expect(contacts[0].conversations.map((row) => row.id)).toEqual([
      id,
      child.id,
    ])
    expect(contacts[0].conversations[0]).toMatchObject({
      title: "Main chat",
      session: main,
    })
  })

  it("uses a verified virtual Space Main without duplicating it as an ordinary chat", () => {
    const kgID = "app_design_owner"
    const id = `main:${kgID}`
    const main = session(id, {
      agentId: id,
      kgID,
      threadKind: "main",
      createdAt: "0001-01-01T00:00:00Z",
    })
    const [contact] = buildV2ChatContacts([main], [], undefined, [], kgID)
    expect(contact.agentId).toBe(id)
    expect(contact.conversations).toHaveLength(1)
    expect(contact.conversations[0].id).toBe(id)
  })

  it.each([
    ["Personal assistant", "Personal assistant"],
    ["  Planning partner  ", "Planning partner"],
    ["Main Ditto", "Main Ditto"],
    ["Main Agent", "Main Ditto"],
    ["New Chat", "Main Ditto"],
    ["", "Main Ditto"],
    ["   ", "Main Ditto"],
  ])("uses the Main agent name %j as %j", (name, expected) => {
    const [main] = buildV2ChatContacts(
      [
        session("main-child", {
          title: "Unrelated child title",
          agentId: "main",
          threadKind: "normal",
        }),
      ],
      [],
      undefined,
      [agent("main", { kind: "main", mainThreadId: "main", name })]
    )
    expect(main).toMatchObject({
      id: "ditto:main",
      name: expected,
      agentId: "main",
      resourceAgentId: "main",
    })
    expect(main.conversations.map((chat) => chat.title)).toEqual([
      "Main chat",
      "Unrelated child title",
    ])
  })

  it("keeps Main Ditto when its agent is absent, regardless of other names", () => {
    const [main] = buildV2ChatContacts(
      [session("main", { title: "Legacy chat title" })],
      [],
      undefined,
      [agent("research", { name: "Research assistant" })]
    )
    expect(main.name).toBe("Main Ditto")
  })

  it("gives every API-known chat agent its own root row holding its threads", () => {
    const contacts = buildV2ChatContacts(
      [
        session("subnet-main", {
          title: "subnet",
          agentId: "subnet",
          threadKind: "main",
        }),
        session("subnet-two", {
          title: "Second pass",
          agentId: "subnet",
          threadKind: "normal",
          updatedAt: "2026-08-28T15:00:00.000Z",
        }),
        session("main-thread", {
          title: "New Thread",
          agentId: "main",
          threadKind: "normal",
        }),
      ],
      [],
      undefined,
      [agent("subnet", { name: "subnet", mainThreadId: "subnet-main" })]
    )

    expect(contacts.map((contact) => contact.id)).toEqual([
      "ditto:main",
      "agent:subnet",
    ])
    // Main Ditto keeps ONLY its own threads.
    expect(contacts[0].threads?.map((chat) => chat.id)).toEqual([
      null,
      "main-thread",
    ])
    expect(contacts[0].conversations[0]).toMatchObject({
      id: null,
      title: "Main chat",
    })

    const subnet = contacts[1]
    expect(subnet).toMatchObject({
      kind: "agent",
      name: "subnet",
      agentId: "subnet",
      folderKey: "agent:subnet",
      resourceAgentId: "subnet",
      pinned: false,
      subtitle: "2 chats",
    })
    // Main thread first, then the rest — the detail panel reads this.
    expect(subnet.conversations.map((chat) => chat.id)).toEqual([
      "subnet-main",
      "subnet-two",
    ])
    // The chevron layer excludes the main thread; the row itself IS that.
    expect(subnet.threads?.map((chat) => chat.id)).toEqual([
      "subnet-main",
      "subnet-two",
    ])
  })

  it("keeps MCP data sessions out of the ordinary chat rail", () => {
    const contacts = buildV2ChatContacts(
      [
        session("research-main", {
          title: "Research",
          agentId: "research",
          threadKind: "main",
        }),
        session("research-chat", {
          title: "Human conversation",
          agentId: "research",
          threadKind: "normal",
        }),
        session("research-mcp", {
          title: "Repository investigation",
          agentId: "research",
          threadKind: "mcp_session",
        }),
      ],
      [],
      undefined,
      [agent("research", { mainThreadId: "research-main" })]
    )

    const research = contacts[1]
    expect(research.mainThreadId).toBe("research-main")
    expect(research.threads?.map((chat) => chat.id)).toEqual([
      "research-main",
      "research-chat",
    ])
    expect(research.conversations.map((chat) => chat.id)).toEqual([
      "research-main",
      "research-chat",
      "research-mcp",
    ])
    expect(research.conversations[2]?.detail).toBe("MCP session")
  })

  it("folds a thread whose agent the API never returned back under Main Ditto", () => {
    const contacts = buildV2ChatContacts(
      [
        session("known-main", { agentId: "known", threadKind: "main" }),
        // No agentId: sessionAgentId() falls back to the thread's own id, which
        // must NOT mint a root row of its own (#agents rollout).
        session("orphan-a", { title: "Roadmap" }),
        session("orphan-b", { title: "Groceries" }),
      ],
      [],
      undefined,
      [agent("known", { mainThreadId: "known-main" })]
    )

    expect(contacts.map((contact) => contact.id)).toEqual([
      "ditto:main",
      "agent:known",
    ])
    expect(contacts[0].threads?.map((chat) => chat.title)).toEqual([
      "Main chat",
      "Roadmap",
      "Groceries",
    ])
  })

  it("keeps the flat list byte-identical when no agents are supplied", () => {
    const sessions = [
      session("roadmap", { title: "Roadmap" }),
      session("groceries", {
        title: "Groceries",
        updatedAt: "2026-08-28T15:00:00.000Z",
      }),
    ]

    expect(buildV2ChatContacts(sessions)).toEqual(
      buildV2ChatContacts(sessions, [], undefined, [])
    )
    expect(
      buildV2ChatContacts(sessions)[0].conversations.map((chat) => chat.title)
    ).toEqual(["Main chat", "Groceries", "Roadmap"])
  })

  it("shows endpoint agents as ordinary agents while preserving connector grouping", () => {
    const contacts = buildV2ChatContacts(
      [session("telegram-main", { agentId: "tg", threadKind: "main" })],
      [],
      undefined,
      [
        agent("tg", { kind: "connector" }),
        agent("ep", { kind: "inference_endpoint" }),
      ]
    )

    expect(contacts.map((contact) => contact.id)).toEqual([
      "ditto:main",
      "agent:ep",
    ])
    expect(contacts[0].threads?.map((chat) => chat.id)).toEqual([
      null,
      "telegram-main",
    ])
  })

  it("keeps the default chat reachable for an agent with no loaded threads", () => {
    const contacts = buildV2ChatContacts([], [], undefined, [
      agent("scratch", { name: "Scratch agent" }),
    ])

    expect(contacts.map((contact) => contact.id)).toEqual([
      "ditto:main",
      "agent:scratch",
    ])
    expect(contacts[1].threads?.map((chat) => chat.id)).toEqual([
      "scratch-main",
    ])
    expect(contacts[1].subtitle).toBe("1 chat")
  })

  it("carries the pin state of the agent's main thread", () => {
    const contacts = buildV2ChatContacts(
      [
        session("ops-main", {
          agentId: "ops",
          threadKind: "main",
          pinned: true,
        }),
      ],
      [],
      undefined,
      [agent("ops", { mainThreadId: "ops-main" })]
    )

    expect(contacts[1].pinned).toBe(true)
  })
})

// "Active Sep 6" on a chat nobody had posted in for days: the row's updatedAt
// is bookkeeping (raw-buffer counting, compaction, shell upserts all touch it),
// so a connector conversation reads its date from real activity instead.
describe("connector thread activity", () => {
  const connectorSession = (id: string, updatedAt: string): Session =>
    ({
      id,
      type: "external",
      title: "Ditto Marketing/Content",
      status: "active",
      pinned: false,
      metadata: {
        source: "telegram",
        provider: "telegram",
        logoKey: "telegram",
        connector: "Telegram",
        chat: "Ditto Marketing/Content",
      },
      createdAt: "2026-09-01T09:00:00Z",
      updatedAt,
    }) as Session

  it("prefers reported activity over the thread row's timestamp", () => {
    const sessions = [
      connectorSession("external:telegram-1", "2026-09-06T23:53:00Z"),
    ]
    const contacts = buildV2ChatContacts(
      sessions,
      [],
      () => "2026-09-03T21:17:00Z"
    )
    const telegram = contacts.find((contact) => contact.provider === "telegram")
    expect(telegram?.conversations[0].updatedAt).toBe("2026-09-03T21:17:00Z")
  })

  it("falls back to the row when the backend reports nothing", () => {
    const sessions = [
      connectorSession("external:telegram-1", "2026-09-06T23:53:00Z"),
    ]
    const contacts = buildV2ChatContacts(sessions, [], () => undefined)
    const telegram = contacts.find((contact) => contact.provider === "telegram")
    expect(telegram?.conversations[0].updatedAt).toBe("2026-09-06T23:53:00Z")
  })

  it("orders and dates the contact from the newest real activity", () => {
    const activity: Record<string, string> = {
      "external:telegram-quiet": "2026-09-01T10:00:00Z",
      "external:telegram-busy": "2026-09-06T18:30:00Z",
    }
    const sessions = [
      connectorSession("external:telegram-quiet", "2026-09-06T23:53:00Z"),
      connectorSession("external:telegram-busy", "2026-09-06T23:53:00Z"),
    ]
    const contacts = buildV2ChatContacts(sessions, [], (id) => activity[id])
    const telegram = contacts.find((contact) => contact.provider === "telegram")
    expect(telegram?.conversations.map((c) => c.id)).toEqual([
      "external:telegram-busy",
      "external:telegram-quiet",
    ])
    expect(telegram?.updatedAt).toBe("2026-09-06T18:30:00Z")
  })
})

it.each([true, false, undefined])(
  "preserves agent names and gates retained harness metadata (flag %s)",
  (enabled) => {
    const item = agent("codex-custom", {
      name: "My compiler assistant",
      metadata: { mcpHarness: { id: "codex", evidence: "initialize" } },
    })
    const contacts = buildV2ChatContacts(
      [
        session(item.mainThreadId, {
          agentId: item.id,
          threadKind: "main",
          title: item.name,
        }),
        session("saved-task", { agentId: item.id, threadKind: "mcp_session" }),
      ],
      [],
      undefined,
      [item],
      "",
      enabled
    )
    const contact = contacts.find((x) => x.agentId === item.id)!
    expect(contact.name).toBe(item.name)
    expect(contact.logoKey).toBe(enabled ? "codex" : undefined)
    expect(contact.conversations.map((x) => x.id)).toContain("saved-task")
  }
)
