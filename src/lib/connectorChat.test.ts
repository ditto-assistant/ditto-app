import { describe, expect, it } from "vitest"
import type { Connection, ConnectorMessage } from "@/api/connectors"
import {
  buildConnectorChatItems,
  connectionForProvider,
  connectionSyncIsStale,
  CONNECTOR_CONTINUATION_WINDOW_MS,
  connectorAttachmentIsInlineImage,
  connectorAttachmentLabel,
  connectorComposerPlaceholder,
  connectorComposerState,
  connectorDayLabel,
  connectorMessageHasText,
  connectorPlatformForProvider,
  connectorSendStatus,
  connectorSurfaceDecision,
  flattenConnectorPages,
} from "./connectorChat"

let seq = 0
const message = (
  overrides: Partial<ConnectorMessage> = {}
): ConnectorMessage => ({
  id: `m-${++seq}`,
  messageId: "",
  senderId: "U1",
  senderName: "Alice",
  text: "hello",
  sentAt: "2026-08-29T12:00:00Z",
  isFromSelf: false,
  attachments: [],
  ...overrides,
})

const at = (iso: string) => new Date(iso)

describe("flattenConnectorPages", () => {
  it("returns oldest→newest across newest-first pages", () => {
    const newest = message({ id: "c", sentAt: "2026-08-29T12:02:00Z" })
    const middle = message({ id: "b", sentAt: "2026-08-29T12:01:00Z" })
    const oldest = message({ id: "a", sentAt: "2026-08-29T12:00:00Z" })
    const flat = flattenConnectorPages([
      { messages: [newest, middle], hasMore: true, nextCursor: "c1" }, // page 1: newest-first
      { messages: [oldest], hasMore: false, nextCursor: "" }, // page 2: older
    ])
    expect(flat.map((m) => m.id)).toEqual(["a", "b", "c"])
  })

  it("dedupes rows that appear on overlapping pages", () => {
    const shared = message({ id: "dup" })
    const flat = flattenConnectorPages([
      { messages: [shared], hasMore: true, nextCursor: "c1" },
      {
        messages: [shared, message({ id: "old" })],
        hasMore: false,
        nextCursor: "",
      },
    ])
    expect(flat.filter((m) => m.id === "dup")).toHaveLength(1)
  })

  it("handles undefined and empty", () => {
    expect(flattenConnectorPages(undefined)).toEqual([])
    expect(flattenConnectorPages([])).toEqual([])
  })
})

describe("buildConnectorChatItems grouping", () => {
  it("marks same-sender messages within the window as continuations", () => {
    const items = buildConnectorChatItems([
      message({ id: "1", sentAt: "2026-08-29T12:00:00Z" }),
      message({ id: "2", sentAt: "2026-08-29T12:01:00Z" }),
      message({
        id: "3",
        senderId: "U2",
        senderName: "Bob",
        sentAt: "2026-08-29T12:02:00Z",
      }),
    ])
    expect(items.map((i) => i.continuation)).toEqual([false, true, false])
    // Run boundaries carry the timestamp flag.
    expect(items.map((i) => i.endOfRun)).toEqual([false, true, true])
  })

  it("breaks a run when the gap exceeds the continuation window", () => {
    const base = Date.parse("2026-08-29T12:00:00Z")
    const items = buildConnectorChatItems([
      message({ id: "1", sentAt: new Date(base).toISOString() }),
      message({
        id: "2",
        sentAt: new Date(
          base + CONNECTOR_CONTINUATION_WINDOW_MS + 1000
        ).toISOString(),
      }),
    ])
    expect(items[1].continuation).toBe(false)
  })

  it("never groups own messages with a peer of the same name", () => {
    const items = buildConnectorChatItems([
      message({ id: "1", sentAt: "2026-08-29T12:00:00Z" }),
      message({
        id: "2",
        isFromSelf: true,
        sentAt: "2026-08-29T12:00:30Z",
      }),
    ])
    expect(items[1].continuation).toBe(false)
  })

  it("emits a day separator on the first message and on each day change", () => {
    const now = at("2026-08-29T15:00:00Z")
    const items = buildConnectorChatItems(
      [
        message({ id: "1", sentAt: "2026-08-27T10:00:00Z" }),
        message({ id: "2", sentAt: "2026-08-27T10:01:00Z" }),
        message({ id: "3", sentAt: "2026-08-28T09:00:00Z" }),
        message({ id: "4", sentAt: "2026-08-29T08:00:00Z" }),
      ],
      now
    )
    expect(items.map((i) => i.daySeparator !== null)).toEqual([
      true,
      false,
      true,
      true,
    ])
    expect(items[2].daySeparator).toBe("Yesterday")
    expect(items[3].daySeparator).toBe("Today")
  })

  it("a day change also breaks continuation even within the window", () => {
    const items = buildConnectorChatItems([
      message({ id: "1", sentAt: "2026-08-28T23:59:00" }),
      message({ id: "2", sentAt: "2026-08-29T00:01:00" }),
    ])
    expect(items[1].continuation).toBe(false)
    expect(items[1].daySeparator).not.toBeNull()
  })
})

describe("connectorDayLabel", () => {
  const now = at("2026-08-29T15:00:00")
  it("labels today and yesterday", () => {
    expect(connectorDayLabel(at("2026-08-29T01:00:00"), now)).toBe("Today")
    expect(connectorDayLabel(at("2026-08-28T23:00:00"), now)).toBe("Yesterday")
  })
  it("labels older days with a date and prior years with the year", () => {
    expect(connectorDayLabel(at("2026-08-27T12:00:00"), now)).toMatch(/27/)
    expect(connectorDayLabel(at("2025-12-31T12:00:00"), now)).toMatch(/2025/)
  })
})

describe("connectorComposerState gating matrix", () => {
  const sendable = {
    capabilities: { canSend: true, sendHint: "" },
  }
  const readOnly = {
    capabilities: {
      canSend: false,
      sendHint: "Reconnect Slack to enable sending",
    },
  }

  it("flag off wins over everything", () => {
    const state = connectorComposerState({
      connectorsEnabled: false,
      sendEnabled: true,
      connection: sendable,
    })
    expect(state.enabled).toBe(false)
    expect(state.reason).toBe("flag-off")
  })

  it("send flag off shows the sending-not-enabled state", () => {
    const state = connectorComposerState({
      connectorsEnabled: true,
      sendEnabled: false,
      connection: sendable,
    })
    expect(state.enabled).toBe(false)
    expect(state.reason).toBe("send-flag-off")
    expect(state.hint).toBe("Sending not enabled")
  })

  it("canSend=false disables with the connection's sendHint", () => {
    const state = connectorComposerState({
      connectorsEnabled: true,
      sendEnabled: true,
      connection: readOnly,
    })
    expect(state.enabled).toBe(false)
    expect(state.reason).toBe("cannot-send")
    expect(state.hint).toBe("Reconnect Slack to enable sending")
  })

  it("missing capabilities reads as read-only with a default hint", () => {
    const state = connectorComposerState({
      connectorsEnabled: true,
      sendEnabled: true,
      connection: { capabilities: undefined },
    })
    expect(state.enabled).toBe(false)
    expect(state.reason).toBe("cannot-send")
    expect(state.hint.length).toBeGreaterThan(0)
  })

  it("no matching connection disables", () => {
    const state = connectorComposerState({
      connectorsEnabled: true,
      sendEnabled: true,
      connection: null,
    })
    expect(state.enabled).toBe(false)
    expect(state.reason).toBe("no-connection")
  })

  it("everything on enables", () => {
    const state = connectorComposerState({
      connectorsEnabled: true,
      sendEnabled: true,
      connection: sendable,
    })
    expect(state).toEqual({ enabled: true, reason: "ready", hint: "" })
  })
})

describe("connectorSurfaceDecision (native vs legacy fallback)", () => {
  it("waits while the query is unresolved", () => {
    expect(
      connectorSurfaceDecision({
        isSuccess: false,
        isError: false,
        messageCount: 0,
      })
    ).toBe("pending")
  })
  it("empty messages → legacy batch-card view", () => {
    expect(
      connectorSurfaceDecision({
        isSuccess: true,
        isError: false,
        messageCount: 0,
      })
    ).toBe("legacy")
  })
  it("rows present → native view", () => {
    expect(
      connectorSurfaceDecision({
        isSuccess: true,
        isError: false,
        messageCount: 3,
      })
    ).toBe("native")
  })
  it("endpoint error → legacy, never a broken native surface", () => {
    expect(
      connectorSurfaceDecision({
        isSuccess: false,
        isError: true,
        messageCount: 0,
      })
    ).toBe("legacy")
  })
})

describe("connection helpers", () => {
  const connection = (overrides: Partial<Connection>): Connection =>
    ({
      id: "c1",
      provider: "telegram",
      name: "",
      displayName: "",
      status: "active",
      graphId: "",
      agentId: "",
      messageCount: 0,
      lastSyncedAt: null,
      lastError: "",
      logoKey: "",
      capabilities: undefined,
      ...overrides,
    }) as Connection

  it("prefers an active connection over an errored one", () => {
    const errored = connection({ id: "err", status: "error" })
    const active = connection({ id: "ok", status: "active" })
    expect(connectionForProvider([errored, active], "telegram")?.id).toBe("ok")
  })

  it("falls back to a non-active match and is case-insensitive", () => {
    const errored = connection({ id: "err", status: "error" })
    expect(connectionForProvider([errored], "Telegram")?.id).toBe("err")
    expect(connectionForProvider([errored], "slack")).toBeNull()
    expect(connectionForProvider([], "telegram")).toBeNull()
  })

  it("staleness: never-synced and old syncs are stale, fresh ones are not", () => {
    const now = at("2026-08-29T12:00:00Z")
    expect(connectionSyncIsStale({ lastSyncedAt: null }, now)).toBe(true)
    expect(
      connectionSyncIsStale({ lastSyncedAt: at("2026-08-29T11:00:00Z") }, now)
    ).toBe(true)
    expect(
      connectionSyncIsStale({ lastSyncedAt: at("2026-08-29T11:59:30Z") }, now)
    ).toBe(false)
  })

  it("tolerates ISO-string lastSyncedAt (persisted query cache rehydration)", () => {
    const now = at("2026-08-29T12:00:00Z")
    const asString = (value: string) =>
      ({ lastSyncedAt: value }) as unknown as Pick<Connection, "lastSyncedAt">
    expect(connectionSyncIsStale(asString("2026-08-29T11:00:00Z"), now)).toBe(
      true
    )
    expect(connectionSyncIsStale(asString("2026-08-29T11:59:30Z"), now)).toBe(
      false
    )
    expect(connectionSyncIsStale(asString("not a date"), now)).toBe(true)
  })
})

describe("misc helpers", () => {
  it("maps providers to platforms with unknown fallback", () => {
    expect(connectorPlatformForProvider("telegram")).toBe("telegram")
    expect(connectorPlatformForProvider("Slack")).toBe("slack")
    expect(connectorPlatformForProvider("discord")).toBe("discord")
    expect(connectorPlatformForProvider("whatsapp")).toBe("unknown")
    expect(connectorPlatformForProvider(undefined)).toBe("unknown")
  })

  it("builds the composer placeholder from the chat label", () => {
    expect(connectorComposerPlaceholder("#frontend")).toBe("Message #frontend")
    expect(connectorComposerPlaceholder("Alice")).toBe("Message Alice")
    expect(connectorComposerPlaceholder(undefined)).toBe("Message")
    expect(connectorComposerPlaceholder("  ")).toBe("Message")
  })
})

describe("connectorSendStatus (header status line)", () => {
  it("labels webhook sends honestly when the composer is enabled", () => {
    expect(
      connectorSendStatus({ composerEnabled: true, sendMode: "webhook" })
    ).toBe("read-send-webhook")
  })

  it("plain user sends — and an absent sendMode (older backend) — read as read+send", () => {
    expect(
      connectorSendStatus({ composerEnabled: true, sendMode: "user" })
    ).toBe("read-send")
    expect(
      connectorSendStatus({ composerEnabled: true, sendMode: undefined })
    ).toBe("read-send")
  })

  it("read_only wins even if the composer gate is (incoherently) enabled", () => {
    expect(
      connectorSendStatus({ composerEnabled: true, sendMode: "read_only" })
    ).toBe("read-only")
  })

  it("a disabled composer reads as read-only regardless of sendMode", () => {
    expect(
      connectorSendStatus({ composerEnabled: false, sendMode: "webhook" })
    ).toBe("read-only")
    expect(
      connectorSendStatus({ composerEnabled: false, sendMode: undefined })
    ).toBe("read-only")
  })
})

describe("attachments", () => {
  it("only an image WITH a url renders inline", () => {
    expect(
      connectorAttachmentIsInlineImage({
        type: "image",
        name: "photo.png",
        url: "https://example.test/photo.png",
      })
    ).toBe(true)
    expect(
      connectorAttachmentIsInlineImage({
        type: "image",
        name: "p.png",
        url: "",
      })
    ).toBe(false)
    expect(
      connectorAttachmentIsInlineImage({
        type: "video",
        name: "clip.mp4",
        url: "https://example.test/clip.mp4",
      })
    ).toBe(false)
  })

  it("labels chips with the filename, falling back to Attachment", () => {
    expect(
      connectorAttachmentLabel({ type: "file", name: "deck.pdf", url: "" })
    ).toBe("deck.pdf")
    expect(connectorAttachmentLabel({ type: "audio", name: "", url: "" })).toBe(
      "Attachment"
    )
  })

  it("attachment-only messages (text empty/whitespace) get no text bubble", () => {
    expect(connectorMessageHasText(message({ text: "" }))).toBe(false)
    expect(connectorMessageHasText(message({ text: "   " }))).toBe(false)
    expect(connectorMessageHasText(message({ text: "hi" }))).toBe(true)
  })
})
