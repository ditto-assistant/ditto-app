import { describe, expect, it, vi } from "vitest"
import type { InfiniteData } from "@tanstack/solid-query"
import type {
  Connection,
  ConnectorMessage,
  ConnectorMessagesPage,
} from "@/api/connectors"
import type { ConnectorMention, ConnectorParticipant } from "@/api/connectors"
import {
  activeConnectorMentions,
  addConnectorFiles,
  applyConnectorMention,
  buildConnectorChatItems,
  connectionForProvider,
  connectionSyncIsStale,
  CONNECTOR_CONTINUATION_WINDOW_MS,
  connectorAttachmentIsInlineImage,
  connectorAttachmentLabel,
  connectorAttachmentTypeForFile,
  connectorComposerPlaceholder,
  connectorComposerState,
  connectorDayLabel,
  connectorFileRejectionMessage,
  connectorMentionQuery,
  connectorMessageActions,
  connectorMessageAttachments,
  connectorMessageHasText,
  connectorMessageWasEdited,
  connectorPastedFileName,
  connectorPlatformForProvider,
  connectorPrivateHistoryMessages,
  connectorQuotePreview,
  connectorReactionLabel,
  connectorReplyParent,
  connectorSendStatus,
  connectorSurfaceDecision,
  connectorVisibleReactions,
  filterConnectorParticipants,
  flattenConnectorPages,
  forgetConnectorLocalAttachments,
  mergeConnectorMessagePages,
  rememberConnectorLocalAttachments,
  resetConnectorLocalAttachments,
} from "./connectorChat"

describe("server-filtered connector private projection", () => {
  it("preserves quoted headers and genuine private/agent/attachment turns", () => {
    const quoted = {
      id: "quoted",
      source: "",
      input: [
        {
          type: "text",
          content: 'GroupMe Conversation="literal quoted text" 2026-10-23',
        },
      ],
    }
    const privateTurn = { id: "private", source: "connector_private" }
    const agentTurn = { id: "agent", source: "agent" }
    const attachment = {
      id: "attachment",
      source: "",
      input: [{ type: "image", content: "private.png" }],
    }
    expect(
      connectorPrivateHistoryMessages([
        quoted,
        privateTurn,
        agentTurn,
        attachment,
      ])
    ).toEqual([quoted, privateTurn, agentTurn, attachment])
  })
  it("does not reintroduce authoritative imported rows from cache or realtime writes", () => {
    expect(
      connectorPrivateHistoryMessages([
        { source: "chat:groupme:group" },
        { source: "chat:telegram" },
      ])
    ).toEqual([])
  })
})

let seq = 0
const message = (
  overrides: Partial<ConnectorMessage> = {}
): ConnectorMessage => ({
  id: `m-${++seq}`,
  messageId: "",
  clientActionId: "",
  senderId: "U1",
  senderName: "Alice",
  senderAvatarUrl: "",
  text: "hello",
  sentAt: "2026-08-29T12:00:00Z",
  editedAt: "",
  replyToMessageId: "",
  isFromSelf: false,
  attachments: [],
  reactions: [],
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

describe("mergeConnectorMessagePages", () => {
  const pages = (
    items: ConnectorMessage[],
    hasMore = false
  ): InfiniteData<ConnectorMessagesPage> => ({
    pages: [{ messages: items, hasMore, nextCursor: hasMore ? "older" : "" }],
    pageParams: [undefined],
  })

  it("inserts a pushed canonical row into the hydrated newest-first page", () => {
    const current = pages([
      message({ id: "two", sentAt: "2026-08-29T12:02:00Z" }),
      message({ id: "one", sentAt: "2026-08-29T12:01:00Z" }),
    ])
    const pushed = message({ id: "three", sentAt: "2026-08-29T12:03:00Z" })

    const merged = mergeConnectorMessagePages(current, [pushed])

    expect(merged.pages[0].messages.map((item) => item.id)).toEqual([
      "three",
      "two",
      "one",
    ])
    expect(current.pages[0].messages.map((item) => item.id)).toEqual([
      "two",
      "one",
    ])
  })

  it("reconciles an optimistic send by client action id", () => {
    const current = pages([
      message({
        id: "optimistic:action-1",
        clientActionId: "action-1",
        text: "pending",
      }),
    ])
    const canonical = message({
      id: "row-1",
      messageId: "provider-1",
      clientActionId: "action-1",
      text: "committed",
    })

    const merged = mergeConnectorMessagePages(current, [canonical])

    expect(merged.pages[0].messages).toEqual([canonical])
  })

  it("reconciles a canonical row when the server later adds its action id", () => {
    const current = pages([
      message({
        id: "row-1",
        messageId: "provider-1",
        clientActionId: "",
        text: "stored before send attribution",
      }),
    ])
    const attributed = message({
      id: "row-1",
      messageId: "provider-1",
      clientActionId: "action-1",
      text: "committed",
    })

    const merged = mergeConnectorMessagePages(current, [attributed])

    expect(merged.pages[0].messages).toEqual([attributed])
  })

  it("leaves older rows to pagination when unloaded history remains", () => {
    const current = pages(
      [message({ id: "loaded", sentAt: "2026-08-29T12:00:00Z" })],
      true
    )
    const older = message({ id: "older", sentAt: "2026-08-29T11:00:00Z" })

    const merged = mergeConnectorMessagePages(current, [older])

    expect(merged.pages[0].messages.map((item) => item.id)).toEqual(["loaded"])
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
  it("empty WhatsApp messages → native history-recovery view", () => {
    expect(
      connectorSurfaceDecision({
        isSuccess: true,
        isError: false,
        messageCount: 0,
        nativeWhenEmpty: true,
      })
    ).toBe("native")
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
  it("a failed refetch with rows still loaded keeps the native view", () => {
    // Solid Query retains data and reports status "error" when a background
    // poll fails; the surface must not be torn down for the outage.
    expect(
      connectorSurfaceDecision({
        isSuccess: false,
        isError: true,
        messageCount: 15,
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
    expect(connectorPlatformForProvider("whatsapp")).toBe("whatsapp")
    expect(connectorPlatformForProvider("googlemessages")).toBe(
      "googlemessages"
    )
    expect(connectorPlatformForProvider("google-messages")).toBe(
      "googlemessages"
    )
    expect(connectorPlatformForProvider("Google_Messages")).toBe(
      "googlemessages"
    )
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

/* Removed with the custom connector-private rail. Private Ditto turns now use
   the regular ChatFeed and its ordinary composer/execution path.

describe("draftHasDittoPrefix / stripDittoPrefix", () => {
  it("detects @ditto at the start, case-insensitively", () => {
    expect(draftHasDittoPrefix("@ditto what did we decide?")).toBe(true)
    expect(draftHasDittoPrefix("@Ditto what did we decide?")).toBe(true)
    expect(draftHasDittoPrefix("@DITTO summarize")).toBe(true)
    expect(draftHasDittoPrefix("  @ditto leading spaces")).toBe(true)
    expect(draftHasDittoPrefix("@ditto")).toBe(true)
  })

  it("does not fire mid-draft or on partial handles", () => {
    expect(draftHasDittoPrefix("hey @ditto what's up")).toBe(false)
    expect(draftHasDittoPrefix("@dittox nope")).toBe(false)
    expect(draftHasDittoPrefix("ditto no at-sign")).toBe(false)
    expect(draftHasDittoPrefix("")).toBe(false)
  })

  it("does not fire on repo mentions like @ditto-assistant/backend", () => {
    // `\b` matched before `-`, misrouting a repo mention to the private path
    // and mangling it with the strip.
    expect(draftHasDittoPrefix("@ditto-assistant/backend#2270 is ready")).toBe(
      false
    )
    expect(stripDittoPrefix("@ditto-assistant/backend#2270 is ready")).toBe(
      "@ditto-assistant/backend#2270 is ready"
    )
  })

  it("strips the prefix and its separators on send", () => {
    expect(stripDittoPrefix("@ditto what did we decide?")).toBe(
      "what did we decide?"
    )
    expect(stripDittoPrefix("@Ditto, summarize this")).toBe("summarize this")
    expect(stripDittoPrefix("@ditto: status?")).toBe("status?")
    expect(stripDittoPrefix("  @ditto   spaced out  ")).toBe("spaced out")
    expect(stripDittoPrefix("@ditto")).toBe("")
    expect(stripDittoPrefix("plain message")).toBe("plain message")
  })
})

describe("effectiveComposerMode", () => {
  it("defaults: thread when platform send is available, ditto when not", () => {
    expect(
      effectiveComposerMode({
        draft: "",
        chosen: null,
        threadSendAvailable: true,
      })
    ).toBe("thread")
    expect(
      effectiveComposerMode({
        draft: "",
        chosen: null,
        threadSendAvailable: false,
      })
    ).toBe("ditto")
  })

  it("honors the explicit choice while it remains valid", () => {
    expect(
      effectiveComposerMode({
        draft: "",
        chosen: "ditto",
        threadSendAvailable: true,
      })
    ).toBe("ditto")
    expect(
      effectiveComposerMode({
        draft: "",
        chosen: "thread",
        threadSendAvailable: true,
      })
    ).toBe("thread")
  })

  it("a thread choice cannot stand on a read-only thread", () => {
    expect(
      effectiveComposerMode({
        draft: "",
        chosen: "thread",
        threadSendAvailable: false,
      })
    ).toBe("ditto")
  })

  it("the @ditto prefix wins LIVE over choice and default, and deleting it reverts", () => {
    expect(
      effectiveComposerMode({
        draft: "@ditto hi",
        chosen: "thread",
        threadSendAvailable: true,
      })
    ).toBe("ditto")
    expect(
      effectiveComposerMode({
        draft: "hi",
        chosen: "thread",
        threadSendAvailable: true,
      })
    ).toBe("thread")
  })
})

// ---------------------------------------------------------------------------
// Silent Ditto: private exchanges — mapping, exclusion, interleave
// ---------------------------------------------------------------------------

const memoryPair = (overrides: Partial<Memory> = {}): Memory => ({
  id: `pair-${++seq}`,
  score: 0,
  timestamp: new Date("2026-08-29T12:00:00Z"),
  vector_distance: 0,
  depth: 0,
  input: [{ type: "text", content: "what's the status?" }],
  output: [{ type: "text", content: "all green." }],
  ...overrides,
})

describe("isConnectorBatchPair", () => {
  it("flags pairs with a chat:* source tag", () => {
    expect(
      isConnectorBatchPair(memoryPair({ source: "chat:slack:channel" }))
    ).toBe(true)
    expect(isConnectorBatchPair(memoryPair({ source: "chat:telegram" }))).toBe(
      true
    )
  })

  it("flags pairs whose prompt starts with the batch-window header", () => {
    expect(
      isConnectorBatchPair(
        memoryPair({
          input: [
            {
              type: "text",
              content:
                "[slack · #frontend · 2026-08-06 21:44]\nPriya: release cut",
            },
          ],
        })
      )
    ).toBe(true)
  })

  it("does not flag private pairs, even bracket-leading ones", () => {
    expect(isConnectorBatchPair(memoryPair())).toBe(false)
    expect(
      isConnectorBatchPair(memoryPair({ source: "connector_private" }))
    ).toBe(false)
    // A one-part bracket line is not the `provider · scope` header shape.
    expect(
      isConnectorBatchPair(
        memoryPair({ input: [{ type: "text", content: "[ok] sounds good" }] })
      )
    ).toBe(false)
  })
})

describe("connectorPrivateExchangeFromMemory", () => {
  it("maps a memory pair to a private exchange", () => {
    const pair = memoryPair({ id: "p1" })
    const exchange = connectorPrivateExchangeFromMemory(pair)
    expect(exchange).toEqual({
      id: "p1",
      prompt: "what's the status?",
      response: "all green.",
      sentAt: new Date("2026-08-29T12:00:00Z"),
    })
  })

  it("returns null for batch pairs and empty pairs", () => {
    expect(
      connectorPrivateExchangeFromMemory(
        memoryPair({ source: "chat:telegram" })
      )
    ).toBeNull()
    expect(
      connectorPrivateExchangeFromMemory(memoryPair({ input: [], output: [] }))
    ).toBeNull()
  })

  it("joins multiple text parts and skips non-text parts", () => {
    const exchange = connectorPrivateExchangeFromMemory(
      memoryPair({
        output: [
          { type: "text", content: "part one" },
          { type: "token_usage", content: "{}" },
          { type: "text", content: "part two" },
        ],
      })
    )
    expect(exchange?.response).toBe("part one\n\npart two")
  })

  it("keeps text/markdown prose — the normal type for a Ditto response", () => {
    // A markdown-only exchange must not vanish from the rail on reload.
    const exchange = connectorPrivateExchangeFromMemory(
      memoryPair({
        output: [{ type: "text/markdown", content: "## Status\n\nAll green." }],
      })
    )
    expect(exchange?.response).toBe("## Status\n\nAll green.")
  })

  it("skips markdown ATTACHMENT pointers (originalFilename set)", () => {
    const exchange = connectorPrivateExchangeFromMemory(
      memoryPair({
        input: [
          { type: "text", content: "review this" },
          {
            type: "text/markdown",
            content: "https://cdn.example.com/files/notes.md",
            originalFilename: "notes.md",
          },
        ],
      })
    )
    expect(exchange?.prompt).toBe("review this")
  })
})

describe("buildConnectorThreadItems", () => {
  const exchange = (
    id: string,
    sentAt: string,
    overrides: Partial<ConnectorPrivateExchange> = {}
  ): ConnectorPrivateExchange => ({
    id,
    prompt: "q",
    response: "a",
    sentAt: new Date(sentAt),
    ...overrides,
  })

  it("interleaves private exchanges chronologically among platform messages", () => {
    const items = buildConnectorThreadItems(
      [
        message({ sentAt: "2026-08-29T10:00:00Z" }),
        message({ sentAt: "2026-08-29T12:00:00Z" }),
      ],
      [exchange("e1", "2026-08-29T11:00:00Z")],
      new Date("2026-08-29T15:00:00Z")
    )
    expect(items.map((item) => item.kind)).toEqual([
      "platform",
      "private",
      "platform",
    ])
  })

  it("platform message wins an exact-timestamp tie (private card after)", () => {
    const items = buildConnectorThreadItems(
      [message({ sentAt: "2026-08-29T10:00:00Z" })],
      [exchange("e1", "2026-08-29T10:00:00Z")],
      new Date("2026-08-29T15:00:00Z")
    )
    expect(items.map((item) => item.kind)).toEqual(["platform", "private"])
  })

  it("day separators span both kinds — one header wherever the day starts", () => {
    const items = buildConnectorThreadItems(
      [message({ sentAt: "2026-08-29T10:00:00Z" })],
      [
        exchange("e1", "2026-08-28T09:00:00Z"),
        exchange("e2", "2026-08-29T11:00:00Z"),
      ],
      new Date("2026-08-29T15:00:00Z")
    )
    expect(items[0]).toMatchObject({
      kind: "private",
      daySeparator: "Yesterday",
    })
    expect(items[1]).toMatchObject({ kind: "platform", daySeparator: "Today" })
    expect(items[2]).toMatchObject({ kind: "private", daySeparator: null })
  })

  it("a private card breaks a same-sender continuation run", () => {
    const items = buildConnectorThreadItems(
      [
        message({ senderId: "U1", sentAt: "2026-08-29T10:00:00Z" }),
        message({ senderId: "U1", sentAt: "2026-08-29T10:02:00Z" }),
      ],
      [exchange("e1", "2026-08-29T10:01:00Z")],
      new Date("2026-08-29T15:00:00Z")
    )
    expect(items.map((item) => item.kind)).toEqual([
      "platform",
      "private",
      "platform",
    ])
    const first = items[0] as ConnectorPlatformItem
    const last = items[2] as ConnectorPlatformItem
    // The run is severed: no continuation across the card, and the first
    // message keeps its own end-of-run timestamp.
    expect(last.continuation).toBe(false)
    expect(first.endOfRun).toBe(true)
  })

  it("coerces a cache-rehydrated ISO-string sentAt back into a Date", () => {
    // PersistQueryClientProvider rehydrates Dates as ISO strings; the builder
    // must coerce instead of throwing (the connectionSyncIsStale lesson).
    const rehydrated = {
      ...exchange("e1", "2026-08-29T11:00:00Z"),
      sentAt: "2026-08-29T11:00:00Z" as unknown as Date,
    }
    const items = buildConnectorThreadItems(
      [message({ sentAt: "2026-08-29T10:00:00Z" })],
      [rehydrated],
      new Date("2026-08-29T15:00:00Z")
    )
    expect(items.map((item) => item.kind)).toEqual(["platform", "private"])
    expect(items[1].sentAt).toEqual(new Date("2026-08-29T11:00:00Z"))
  })

  it("without private exchanges it matches buildConnectorChatItems", () => {
    const messages = [
      message({ senderId: "U1", sentAt: "2026-08-29T10:00:00Z" }),
      message({ senderId: "U1", sentAt: "2026-08-29T10:02:00Z" }),
    ]
    const threadItems = buildConnectorThreadItems(
      messages,
      [],
      new Date("2026-08-29T15:00:00Z")
    )
    const chatItems = buildConnectorChatItems(
      messages,
      new Date("2026-08-29T15:00:00Z")
    )
    expect(threadItems).toEqual(chatItems)
    expect((threadItems[1] as ConnectorPlatformItem).continuation).toBe(true)
  })
})

*/

describe("outbound attachments", () => {
  const file = (name: string, type: string, size = 10) =>
    new File([new Uint8Array(size)], name, { type })

  it("classifies a staged file by what it is", () => {
    expect(connectorAttachmentTypeForFile(file("a.png", "image/png"))).toBe(
      "image"
    )
    expect(connectorAttachmentTypeForFile(file("a.mp4", "video/mp4"))).toBe(
      "video"
    )
    expect(connectorAttachmentTypeForFile(file("a.mp3", "audio/mpeg"))).toBe(
      "audio"
    )
    expect(
      connectorAttachmentTypeForFile(file("a.pdf", "application/pdf"))
    ).toBe("file")
    // No declared type at all still stages, as a plain file.
    expect(connectorAttachmentTypeForFile(file("dump", ""))).toBe("file")
  })

  it("names a pasted screenshot uniquely, and leaves real names alone", () => {
    const at = new Date("2026-09-03T18:04:05.000Z")
    expect(connectorPastedFileName(file("image.png", "image/png"), at)).toBe(
      "pasted-20260903T180405.png"
    )
    expect(connectorPastedFileName(file("blob", "image/webp"), at)).toBe(
      "pasted-20260903T180405.webp"
    )
    expect(
      connectorPastedFileName(file("Q3 deck.pdf", "application/pdf"), at)
    ).toBe("Q3 deck.pdf")
  })

  it("accepts files up to the send caps and explains what it dropped", () => {
    const limits = { maxFiles: 2, maxBytes: 100 }

    const first = addConnectorFiles(
      [],
      [file("a.png", "image/png", 10)],
      limits
    )
    expect(first.files).toHaveLength(1)
    expect(first.rejection).toBe("")

    const overCount = addConnectorFiles(
      first.files,
      [file("b.png", "image/png", 10), file("c.png", "image/png", 10)],
      limits
    )
    expect(overCount.files.map((f) => f.name)).toEqual(["a.png", "b.png"])
    expect(overCount.rejection).toBe("too-many")

    const overSize = addConnectorFiles(
      [],
      [file("big.bin", "application/octet-stream", 200)],
      limits
    )
    expect(overSize.files).toHaveLength(0)
    expect(overSize.rejection).toBe("too-large")
  })
  it.each([7.5, 25])(
    "keeps the configured %s MB cap in translated size feedback",
    (maxMB) => {
      const limits = { maxFiles: 2, maxBytes: maxMB * 1024 * 1024 }
      const oversized = file("big.bin", "application/octet-stream", 1)
      Object.defineProperty(oversized, "size", { value: limits.maxBytes + 1 })
      const selected = addConnectorFiles([], [oversized], limits)
      // Keep the admitted limit even if a caller later changes its config object.
      limits.maxBytes = 1
      expect(selected.limits).toEqual({
        maxFiles: 2,
        maxBytes: maxMB * 1024 * 1024,
      })
      const t = (key: string, params?: Record<string, string | number>) =>
        key === "max {{value}}"
          ? `max. ${params?.value}`
          : "Dateien sind zu groß."
      expect(connectorFileRejectionMessage(selected, t)).toBe(
        `Dateien sind zu groß. (max. ${maxMB} MB)`
      )
    }
  )

  it("keeps the sender's own preview for a message the platform has not mirrored yet", () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:local-preview")
    const revokeObjectURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {})
    try {
      rememberConnectorLocalAttachments("action-1", [
        file("shot.png", "image/png"),
      ])
      // The server row points at a media route that 404s until the next sync.
      const serverRow = {
        clientActionId: "action-1",
        attachments: [
          { type: "image" as const, name: "shot.png", url: "/api/v5/…/0" },
        ],
      }
      expect(connectorMessageAttachments(serverRow)[0].url).toBe(
        "blob:local-preview"
      )

      // Someone else's message, or a count the server disagrees with, uses the
      // server's own account of the attachments.
      expect(
        connectorMessageAttachments({
          clientActionId: "",
          attachments: serverRow.attachments,
        })[0].url
      ).toBe("/api/v5/…/0")
      expect(
        connectorMessageAttachments({
          clientActionId: "action-1",
          attachments: [...serverRow.attachments, ...serverRow.attachments],
        })
      ).toHaveLength(2)

      forgetConnectorLocalAttachments("action-1")
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:local-preview")
      expect(connectorMessageAttachments(serverRow)[0].url).toBe("/api/v5/…/0")
    } finally {
      resetConnectorLocalAttachments()
      createObjectURL.mockRestore()
      revokeObjectURL.mockRestore()
    }
  })
})

describe("replies", () => {
  it("resolves a reply's parent from the loaded thread", () => {
    const parent = message({
      id: "m-parent",
      messageId: "500",
      text: "who owns this?",
    })
    const reply = message({ messageId: "501", replyToMessageId: "500" })
    const thread = [parent, reply]

    expect(connectorReplyParent(thread, reply.replyToMessageId)?.id).toBe(
      "m-parent"
    )
    // A parent outside the loaded pages is not an error; the reply still
    // renders, with a generic quote.
    expect(connectorReplyParent(thread, "404")).toBeUndefined()
    expect(connectorReplyParent(thread, "")).toBeUndefined()
  })

  it("quotes one clipped line, naming media when there is no text", () => {
    expect(
      connectorQuotePreview(message({ text: "first line\nsecond line" }))
    ).toBe("first line")
    const long = "x".repeat(200)
    const quoted = connectorQuotePreview(message({ text: long }))
    expect(quoted.length).toBeLessThan(long.length)
    expect(quoted.endsWith("…")).toBe(true)
    expect(
      connectorQuotePreview(
        message({
          text: "",
          attachments: [{ type: "image", name: "", url: "" }],
        })
      )
    ).toBe("Photo")
    expect(
      connectorQuotePreview(
        message({
          text: "",
          attachments: [{ type: "file", name: "deck.pdf", url: "" }],
        })
      )
    ).toBe("deck.pdf")
    expect(connectorQuotePreview(undefined)).toBe("Original message")
  })
})

describe("message actions", () => {
  it.each(["groupme", "GroupMe", " GROUPME "])(
    "offers supported %s actions within the edit window",
    (provider) => {
      expect(
        connectorMessageActions(
          message({
            messageId: "owned",
            isFromSelf: true,
            text: "Synthetic",
            sentAt: new Date().toISOString(),
          }),
          provider
        )
      ).toEqual({
        canReply: true,
        canReact: true,
        canEdit: true,
        canDelete: false,
        canDeleteForEveryone: true,
      })
    }
  )
  it("offers only what the platform will actually allow", () => {
    const mine = connectorMessageActions(
      message({ messageId: "500", isFromSelf: true, text: "mine" })
    )
    expect(mine).toEqual({
      canReply: true,
      canReact: true,
      canEdit: true,
      canDelete: true,
      canDeleteForEveryone: true,
    })

    const theirs = connectorMessageActions(
      message({ messageId: "500", isFromSelf: false, text: "theirs" })
    )
    // Editing someone else's message is not a thing; deleting your own copy is.
    expect(theirs.canEdit).toBe(false)
    expect(theirs.canDeleteForEveryone).toBe(false)
    expect(theirs.canDelete).toBe(true)

    // An attachment-only message of mine has no text to rewrite.
    expect(
      connectorMessageActions(
        message({ messageId: "500", isFromSelf: true, text: "" })
      ).canEdit
    ).toBe(false)

    // An optimistic bubble mid-send exists nowhere yet.
    const pending = connectorMessageActions(
      message({ messageId: "", isFromSelf: true, text: "sending" })
    )
    expect(pending).toEqual({
      canReply: false,
      canReact: false,
      canEdit: false,
      canDelete: false,
      canDeleteForEveryone: false,
    })
  })

  it("marks an edited message", () => {
    expect(connectorMessageWasEdited(message({ editedAt: "" }))).toBe(false)
    expect(
      connectorMessageWasEdited(message({ editedAt: "2026-09-03T10:00:00Z" }))
    ).toBe(true)
  })
})

describe("reactions", () => {
  it("puts mine first, then the popular ones, and drops empty buckets", () => {
    const pills = connectorVisibleReactions([
      { emoji: "😂", customEmojiId: "", count: 5, byMe: false },
      { emoji: "👍", customEmojiId: "", count: 1, byMe: true },
      { emoji: "💀", customEmojiId: "", count: 0, byMe: false },
      { emoji: "🔥", customEmojiId: "", count: 9, byMe: false },
    ])
    expect(pills.map((pill) => pill.emoji)).toEqual(["👍", "🔥", "😂"])
  })

  it.each([
    "groupme:emoji:6:0",
    "groupme:emoji:1:84",
    "groupme:emoji:1000000:4095",
    "groupme:emoji:1:53",
  ])(
    "uses a translated human fallback rather than pack numbers for %s",
    (customEmojiId) => {
      expect(
        connectorReactionLabel(
          { emoji: "", customEmojiId, count: 1, byMe: false },
          (key) => (key === "GroupMe emoji" ? "GroupMe-Emoji" : key)
        )
      ).toBe("GroupMe-Emoji")
    }
  )

  it.each(["42", "opaque-id"])(
    "does not expose the opaque %s custom emoji ID in its fallback label",
    (customEmojiId) => {
      expect(
        connectorReactionLabel({
          emoji: "",
          customEmojiId,
          count: 1,
          byMe: false,
        })
      ).toBe("⭐")
      expect(
        connectorReactionLabel({
          emoji: "🎉",
          customEmojiId: "",
          count: 1,
          byMe: false,
        })
      ).toBe("🎉")
    }
  )
})

describe("@mentions", () => {
  const participants: ConnectorParticipant[] = [
    {
      id: "1",
      name: "Maya Chen",
      username: "maya",
      isSelf: false,
      isBot: false,
    },
    { id: "2", name: "Brian White", username: "", isSelf: false, isBot: false },
    {
      id: "3",
      name: "Marcus Bot",
      username: "marcusbot",
      isSelf: false,
      isBot: true,
    },
    { id: "9", name: "Me", username: "me", isSelf: true, isBot: false },
  ]

  it("opens only on an @ that starts a word", () => {
    expect(connectorMentionQuery("hey @ma", 7)).toEqual({
      query: "ma",
      start: 4,
    })
    expect(connectorMentionQuery("@ma", 3)).toEqual({ query: "ma", start: 0 })
    // Mid-word: an email address must not become a mention picker.
    expect(connectorMentionQuery("mail me@example.com", 19)).toBeNull()
    // The token ends at whitespace.
    expect(connectorMentionQuery("hey @maya thanks", 16)).toBeNull()
    expect(connectorMentionQuery("no mention here", 15)).toBeNull()
    // The caret behind the @ is not inside the token.
    expect(connectorMentionQuery("hey @maya", 3)).toBeNull()
  })

  it("ranks prefix matches first and hides self until asked for", () => {
    const all = filterConnectorParticipants(participants, "")
    expect(all.some((p) => p.isSelf)).toBe(false)

    const byName = filterConnectorParticipants(participants, "ma")
    expect(byName[0]?.name).toBe("Maya Chen")
    expect(byName.map((p) => p.id)).toContain("3")

    // An interior match still shows, just after the prefix ones.
    const interior = filterConnectorParticipants(participants, "white")
    expect(interior.map((p) => p.id)).toEqual(["2"])

    expect(
      filterConnectorParticipants(participants, "me").some((p) => p.isSelf)
    ).toBe(true)
    expect(filterConnectorParticipants(participants, "nobody")).toEqual([])
  })

  it("inserts a handle when there is one, and a name when there is not", () => {
    const withHandle = applyConnectorMention(
      "hey @ma",
      { query: "ma", start: 4 },
      participants[0]
    )
    expect(withHandle.draft).toBe("hey @maya ")
    expect(withHandle.caret).toBe(withHandle.draft.length)
    expect(withHandle.mention).toEqual({ userId: "1", label: "@maya" })

    // No username: the display name is the mention, and the send links it by id.
    const byName = applyConnectorMention(
      "hey @br",
      { query: "br", start: 4 },
      participants[1]
    )
    expect(byName.draft).toBe("hey Brian White ")
    expect(byName.mention).toEqual({ userId: "2", label: "Brian White" })
  })

  it("keeps the text after the caret when completing mid-message", () => {
    const inserted = applyConnectorMention(
      "hey @ma can you look",
      { query: "ma", start: 4 },
      participants[0]
    )
    expect(inserted.draft).toBe("hey @maya can you look")
    expect(inserted.draft.slice(inserted.caret)).toBe("can you look")
  })

  it("drops mentions the user deleted before sending", () => {
    const tracked: ConnectorMention[] = [
      { userId: "1", label: "@maya" },
      { userId: "2", label: "Brian White" },
    ]
    expect(activeConnectorMentions("@maya and Brian White", tracked)).toEqual(
      tracked
    )
    // The user rewrote the second mention away.
    expect(activeConnectorMentions("@maya only", tracked)).toEqual([tracked[0]])
    expect(activeConnectorMentions("nobody at all", tracked)).toEqual([])
  })

  it("matches repeated mentions of the same person once each", () => {
    const tracked: ConnectorMention[] = [
      { userId: "1", label: "@maya" },
      { userId: "1", label: "@maya" },
    ]
    expect(activeConnectorMentions("@maya @maya", tracked)).toHaveLength(2)
    // Only one survives if only one is still in the text.
    expect(activeConnectorMentions("@maya once", tracked)).toHaveLength(1)
  })
})

it("allows GroupMe DM sending through the same connection and rollout gates", () => {
  expect(
    connectorComposerState({
      connectorsEnabled: true,
      sendEnabled: true,
      provider: "groupme",
      threadKind: "dm",
      connection: {
        capabilities: { canSend: true, sendMode: "user", sendHint: "" },
      },
    })
  ).toMatchObject({ enabled: true })
})

it("limits GroupMe edits to owned text within fifteen minutes", () => {
  const now = Date.parse("2026-10-23T12:00:00Z")
  const owned = message({
    messageId: "owned",
    isFromSelf: true,
    text: "Synthetic",
    sentAt: "2026-10-23T11:45:00Z",
  })
  expect(connectorMessageActions(owned, "groupme", now).canEdit).toBe(false)
  expect(
    connectorMessageActions(
      { ...owned, sentAt: "2026-10-23T11:45:01Z" },
      "groupme",
      now
    ).canEdit
  ).toBe(true)
  expect(
    connectorMessageActions(
      { ...owned, sentAt: "2026-10-23T12:01:00Z" },
      "groupme",
      now
    ).canEdit
  ).toBe(false)
  expect(
    connectorMessageActions({ ...owned, isFromSelf: false }, "groupme", now)
      .canDeleteForEveryone
  ).toBe(false)
  expect(
    connectorMessageActions(
      { ...owned, sentAt: "2026-10-23T11:59:00Z" },
      "groupme",
      now,
      "dm"
    ).canEdit
  ).toBe(false)
  expect(
    connectorMessageActions(
      { ...owned, sentAt: "2026-10-23T11:59:00Z" },
      "groupme",
      now,
      "group"
    ).canEdit
  ).toBe(true)
})

it("enables full reply, reaction, edit, and delete actions for local Discord messages only", () => {
  const selfDiscord = message({
    messageId: "desktop-local:discord:12345:message:999",
    isFromSelf: true,
    text: "hello",
  })
  const peerDiscord = message({
    messageId: "desktop-local:discord:12345:message:998",
    isFromSelf: false,
    text: "hi there",
  })
  const localTelegram = message({
    messageId: "desktop-local:telegram:12345:message:997",
    isFromSelf: true,
    text: "telegram local",
  })

  expect(connectorMessageActions(selfDiscord, "discord")).toEqual({
    canReply: true,
    canReact: true,
    canEdit: true,
    canDelete: false,
    canDeleteForEveryone: true,
  })
  // Local Discord messages remain editable well past 15 minutes.
  expect(
    connectorMessageActions(
      { ...selfDiscord, sentAt: "2026-08-29T10:00:00Z" },
      "discord",
      Date.parse("2026-08-29T18:00:00Z")
    ).canEdit
  ).toBe(true)
  expect(connectorMessageActions(peerDiscord, "discord")).toEqual({
    canReply: true,
    canReact: true,
    canEdit: false,
    canDelete: false,
    canDeleteForEveryone: false,
  })
  expect(connectorMessageActions(localTelegram, "telegram")).toEqual({
    canReply: false,
    canReact: false,
    canEdit: false,
    canDelete: false,
    canDeleteForEveryone: false,
  })
})
