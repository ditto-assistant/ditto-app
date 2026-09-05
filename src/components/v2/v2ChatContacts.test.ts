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

  it("uses stable external-agent metadata without guessing from titles", () => {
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
      }),
      session("unlinked-agent", {
        type: "external",
        title: "Cursor",
        metadata: { source: "Cursor" },
      }),
    ])

    expect(contacts.slice(1).map((contact) => contact.id)).toEqual([
      "agent:claimed-agent",
      "agent:cursor",
    ])
    expect(contacts[1]).toMatchObject({
      name: "Claude Code",
      resourceAgentId: "claimed-agent",
      subtitle: "2 chats",
    })
    expect(contacts[2].resourceAgentId).toBeUndefined()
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
