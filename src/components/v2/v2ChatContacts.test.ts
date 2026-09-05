import { describe, expect, it } from "vitest"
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
      "app:telegram:connection-telegram",
    ])
    expect(contacts[0].conversations.map((chat) => chat.title)).toEqual([
      "Start a new chat",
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

  it("folds every external agent into one contact, sectioned by agent", () => {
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
      "agents:external",
    ])
    expect(contacts[1]).toMatchObject({
      kind: "agents",
      name: "External agents",
      subtitle: "3 agents",
    })
    // Several agents own artifacts: no single resource scope to show.
    expect(contacts[1].resourceAgentId).toBeUndefined()
    // Single-thread agents are one unlabeled row each, named after the agent;
    // an agent with several threads gets its own section.
    expect(
      contacts[1].sections?.map((section) => [
        section.label,
        section.conversations.map((chat) => chat.title),
      ])
    ).toEqual([
      ["", ["grok", "Cursor"]],
      ["Claude Code", ["Second run", "First run"]],
    ])
    expect(contacts[1].conversations.map((chat) => chat.title)).toEqual([
      "grok",
      "Second run",
      "Cursor",
      "First run",
    ])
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
      id: "agents:external",
      subtitle: "1 agent",
      resourceAgentId: "claude-agent",
    })
  })

  it("folds every inference endpoint into one contact, sectioned by endpoint", () => {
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

    expect(contacts.slice(1).map((contact) => contact.id)).toEqual([
      "inference",
    ])
    expect(contacts[1]).toMatchObject({
      kind: "inference",
      name: "Inference endpoints",
      subtitle: "2 endpoints · 2 sessions",
      resourceAgentId: undefined,
    })
    expect(
      contacts[1].sections?.map((section) => [
        section.label,
        section.conversations.map((chat) => [chat.title, chat.detail]),
      ])
    ).toEqual([
      [
        "work",
        [
          ["work", "Endpoint"],
          ["Fix the login redirect", "Claude Code"],
          ["codex 5282a1f0", "Codex"],
        ],
      ],
      ["lab", [["lab", "Endpoint"]]],
    ])
  })

  it("scopes a lone endpoint's resources to its main thread", () => {
    const contacts = buildV2ChatContacts([
      session("external:inference-work", {
        type: "external",
        title: "inference:work",
        metadata: { inference: { slug: "work", session: "" } },
      }),
    ])
    expect(contacts[1]).toMatchObject({
      subtitle: "1 endpoint · 0 sessions",
      resourceAgentId: "external:inference-work",
    })
  })

  it("keeps same-provider accounts and their artifacts separate", () => {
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
    expect(contacts.slice(1).map((contact) => contact.resourceAgentId)).toEqual(
      ["agent-telegram", "work-agent", undefined]
    )
    expect(
      contacts.slice(1).map((contact) => contact.conversations.length)
    ).toEqual([1, 1, 1])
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
