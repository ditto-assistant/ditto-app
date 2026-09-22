import { describe, expect, it } from "vitest"
import { AgentConnectionSchema, ChatAgentSchema } from "@/api/chatAgents"
import { resolveChatAgentPresentation } from "./chatAgentPresentation"

const NOW = Date.parse("2026-09-19T12:00:00Z")
const connection = (overrides: Record<string, unknown> = {}) =>
  AgentConnectionSchema.parse({
    id: "connection-1",
    agentId: "agent-1",
    kind: "mcp",
    createdAt: "2026-09-01T00:00:00Z",
    ...overrides,
  })
const presentation = (overrides: Record<string, unknown> = {}) =>
  resolveChatAgentPresentation(
    ChatAgentSchema.parse({
      id: "agent-1",
      kind: "agent_account",
      ...overrides,
    }),
    NOW
  )

describe("chat agent presentation", () => {
  it.each(["slack", "telegram", "discord", "github", "signal", "whatsapp"])(
    "uses the existing %s connection identity",
    (provider) => {
      expect(presentation({ metadata: { provider } }).icon).toEqual({
        type: "connector",
        key: provider,
      })
    }
  )

  it.each([
    ["Claude Code", "claude"],
    ["claude_code", "claude"],
    ["@openai/codex", "codex"],
    ["codex-cli", "codex"],
    ["Cursor", "cursor"],
    ["OpenClaw", "openclaw"],
    ["Hermes Agent", "hermes"],
  ])("uses explicit source metadata for %s", (source, key) => {
    expect(presentation({ metadata: { source } }).icon).toEqual({
      type: "brand",
      key,
    })
  })

  it("does not mistake an editable agent name or description for a vendor", () => {
    expect(
      presentation({ name: "Codex", metadata: { description: "Claude Code" } })
        .icon
    ).toEqual({ type: "symbol", key: "connections-settings" })
    expect(
      presentation({ metadata: { source: "My Slack research helper" } }).icon
        .type
    ).toBe("symbol")
  })

  it("lets the explicit client source refine generic protocol metadata", () => {
    expect(
      presentation({
        metadata: { logoKey: "terminal", provider: "cli", source: "codex" },
      }).icon
    ).toEqual({ type: "brand", key: "codex" })
  })

  it.each(["constructor", "__proto__", "toString"])(
    "treats unsupported metadata %s as unknown",
    (provider) => {
      expect(presentation({ metadata: { provider } }).icon.type).toBe("symbol")
    }
  )

  it("prefers the live write owner over a tool connection or stale agent label", () => {
    expect(
      presentation({
        metadata: { source: "Claude Code" },
        connections: [
          connection({
            id: "tool",
            kind: "connector",
            metadata: { provider: "slack" },
          }),
          connection({
            id: "owner",
            kind: "cli",
            isWriteOwner: true,
            metadata: { source: "codex" },
          }),
        ],
      }).icon
    ).toEqual({ type: "brand", key: "codex" })
  })

  it("resolves a unique attached provider when root metadata is absent", () => {
    expect(
      presentation({
        connections: [
          connection({ kind: "connector", metadata: { provider: "telegram" } }),
        ],
      }).icon
    ).toEqual({ type: "connector", key: "telegram" })
  })

  it.each([
    ["external:slack-c0b4s8kqpcm-2df3692e", "slack", "Slack"],
    ["external:telegram-chat-5148734547-d2bbba51", "telegram", "Telegram"],
    ["external:telegram:chat-1", "telegram", "Telegram"],
    ["external:discord:thread-2", "discord", "Discord"],
  ])(
    "resolves legacy connector source from the canonical thread %s",
    (mainThreadId, key, sourceLabel) => {
      expect(presentation({ kind: "connector", mainThreadId })).toMatchObject({
        icon: { type: "connector", key },
        sourceLabel,
      })
    }
  )

  it("keeps explicit source metadata ahead of legacy thread inference", () => {
    expect(
      presentation({
        kind: "connector",
        mainThreadId: "external:slack-old",
        metadata: { provider: "telegram" },
      }).icon
    ).toEqual({ type: "connector", key: "telegram" })
  })

  it.each([
    "external:slack",
    "external:slack-",
    "external:slackware-chat",
    "external:codex-cli",
    "external:unknown-chat",
    "my-external:slack-chat",
    "external:slack: chat",
    "external:slack-chat with spaces",
    "",
  ])(
    "does not guess a connector for noncanonical or unknown thread %s",
    (mainThreadId) => {
      expect(presentation({ kind: "connector", mainThreadId }).icon).toEqual({
        type: "symbol",
        key: "connections-settings",
      })
    }
  )

  it.each(["main", "chat", "mcp", "agent_account"])(
    "does not derive a connector from %s agent thread IDs or names",
    (kind) => {
      expect(
        presentation({ kind, mainThreadId: "external:slack-chat" }).icon.type
      ).not.toBe("connector")
      expect(
        presentation({ kind, name: "external:slack-chat" }).icon.type
      ).not.toBe("connector")
    }
  )

  it("does not use an editable connector name or its unrelated registry ID as a provider", () => {
    expect(
      presentation({
        kind: "connector",
        id: "external:slack-chat",
        name: "external:slack-chat",
        mainThreadId: "unrelated",
      }).icon.type
    ).toBe("symbol")
  })

  it("resolves a legacy connector with an unlabelled write-owner connection", () => {
    expect(
      presentation({
        kind: "connector",
        mainThreadId: "external:slack-chat",
        connections: [connection({ kind: "connector", isWriteOwner: true })],
      }).icon
    ).toEqual({ type: "connector", key: "slack" })
  })

  it.each([
    { revokedAt: "2026-09-18T00:00:00Z" },
    { expiresAt: "2026-09-19T12:00:00Z" },
    { agentId: "other-agent" },
  ])("ignores unavailable or mismatched attached identities: %j", (state) => {
    expect(
      presentation({
        connections: [
          connection({
            isWriteOwner: true,
            metadata: { source: "codex" },
            ...state,
          }),
        ],
      }).icon.type
    ).toBe("symbol")
  })

  it("does not choose an arbitrary brand for multiple independent connections", () => {
    const connections = [
      connection({ id: "one", metadata: { provider: "slack" } }),
      connection({ id: "two", metadata: { provider: "telegram" } }),
    ]
    expect(presentation({ connections }).icon).toEqual({
      type: "symbol",
      key: "connections-settings",
    })
    expect(presentation({ connections: [...connections].reverse() })).toEqual(
      presentation({ connections })
    )
  })

  it.each([
    ["2026-09-20T12:00:00Z", "brand"],
    ["2026-09-19T12:00:00Z", "symbol"],
    ["2026-09-18T12:00:00Z", "symbol"],
    [null, "brand"],
  ])(
    "resolves JSON-persisted connection expiry %s without a Date instance",
    (expiresAt, type) => {
      const parsed = ChatAgentSchema.parse({
        id: "agent-1",
        kind: "agent_account",
        connections: [
          connection({
            expiresAt,
            isWriteOwner: true,
            metadata: { source: "codex" },
          }),
        ],
      })
      const cached = JSON.parse(JSON.stringify(parsed))
      expect(resolveChatAgentPresentation(cached, NOW).icon.type).toBe(type)
    }
  )

  it.each(["not-a-date", "", "2026-99-99", 0, false, {}])(
    "ignores a malformed persisted expiry: %j",
    (expiresAt) => {
      const cached = JSON.parse(
        JSON.stringify(
          ChatAgentSchema.parse({
            id: "agent-1",
            kind: "agent_account",
            connections: [
              connection({ isWriteOwner: true, metadata: { source: "codex" } }),
            ],
          })
        )
      )
      cached.connections[0].expiresAt = expiresAt
      expect(resolveChatAgentPresentation(cached, NOW).icon.type).toBe("symbol")
    }
  )

  it.each([
    ["mcp", "mcp-settings", "connected"],
    ["inference_endpoint", "models", "endpoint"],
    ["agent_account", "connections-settings", "connected"],
    ["future-kind", "connections-settings", "connected"],
  ])(
    "gives %s an appropriate fallback without a live avatar",
    (kind, key, category) => {
      expect(presentation({ kind })).toMatchObject({
        icon: { type: "symbol", key },
        category,
      })
    }
  )

  it.each(["chat", "main"])(
    "preserves the Ditto brand glyph for %s agents",
    (kind) => {
      expect(presentation({ kind })).toMatchObject({
        icon: { type: "ditto", key: "ditto" },
        category: "ditto",
      })
    }
  )
})
