import { createRoot, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChannelEvent } from "@/types/desktopChannels"
import {
  connectorMessageAttachments,
  resetConnectorLocalAttachments,
} from "@/lib/connectorChat"

const mocks = vi.hoisted(() => ({
  channelMessages: vi.fn(),
  channelSend: vi.fn(),
  channelAck: vi.fn().mockResolvedValue({ ok: true }),
  channelEmojis: vi.fn().mockResolvedValue([]),
  toastError: vi.fn(),
  listeners: new Set<(event: ChannelEvent) => void>(),
  authUser: { uid: "user-1" } as { uid: string } | null,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.authUser }),
}))

vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.toastError, success: vi.fn() },
}))

import {
  clearLocalSelection,
  setChannels,
  setLocalSelection,
} from "./local-chat-state"
import type { ConnectorMessage } from "@/api/connectors"
import { localSessionID } from "./local-chat-model"
import {
  dedupeAndSortMessages,
  useLocalConnectorMessages,
} from "./local-chat-transport"

async function flushMicrotasks(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve()
  }
}

describe("useLocalConnectorMessages multi-account attachment delivery", () => {
  beforeEach(() => {
    mocks.listeners.clear()
    mocks.channelMessages.mockReset().mockResolvedValue([])
    mocks.channelSend.mockReset()
    mocks.channelAck.mockReset().mockResolvedValue({ ok: true })
    mocks.channelEmojis.mockReset().mockResolvedValue([])
    mocks.toastError.mockReset()
    resetConnectorLocalAttachments()
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      channels: {
        channelStatus: vi.fn(),
        channelConversations: vi.fn(),
        channelMessages: mocks.channelMessages,
        channelSend: mocks.channelSend,
        channelAck: mocks.channelAck,
        channelEmojis: mocks.channelEmojis,
        channelLogin: vi.fn(),
        channelCancelLogin: vi.fn(),
        channelLogout: vi.fn(),
        messagesSettings: vi.fn(),
        createPacket: vi.fn(),
        onChannelEvent: (listener: (event: ChannelEvent) => void) => {
          mocks.listeners.add(listener)
          return () => mocks.listeners.delete(listener)
        },
      },
    }
    setChannels({
      discord: {
        status: {
          connected: true,
          accounts: [
            {
              accountId: "acct-a",
              connected: true,
              user: { id: "acct-a", displayName: "Alpha" },
            },
            {
              accountId: "acct-b",
              connected: true,
              user: { id: "acct-b", displayName: "Beta" },
            },
          ],
        },
        rows: [],
      },
    })
  })

  afterEach(() => {
    mocks.authUser = { uid: "user-1" }
    clearLocalSelection()
    setChannels({})
    resetConnectorLocalAttachments()
  })

  it("does not render a Google Messages draft as a sent bubble", async () => {
    const accountId = "gm-web-123"
    setChannels({
      googlemessages: {
        status: {
          connected: true,
          pairingMethod: "web",
          user: { id: accountId },
        },
        rows: [],
      },
    })
    setLocalSelection({
      service: "googlemessages",
      conversation: {
        id: "101",
        accountId,
        title: "Test",
        kind: "direct",
        pairingMethod: "web",
      },
    })
    flush()
    const sessionId = localSessionID("googlemessages", "101", accountId)
    let reject!: (err: Error) => void
    mocks.channelSend.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail
        })
    )
    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })
    try {
      await flushMicrotasks()
      thread.send("test")
      await flushMicrotasks()
      expect(mocks.channelSend).toHaveBeenCalledTimes(1)
      expect(thread.isSending()).toBe(true)
      expect(thread.messages()).toHaveLength(0)
      reject(new Error("cancelled"))
      await flushMicrotasks(10)
      expect(thread.messages()).toHaveLength(0)
      expect(thread.isSending()).toBe(false)
    } finally {
      dispose()
    }
  })
  it("shows optimistic attachment preview, reconciles canonical receipt without duplicates, and ignores other account events", async () => {
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "chan-shared",
        accountId: "acct-a",
        title: "general",
        kind: "channel",
        guildId: "guild-1",
      },
    })
    flush()
    const sessionId = localSessionID("discord", "chan-shared", "acct-a")
    let resolveSend!: (value: unknown) => void
    mocks.channelSend.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve
        })
    )
    const onSendSuccess = vi.fn()

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId, { onSendSuccess })
    })

    try {
      await flushMicrotasks()
      expect(mocks.channelMessages).toHaveBeenCalledWith(
        "discord",
        "chan-shared",
        50,
        undefined,
        "acct-a"
      )

      // Event from acct-b in the same channelId must be ignored.
      for (const listener of mocks.listeners) {
        listener({
          service: "discord",
          event: "message.created",
          accountId: "acct-b",
          data: {
            id: "msg-from-b",
            accountId: "acct-b",
            channelId: "chan-shared",
            content: "leak from beta",
            timestamp: "2026-11-29T12:00:00Z",
          },
        })
      }
      expect(thread.messages()).toHaveLength(0)

      // Send an attachment-only message from acct-a.
      const img = new File(["PNGDATA"], "shot.png", { type: "image/png" })
      thread.send("", {
        files: [img],
        retryActionId: "act-1",
      })
      flush()
      expect(thread.isSending()).toBe(true)
      expect(thread.messages()).toHaveLength(1)
      expect(thread.messages()[0].id).toBe("optimistic:act-1")
      expect(thread.messages()[0].clientActionId).toBe("act-1")
      expect(thread.messages()[0].attachments[0].name).toBe("shot.png")

      // Wait for file.arrayBuffer() to resolve and invoke channelSend.
      await flushMicrotasks(6)
      expect(mocks.channelSend).toHaveBeenCalledTimes(1)

      // Realtime message.created arrives with matching nonce before receipt settles.
      const canonical = {
        id: "real-msg-1",
        accountId: "acct-a",
        channelId: "chan-shared",
        content: "",
        nonce: "act-1",
        timestamp: "2026-11-29T12:00:05Z",
        author: { id: "acct-a", displayName: "Alpha", isSelf: true },
        attachments: [
          {
            id: "att-1",
            filename: "shot.png",
            contentType: "image/png",
            size: 7,
            url: "https://cdn.discordapp.com/attachments/chan-shared/att-1/shot.png",
          },
        ],
      }
      mocks.channelMessages.mockResolvedValue([canonical])
      for (const listener of mocks.listeners) {
        listener({
          service: "discord",
          event: "message.created",
          accountId: "acct-a",
          data: canonical,
        })
      }
      flush()
      expect(thread.messages()).toHaveLength(1)
      expect(thread.messages()[0].messageId).toContain(":message:real-msg-1")

      // Resolve channelSend with the receipt; still exactly one message row.
      resolveSend(canonical)
      await flushMicrotasks(10)
      flush()
      expect(onSendSuccess).toHaveBeenCalledTimes(1)
      expect(thread.isSending()).toBe(false)
      expect(thread.messages()).toHaveLength(1)
      expect(mocks.channelSend.mock.calls[0][5]).toBe("acct-a")

      // Realtime message.updated unfurls an embed image without dropping existing file attachments.
      for (const listener of mocks.listeners) {
        listener({
          service: "discord",
          event: "message.updated",
          accountId: "acct-a",
          data: {
            id: "real-msg-1",
            accountId: "acct-a",
            channelId: "chan-shared",
            embeds: [
              {
                title: "Preview",
                imageUrl: "https://cdn.discordapp.com/embeds/preview.png",
              },
            ],
          },
        })
      }
      flush()
      expect(thread.messages()[0].attachments).toHaveLength(2)
      expect(
        thread.messages()[0].attachments.some((a) => a.name === "shot.png")
      ).toBe(true)
      expect(
        thread.messages()[0].attachments.some((a) => a.name === "Preview")
      ).toBe(true)
    } finally {
      dispose()
    }
  })

  it("rolls back optimistic row and forgets local attachment previews on send error", async () => {
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "chan-err",
        accountId: "acct-b",
        title: "alerts",
        kind: "channel",
      },
    })
    flush()
    const sessionId = localSessionID("discord", "chan-err", "acct-b")
    mocks.channelSend.mockRejectedValue(
      new Error("Discord rejected this file because it is too large.")
    )
    const onSendError = vi.fn()

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId, { onSendError })
    })

    try {
      await flushMicrotasks()
      const doc = new File(["PDF"], "large.pdf", { type: "application/pdf" })
      thread.send("here it is", {
        files: [doc],
        retryActionId: "act-fail",
      })
      await flushMicrotasks(10)

      expect(thread.messages()).toHaveLength(0)
      expect(thread.isSending()).toBe(false)
      expect(onSendError).toHaveBeenCalledTimes(1)
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Discord rejected this file because it is too large."
      )
      // Local blob preview must have been cleaned up.
      expect(
        connectorMessageAttachments({
          clientActionId: "act-fail",
          attachments: [],
        })
      ).toEqual([])
    } finally {
      dispose()
    }
  })

  it("deduplicates an in-flight optimistic send when refresh returns the canonical REST message without nonce", async () => {
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "chan-dedupe",
        accountId: "acct-a",
        title: "general",
        kind: "channel",
      },
    })
    flush()
    const sessionId = localSessionID("discord", "chan-dedupe", "acct-a")
    let resolveSend!: (value: unknown) => void
    mocks.channelSend.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve
        })
    )

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks()
      const file = new File(["DATA"], "spec.pdf", { type: "application/pdf" })
      thread.send("check this", {
        files: [file],
        retryActionId: "act-rest",
      })
      flush()
      await flushMicrotasks(6)
      expect(thread.messages()).toHaveLength(1)

      // REST page already has the delivered message, with no nonce/clientActionId,
      // even after a slow 150s upload (within the 180s upload timeout).
      mocks.channelMessages.mockResolvedValue([
        {
          id: "rest-msg-1",
          accountId: "acct-a",
          channelId: "chan-dedupe",
          content: "check this",
          timestamp: new Date(Date.now() + 150_000).toISOString(),
          author: { id: "acct-a", displayName: "Alpha", isSelf: true },
          attachments: [
            {
              id: "att-rest",
              filename: "spec.pdf",
              contentType: "application/pdf",
              url: "https://cdn.discordapp.com/attachments/chan-dedupe/att-rest/spec.pdf",
            },
          ],
        },
      ])
      await thread.refresh()
      flush()
      expect(thread.messages()).toHaveLength(1)
      expect(thread.messages()[0].messageId).toContain(":message:rest-msg-1")

      resolveSend({ id: "rest-msg-1" })
      await flushMicrotasks(6)
    } finally {
      dispose()
    }
  })

  it("deduplicates a text-only optimistic send when REST returns a canonical row with an unfurled embed image", async () => {
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "chan-unfurl",
        accountId: "acct-a",
        title: "links",
        kind: "channel",
      },
    })
    flush()
    const sessionId = localSessionID("discord", "chan-unfurl", "acct-a")
    let resolveSend!: (value: unknown) => void
    mocks.channelSend.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve
        })
    )

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks()
      thread.send("https://example.com/chart", { retryActionId: "act-unfurl" })
      flush()
      await flushMicrotasks(6)
      expect(thread.messages()).toHaveLength(1)

      mocks.channelMessages.mockResolvedValue([
        {
          id: "rest-unfurl-1",
          accountId: "acct-a",
          channelId: "chan-unfurl",
          content: "https://example.com/chart",
          timestamp: new Date().toISOString(),
          author: { id: "acct-a", displayName: "Alpha", isSelf: true },
          embeds: [
            {
              title: "Quarterly Chart",
              description: "Q4 numbers",
              imageUrl: "https://cdn.discordapp.com/attachments/c/1/thumb.png",
            },
          ],
        },
      ])
      await thread.refresh()
      flush()
      expect(thread.messages()).toHaveLength(1)
      expect(thread.messages()[0].messageId).toContain(":message:rest-unfurl-1")
      expect(thread.messages()[0].attachments).toHaveLength(1)

      resolveSend({ id: "rest-unfurl-1" })
      await flushMicrotasks(6)
    } finally {
      dispose()
    }
  })

  it("consumes each canonical REST row at most once when two identical optimistic rows exist", () => {
    const now = new Date().toISOString()
    const makeOptimistic = (actionId: string): ConnectorMessage => ({
      id: `optimistic:${actionId}`,
      messageId: "",
      clientActionId: actionId,
      senderId: "acct-a",
      senderName: "You",
      senderAvatarUrl: "",
      text: "ping",
      sentAt: now,
      editedAt: "",
      replyToMessageId: "",
      reactions: [],
      isFromSelf: true,
      attachments: [],
    })
    const canonical: ConnectorMessage = {
      id: "local:discord:acct-a:chan-dup-opt:message:rest-ping-1",
      messageId: "local:discord:acct-a:chan-dup-opt:message:rest-ping-1",
      clientActionId: "",
      senderId: "acct-a",
      senderName: "Alpha",
      senderAvatarUrl: "",
      text: "ping",
      sentAt: now,
      editedAt: "",
      replyToMessageId: "",
      reactions: [],
      isFromSelf: true,
      attachments: [],
    }

    const deduped = dedupeAndSortMessages([
      canonical,
      makeOptimistic("act-dup-1"),
      makeOptimistic("act-dup-2"),
    ])

    // First optimistic row reconciled with rest-ping-1; second optimistic row stays visible.
    expect(deduped).toHaveLength(2)
    expect(
      deduped.some((m) => m.messageId.includes(":message:rest-ping-1"))
    ).toBe(true)
    expect(deduped.some((m) => m.id === "optimistic:act-dup-2")).toBe(true)
  })

  it("keeps the optimistic row when a non-LocalMessage receipt is followed by a failed refresh", async () => {
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "chan-non-msg-receipt",
        accountId: "acct-a",
        title: "general",
        kind: "channel",
      },
    })
    flush()
    const sessionId = localSessionID(
      "discord",
      "chan-non-msg-receipt",
      "acct-a"
    )
    mocks.channelMessages
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("temporary offline"))
    mocks.channelSend.mockResolvedValue({ ok: true })

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks()
      thread.send("still here", { retryActionId: "act-keep-opt" })
      flush()
      await flushMicrotasks(10)
      flush()

      expect(thread.messages()).toHaveLength(1)
      expect(thread.messages()[0].id).toBe("optimistic:act-keep-opt")
      expect(thread.messages()[0].text).toBe("still here")
    } finally {
      dispose()
    }
  })

  it("reconciles a nonce-less canonical REST row timestamped 30 seconds earlier due to clock skew", async () => {
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "chan-clock-skew",
        accountId: "acct-a",
        title: "general",
        kind: "channel",
      },
    })
    flush()
    const sessionId = localSessionID("discord", "chan-clock-skew", "acct-a")
    let resolveSend!: (value: unknown) => void
    mocks.channelSend.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve
        })
    )

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks()
      thread.send("skewed clock", { retryActionId: "act-skew" })
      flush()
      await flushMicrotasks(6)
      expect(thread.messages()).toHaveLength(1)

      const skewedEarlier = new Date(Date.now() - 30_000).toISOString()
      mocks.channelMessages.mockResolvedValue([
        {
          id: "rest-skew-1",
          accountId: "acct-a",
          channelId: "chan-clock-skew",
          content: "skewed clock",
          timestamp: skewedEarlier,
          author: { id: "acct-a", displayName: "Alpha", isSelf: true },
        },
      ])
      await thread.refresh()
      flush()

      expect(thread.messages()).toHaveLength(1)
      expect(thread.messages()[0].messageId).toContain(":message:rest-skew-1")

      resolveSend({ id: "rest-skew-1" })
      await flushMicrotasks(6)
    } finally {
      dispose()
    }
  })

  it("allows local Google Messages sending in no-sign-in / local-only Desktop mode", async () => {
    mocks.authUser = null
    setChannels({
      googlemessages: {
        status: {
          connected: true,
          accounts: [
            {
              accountId: "gm-pixel-1",
              connected: true,
              user: { id: "gm-pixel-1", displayName: "Pixel 9" },
            },
          ],
        },
        rows: [],
      },
    })
    setLocalSelection({
      service: "googlemessages",
      conversation: {
        id: "conv-sms-1",
        title: "Mom",
        kind: "direct",
      },
    })
    flush()
    const sessionId = localSessionID("googlemessages", "conv-sms-1")
    const canonical = {
      id: "gm-msg-100",
      channelId: "conv-sms-1",
      content: "On my way!",
      timestamp: new Date().toISOString(),
      author: { id: "self", displayName: "You", isSelf: true },
      attachments: [],
    }
    mocks.channelSend.mockResolvedValue(canonical)
    mocks.channelMessages
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([canonical])

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks()
      thread.send("On my way!", { retryActionId: "act-local-gm-1" })
      flush()
      await flushMicrotasks(10)
      flush()

      expect(mocks.channelSend).toHaveBeenCalledTimes(1)
      expect(mocks.channelSend.mock.calls[0][0]).toBe("googlemessages")
      expect(mocks.channelSend.mock.calls[0][1]).toBe("conv-sms-1")
      expect(mocks.channelSend.mock.calls[0][2]).toBe("On my way!")
      expect(thread.messages()).toHaveLength(1)
      expect(thread.messages()[0].text).toBe("On my way!")
    } finally {
      dispose()
    }
  })

  it("enables scroll-up pagination (hasMore and fetchOlder) for local Google Messages", async () => {
    setChannels({
      googlemessages: {
        status: {
          connected: true,
          accounts: [
            {
              accountId: "gm-pixel-1",
              connected: true,
              user: { id: "gm-pixel-1", displayName: "Pixel 9" },
            },
          ],
        },
        rows: [],
      },
    })
    setLocalSelection({
      service: "googlemessages",
      conversation: {
        id: "conv-sms-hist",
        accountId: "gm-pixel-1",
        title: "Alex",
        kind: "direct",
      },
    })
    flush()
    const sessionId = localSessionID(
      "googlemessages",
      "conv-sms-hist",
      "gm-pixel-1"
    )
    const firstPage = Array.from({ length: 50 }, (_, idx) => ({
      id: `gm-new-${idx}`,
      channelId: "conv-sms-hist",
      content: `Msg ${idx}`,
      timestamp: new Date(
        Date.parse("2026-12-02T10:00:00.000Z") + idx * 1000
      ).toISOString(),
      author: { id: "+1555", displayName: "Alex", isSelf: false },
      attachments: [],
    }))
    const olderPage = [
      {
        id: "gm-old-1",
        channelId: "conv-sms-hist",
        content: "Earlier message",
        timestamp: "2026-12-02T09:00:00.000Z",
        author: { id: "+1555", displayName: "Alex", isSelf: false },
        attachments: [],
      },
    ]
    mocks.channelMessages
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(olderPage)

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks(6)
      flush()
      expect(thread.hasMore()).toBe(true)
      await thread.fetchOlder()
      flush()
      expect(mocks.channelMessages).toHaveBeenLastCalledWith(
        "googlemessages",
        "conv-sms-hist",
        50,
        "gm-new-0",
        "gm-pixel-1"
      )
      expect(thread.messages()).toHaveLength(51)
      expect(thread.messages()[0].text).toBe("Earlier message")
      expect(thread.hasMore()).toBe(false)
    } finally {
      dispose()
    }
  })

  it("keeps hasMore true on short Google Messages pages when oldest row reports hasMoreOlder=true", async () => {
    setChannels({
      googlemessages: {
        status: {
          connected: true,
          accounts: [
            {
              accountId: "gm-pixel-1",
              connected: true,
              user: { id: "gm-pixel-1", displayName: "Pixel 9" },
            },
          ],
        },
        rows: [],
      },
    })
    setLocalSelection({
      service: "googlemessages",
      conversation: {
        id: "conv-sms-short",
        accountId: "gm-pixel-1",
        title: "Sam",
        kind: "direct",
      },
    })
    flush()
    const sessionId = localSessionID(
      "googlemessages",
      "conv-sms-short",
      "gm-pixel-1"
    )
    mocks.channelMessages
      .mockResolvedValueOnce([
        {
          id: "gm-short-2",
          channelId: "conv-sms-short",
          content: "Recent",
          timestamp: "2026-12-02T10:00:00.000Z",
          hasMoreOlder: true,
          author: { id: "+1555", displayName: "Sam", isSelf: false },
          attachments: [],
        },
      ])
      .mockResolvedValueOnce([
        {
          id: "gm-short-1",
          channelId: "conv-sms-short",
          content: "Older",
          timestamp: "2026-12-02T09:00:00.000Z",
          hasMoreOlder: false,
          author: { id: "+1555", displayName: "Sam", isSelf: false },
          attachments: [],
        },
      ])

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks(6)
      flush()
      expect(thread.hasMore()).toBe(true)
      await thread.fetchOlder()
      flush()
      expect(thread.messages()).toHaveLength(2)
      expect(thread.hasMore()).toBe(false)
    } finally {
      dispose()
    }
  })

  it("immediately displays cross-device echoed messages with attachments and deduplicates gateway repeats", async () => {
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "chan-sync-1",
        accountId: "acct-a",
        title: "Alex",
        kind: "direct",
      },
    })
    flush()
    const sessionId = localSessionID("discord", "chan-sync-1", "acct-a")
    mocks.channelMessages.mockResolvedValue([])

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks()
      expect(thread.messages()).toHaveLength(0)

      const relayedEvent: ChannelEvent = {
        service: "discord",
        event: "message.created",
        accountId: "acct-a",
        data: {
          id: "msg-from-mobile-1",
          accountId: "acct-a",
          channelId: "chan-sync-1",
          content: "sent from mobile",
          timestamp: "2026-12-02T12:15:00Z",
          author: { id: "acct-a", displayName: "Alpha", isSelf: true },
          attachments: [
            {
              id: "att-mobile-1",
              filename: "pic.png",
              contentType: "image/png",
              size: 1234,
              url: "https://cdn.discordapp.com/attachments/chan-sync-1/att-mobile-1/pic.png",
            },
          ],
        },
      }
      // First arrival from ChannelRelay immediate echo.
      for (const listener of mocks.listeners) listener(relayedEvent)
      flush()
      expect(thread.messages()).toHaveLength(1)
      expect(thread.messages()[0].text).toBe("sent from mobile")
      expect(thread.messages()[0].isFromSelf).toBe(true)
      expect(thread.messages()[0].attachments).toHaveLength(1)
      expect(thread.messages()[0].attachments[0].type).toBe("image")
      expect(thread.messages()[0].attachments[0].name).toBe("pic.png")

      // Duplicate arrival later from Discord Gateway must not duplicate the row.
      for (const listener of mocks.listeners) listener(relayedEvent)
      flush()
      expect(thread.messages()).toHaveLength(1)

      // Duplicate self reaction removal must not double-decrement reaction counts.
      for (const listener of mocks.listeners) {
        listener({
          service: "discord",
          event: "message.reaction.added",
          accountId: "acct-a",
          data: {
            accountId: "acct-a",
            channelId: "chan-sync-1",
            messageId: "msg-from-mobile-1",
            emoji: "🔥",
            isSelf: false,
          },
        })
        listener({
          service: "discord",
          event: "message.reaction.added",
          accountId: "acct-a",
          data: {
            accountId: "acct-a",
            channelId: "chan-sync-1",
            messageId: "msg-from-mobile-1",
            emoji: "🔥",
            isSelf: true,
          },
        })
      }
      flush()
      expect(thread.messages()[0].reactions).toEqual([
        { emoji: "🔥", customEmojiId: "", count: 2, byMe: true },
      ])

      const removeEvent: ChannelEvent = {
        service: "discord",
        event: "message.reaction.removed",
        accountId: "acct-a",
        data: {
          accountId: "acct-a",
          channelId: "chan-sync-1",
          messageId: "msg-from-mobile-1",
          emoji: "🔥",
          isSelf: true,
        },
      }
      for (const listener of mocks.listeners) listener(removeEvent)
      for (const listener of mocks.listeners) listener(removeEvent)
      flush()
      expect(thread.messages()[0].reactions).toEqual([
        { emoji: "🔥", customEmojiId: "", count: 1, byMe: false },
      ])

      // Returning focus to Ditto Desktop triggers a catch-up refresh.
      const callsBeforeFocus = mocks.channelMessages.mock.calls.length
      window.dispatchEvent(new Event("focus"))
      await flushMicrotasks()
      expect(mocks.channelMessages.mock.calls.length).toBeGreaterThan(
        callsBeforeFocus
      )
    } finally {
      dispose()
    }
  })

  it("refreshes messages and hasMore when channel.synced arrives for local Google Messages", async () => {
    vi.useFakeTimers()
    setChannels({
      googlemessages: {
        status: {
          connected: true,
          accounts: [
            {
              accountId: "gm-pixel-1",
              connected: true,
              user: { id: "gm-pixel-1", displayName: "Pixel 9" },
            },
          ],
        },
        rows: [],
      },
    })
    setLocalSelection({
      service: "googlemessages",
      conversation: {
        id: "conv-omar",
        accountId: "gm-pixel-1",
        title: "Omar",
        kind: "direct",
      },
    })
    flush()
    const sessionId = localSessionID(
      "googlemessages",
      "conv-omar",
      "gm-pixel-1"
    )
    mocks.channelMessages
      .mockResolvedValueOnce([
        {
          id: "gm-1",
          channelId: "conv-omar",
          content: "Cached message",
          timestamp: "2026-12-04T12:09:00.000Z",
          hasMoreOlder: false,
          author: { id: "+1555", displayName: "Omar", isSelf: false },
          attachments: [],
        },
      ])
      .mockResolvedValueOnce([
        {
          id: "gm-1",
          channelId: "conv-omar",
          content: "Cached message",
          timestamp: "2026-12-04T12:09:00.000Z",
          hasMoreOlder: true,
          author: { id: "+1555", displayName: "Omar", isSelf: false },
          attachments: [],
        },
        {
          id: "gm-2",
          channelId: "conv-omar",
          content: "Freshly synced message",
          timestamp: "2026-12-05T01:32:00.000Z",
          author: { id: "+1555", displayName: "Omar", isSelf: false },
          attachments: [],
        },
      ])

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks(6)
      flush()
      expect(thread.isPending()).toBe(false)
      expect(thread.messages().map((m) => m.text)).toEqual(["Cached message"])
      expect(thread.hasMore()).toBe(false)

      for (const listener of mocks.listeners) {
        listener({
          service: "googlemessages",
          event: "channel.synced",
          accountId: "gm-pixel-1",
          data: {
            channelId: "conv-omar",
            accountId: "gm-pixel-1",
          },
        })
      }
      await vi.advanceTimersByTimeAsync(60)
      await flushMicrotasks(6)
      flush()

      expect(thread.messages().map((m) => m.text)).toEqual([
        "Cached message",
        "Freshly synced message",
      ])
      expect(thread.hasMore()).toBe(true)
    } finally {
      dispose()
      vi.useRealTimers()
    }
  })

  it("recomputes hasMore on channel.synced even when the transcript holds more than one page", async () => {
    vi.useFakeTimers()
    setChannels({
      googlemessages: {
        status: {
          connected: true,
          accounts: [
            {
              accountId: "gm-pixel-1",
              connected: true,
              user: { id: "gm-pixel-1", displayName: "Pixel 9" },
            },
          ],
        },
        rows: [],
      },
    })
    setLocalSelection({
      service: "googlemessages",
      conversation: {
        id: "conv-paged",
        accountId: "gm-pixel-1",
        title: "Omar",
        kind: "direct",
      },
    })
    flush()
    const sessionId = localSessionID(
      "googlemessages",
      "conv-paged",
      "gm-pixel-1"
    )
    const makeRow = (n: number, hasMoreOlder?: boolean) => ({
      id: `gm-${String(n).padStart(3, "0")}`,
      channelId: "conv-paged",
      content: `Message ${n}`,
      timestamp: new Date(
        Date.UTC(2026, 11, 4, 12, Math.floor(n / 60), n % 60)
      ).toISOString(),
      ...(typeof hasMoreOlder === "boolean" ? { hasMoreOlder } : {}),
      author: { id: "+1555", displayName: "Omar", isSelf: false },
      attachments: [],
    })
    const latestInitial = Array.from({ length: 50 }, (_, i) =>
      makeRow(51 + i, i === 0 ? true : undefined)
    )
    const olderPage = [makeRow(50, false)]
    const latestAfterSync = Array.from({ length: 50 }, (_, i) =>
      makeRow(51 + i, i === 0 ? true : undefined)
    )
    const newlyAvailableOlder = [makeRow(49, false)]
    mocks.channelMessages
      .mockResolvedValueOnce(latestInitial)
      .mockResolvedValueOnce(olderPage)
      .mockResolvedValueOnce(latestAfterSync)
      .mockResolvedValueOnce(newlyAvailableOlder)

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks(6)
      flush()
      expect(thread.messages()).toHaveLength(50)
      expect(thread.hasMore()).toBe(true)

      await thread.fetchOlder()
      await flushMicrotasks(6)
      flush()
      expect(thread.messages()).toHaveLength(51)
      expect(thread.hasMore()).toBe(false)

      for (const listener of mocks.listeners) {
        listener({
          service: "googlemessages",
          event: "channel.synced",
          accountId: "gm-pixel-1",
          data: {
            channelId: "conv-paged",
            accountId: "gm-pixel-1",
          },
        })
      }
      await vi.advanceTimersByTimeAsync(60)
      await flushMicrotasks(6)
      flush()

      expect(thread.messages()).toHaveLength(51)
      expect(thread.hasMore()).toBe(true)

      await thread.fetchOlder()
      await flushMicrotasks(6)
      flush()
      expect(thread.messages()).toHaveLength(52)
      expect(thread.messages()[0].text).toBe("Message 49")
    } finally {
      dispose()
      vi.useRealTimers()
    }
  })

  it("defers queued refreshes while fetchOlder is in flight and preserves a short older page", async () => {
    setChannels({
      googlemessages: {
        status: {
          connected: true,
          accounts: [
            {
              accountId: "gm-pixel-1",
              connected: true,
              user: { id: "gm-pixel-1", displayName: "Pixel 9" },
            },
          ],
        },
        rows: [],
      },
    })
    setLocalSelection({
      service: "googlemessages",
      conversation: {
        id: "conv-short-page",
        accountId: "gm-pixel-1",
        title: "Omar",
        kind: "direct",
      },
    })
    flush()
    const sessionId = localSessionID(
      "googlemessages",
      "conv-short-page",
      "gm-pixel-1"
    )
    const latestPage = [
      {
        id: "gm-3",
        channelId: "conv-short-page",
        content: "Third",
        timestamp: "2026-12-05T01:03:00.000Z",
        hasMoreOlder: true,
        author: { id: "+1555", displayName: "Omar", isSelf: false },
        attachments: [],
      },
      {
        id: "gm-4",
        channelId: "conv-short-page",
        content: "Fourth",
        timestamp: "2026-12-05T01:04:00.000Z",
        author: { id: "+1555", displayName: "Omar", isSelf: false },
        attachments: [],
      },
    ]
    const olderPage = [
      {
        id: "gm-1",
        channelId: "conv-short-page",
        content: "First",
        timestamp: "2026-12-05T01:01:00.000Z",
        hasMoreOlder: false,
        author: { id: "+1555", displayName: "Omar", isSelf: false },
        attachments: [],
      },
      {
        id: "gm-2",
        channelId: "conv-short-page",
        content: "Second",
        timestamp: "2026-12-05T01:02:00.000Z",
        author: { id: "+1555", displayName: "Omar", isSelf: false },
        attachments: [],
      },
    ]
    const latestWithFifth = [
      ...latestPage,
      {
        id: "gm-5",
        channelId: "conv-short-page",
        content: "Fifth",
        timestamp: "2026-12-05T01:05:00.000Z",
        author: { id: "+1555", displayName: "Omar", isSelf: false },
        attachments: [],
      },
    ]

    let resolveOlder!: (rows: typeof olderPage) => void
    mocks.channelMessages
      .mockResolvedValueOnce(latestPage)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOlder = resolve
          })
      )
      .mockResolvedValueOnce(latestWithFifth)

    let dispose!: () => void
    let thread!: ReturnType<typeof useLocalConnectorMessages>
    createRoot((d) => {
      dispose = d
      thread = useLocalConnectorMessages(() => sessionId)
    })

    try {
      await flushMicrotasks(6)
      flush()
      expect(thread.messages().map((m) => m.text)).toEqual(["Third", "Fourth"])

      const olderPromise = thread.fetchOlder()
      flush()
      expect(thread.isFetchingOlder()).toBe(true)

      // Overlapping refreshes coalesce while fetchOlder is in flight and do not
      // resolve until the trailing refresh completes after fetchOlder settles.
      let queuedSettled = false
      const queuedA = thread.refresh()
      const queuedB = thread.refresh()
      const bothQueued = Promise.all([queuedA, queuedB]).then(() => {
        queuedSettled = true
      })
      await flushMicrotasks(6)
      expect(queuedSettled).toBe(false)
      expect(mocks.channelMessages).toHaveBeenCalledTimes(2)

      resolveOlder(olderPage)
      await olderPromise
      await bothQueued
      flush()

      expect(queuedSettled).toBe(true)
      expect(mocks.channelMessages).toHaveBeenCalledTimes(3)
      expect(thread.messages().map((m) => m.text)).toEqual([
        "First",
        "Second",
        "Third",
        "Fourth",
        "Fifth",
      ])

      // A refresh coalesced behind another in-flight refresh also waits for the
      // trailing refresh before resolving.
      let resolveFirstRefresh!: (rows: typeof latestWithFifth) => void
      const latestWithSixth = [
        ...latestWithFifth,
        {
          id: "gm-6",
          channelId: "conv-short-page",
          content: "Sixth",
          timestamp: "2026-12-05T01:06:00.000Z",
          author: { id: "+1555", displayName: "Omar", isSelf: false },
          attachments: [],
        },
      ]
      mocks.channelMessages
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirstRefresh = resolve
            })
        )
        .mockResolvedValueOnce(latestWithSixth)

      const firstRefresh = thread.refresh()
      let trailingSettled = false
      const trailingRefresh = thread.refresh().then(() => {
        trailingSettled = true
      })
      await flushMicrotasks(4)
      expect(trailingSettled).toBe(false)

      resolveFirstRefresh(latestWithFifth)
      await firstRefresh
      await trailingRefresh
      flush()

      expect(trailingSettled).toBe(true)
      expect(thread.messages().map((m) => m.text)).toEqual([
        "First",
        "Second",
        "Third",
        "Fourth",
        "Fifth",
        "Sixth",
      ])
    } finally {
      dispose()
    }
  })
})
