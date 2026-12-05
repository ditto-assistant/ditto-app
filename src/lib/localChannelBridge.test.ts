import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChannelEvent } from "@/types/desktopChannels"

const mocks = vi.hoisted(() => {
  const state = {
    isNativePlatform: false,
    platform: "web",
  }

  let eventCallback: ((event: ChannelEvent) => void) | null = null
  const removeListener = vi.fn(async () => {
    eventCallback = null
  })

  const plugin = {
    channelStatus: vi.fn(),
    channelLogin: vi.fn(),
    channelCancelLogin: vi.fn(),
    channelLogout: vi.fn(),
    openGoogleMessagesApp: vi.fn(),
    channelConversations: vi.fn(),
    channelMessages: vi.fn(),
    channelSend: vi.fn(),
    channelReact: vi.fn(),
    channelDelete: vi.fn(),
    channelAck: vi.fn(),
    channelTyping: vi.fn(),
    channelFetchAttachment: vi.fn(),
    chatSyncStatus: vi.fn(),
    chatSyncSelect: vi.fn(),
    chatSyncAccount: vi.fn(),
    chatSyncTouch: vi.fn(),
    chatSyncPrepare: vi.fn(),
    chatSyncRegistered: vi.fn(),
    chatSyncCatalogAck: vi.fn(),
    chatSyncAck: vi.fn(),
    chatSyncPaused: vi.fn(),
    chatSyncFailed: vi.fn(),
    channelRelayLink: vi.fn(),
    channelRelayUnlink: vi.fn(),
    channelRelayStatus: vi.fn(),
    addListener: vi.fn(
      async (
        _eventName: "channelEvent",
        listener: (event: ChannelEvent) => void
      ) => {
        eventCallback = listener
        return { remove: removeListener }
      }
    ),
  }

  const registerPlugin = vi.fn(() => plugin)

  return {
    state,
    plugin,
    registerPlugin,
    removeListener,
    emitChannelEvent(event: ChannelEvent) {
      eventCallback?.(event)
    },
    clearEventCallback() {
      eventCallback = null
    },
  }
})

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.state.isNativePlatform,
    getPlatform: () => mocks.state.platform,
  },
  registerPlugin: mocks.registerPlugin,
}))

import {
  getLocalChannelBridge,
  getLocalServices,
  hasLocalChannelBridge,
  isAndroidGoogleMessagesPlatform,
  openNativeGoogleMessagesApp,
} from "./localChannelBridge"

describe("localChannelBridge", () => {
  const originalUserAgent = Object.getOwnPropertyDescriptor(
    navigator,
    "userAgent"
  )

  function setUserAgent(ua: string): void {
    Object.defineProperty(navigator, "userAgent", {
      value: ua,
      configurable: true,
    })
  }

  beforeEach(() => {
    mocks.state.isNativePlatform = false
    mocks.state.platform = "web"
    mocks.clearEventCallback()
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    vi.clearAllMocks()
  })

  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    if (originalUserAgent) {
      Object.defineProperty(navigator, "userAgent", originalUserAgent)
    }
  })

  it("returns undefined and empty services on Web and iOS", async () => {
    expect(isAndroidGoogleMessagesPlatform()).toBe(false)
    expect(hasLocalChannelBridge()).toBe(false)
    expect(getLocalChannelBridge()).toBeUndefined()
    expect(getLocalServices()).toEqual([])
    expect(await openNativeGoogleMessagesApp()).toEqual({ opened: false })
    expect(mocks.registerPlugin).not.toHaveBeenCalled()

    mocks.state.isNativePlatform = true
    mocks.state.platform = "ios"

    expect(isAndroidGoogleMessagesPlatform()).toBe(false)
    expect(hasLocalChannelBridge()).toBe(false)
    expect(getLocalChannelBridge()).toBeUndefined()
    expect(getLocalServices()).toEqual([])
    expect(await openNativeGoogleMessagesApp()).toEqual({ opened: false })
    expect(mocks.registerPlugin).not.toHaveBeenCalled()
  })

  it("passes through window.dittoDesktop.channels and Desktop services unchanged", async () => {
    const desktopChannels = {
      channelStatus: vi.fn(),
      channelConversations: vi.fn(),
      channelMessages: vi.fn(),
      channelSend: vi.fn(),
      channelLogin: vi.fn(),
      channelCancelLogin: vi.fn(),
      channelLogout: vi.fn(),
      messagesSettings: vi.fn(),
      createPacket: vi.fn(),
      onChannelEvent: vi.fn(() => () => {}),
    }
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      channels: desktopChannels,
    }

    setUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")
    expect(isAndroidGoogleMessagesPlatform()).toBe(false)
    expect(hasLocalChannelBridge()).toBe(true)
    expect(getLocalChannelBridge()).toBe(desktopChannels)
    expect(getLocalServices()).toEqual([
      "discord",
      "telegram",
      "googlemessages",
      "imessage",
      "slack",
    ])
    expect(await openNativeGoogleMessagesApp()).toEqual({ opened: false })
    expect(mocks.registerPlugin).not.toHaveBeenCalled()

    setUserAgent("Mozilla/5.0 (X11; Linux x86_64)")
    expect(getLocalServices()).toEqual([
      "discord",
      "telegram",
      "googlemessages",
    ])

    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    expect(getLocalChannelBridge()).toBeUndefined()
    expect(getLocalServices()).toEqual([])
  })

  it("adapts DittoGoogleMessages Capacitor plugin on native Android without mutating window.dittoDesktop", async () => {
    mocks.state.isNativePlatform = true
    mocks.state.platform = "android"

    expect(isAndroidGoogleMessagesPlatform()).toBe(true)
    expect(hasLocalChannelBridge()).toBe(true)
    expect(getLocalServices()).toEqual(["googlemessages"])
    expect(window.dittoDesktop).toBeUndefined()

    const bridge = getLocalChannelBridge()
    expect(bridge).toBeDefined()
    expect(getLocalChannelBridge()).toBe(bridge)
    expect(mocks.registerPlugin).toHaveBeenCalledTimes(1)
    expect(mocks.registerPlugin).toHaveBeenCalledWith("DittoGoogleMessages")
    expect(window.dittoDesktop).toBeUndefined()

    // Status & accounts
    mocks.plugin.channelStatus.mockResolvedValueOnce({
      connected: true,
      configured: true,
      user: { id: "gm-pixel-9", displayName: "Pixel 9" },
      accounts: [
        {
          accountId: "gm-pixel-9",
          connected: true,
          user: { id: "gm-pixel-9", displayName: "Pixel 9" },
        },
      ],
    })
    const status = await bridge!.channelStatus("googlemessages")
    expect(status.connected).toBe(true)
    expect(mocks.plugin.channelStatus).toHaveBeenCalledTimes(1)

    // Login, cancel, logout
    mocks.plugin.channelLogin.mockResolvedValueOnce({
      connected: false,
      loginPending: true,
      pairingMethod: "google",
      pairingEmoji: "🚀",
      expiresInSeconds: 180,
    })
    const loginRes = await bridge!.channelLogin("googlemessages", {
      method: "google",
    })
    expect(loginRes.pairingEmoji).toBe("🚀")
    expect(mocks.plugin.channelLogin).toHaveBeenCalledWith({ method: "google" })

    mocks.plugin.channelCancelLogin.mockResolvedValueOnce({ ok: true })
    await bridge!.channelCancelLogin("googlemessages")
    expect(mocks.plugin.channelCancelLogin).toHaveBeenCalledTimes(1)

    mocks.plugin.channelLogout.mockResolvedValueOnce({ ok: true })
    await bridge!.channelLogout("googlemessages", "gm-pixel-9")
    expect(mocks.plugin.channelLogout).toHaveBeenCalledWith({
      accountId: "gm-pixel-9",
    })

    // Conversations & messages
    mocks.plugin.channelConversations.mockResolvedValueOnce({
      conversations: [{ id: "conv-1", title: "Mom", kind: "direct" }],
    })
    const conversations = await bridge!.channelConversations(
      "googlemessages",
      "gm-pixel-9"
    )
    expect(conversations).toEqual([
      { id: "conv-1", title: "Mom", kind: "direct" },
    ])
    expect(mocks.plugin.channelConversations).toHaveBeenCalledWith({
      accountId: "gm-pixel-9",
    })

    mocks.plugin.channelMessages.mockResolvedValueOnce({
      messages: [
        {
          id: "msg-1",
          content: "Hey!",
          timestamp: "2026-12-03T18:00:00.000Z",
        },
      ],
    })
    const messages = await bridge!.channelMessages(
      "googlemessages",
      "conv-1",
      50,
      "msg-0",
      "gm-pixel-9"
    )
    expect(messages).toHaveLength(1)
    expect(mocks.plugin.channelMessages).toHaveBeenCalledWith({
      id: "conv-1",
      limit: 50,
      beforeId: "msg-0",
      accountId: "gm-pixel-9",
    })

    // Send with base64-encoded attachment
    const rawBytes = new Uint8Array([0x00, 0x01, 0x48, 0x69, 0xfe, 0xff])
    mocks.plugin.channelSend.mockResolvedValueOnce({
      id: "msg-sent-1",
      content: "Photo",
      timestamp: "2026-12-03T18:05:00.000Z",
    })
    const sent = await bridge!.channelSend(
      "googlemessages",
      "conv-1",
      "Photo",
      "+15551234567",
      "action-1",
      "gm-pixel-9",
      {
        replyToId: "msg-1",
        attachments: [
          {
            name: "pic.png",
            bytes: rawBytes,
            contentType: "image/png",
          },
        ],
      }
    )
    expect(sent).toEqual({
      id: "msg-sent-1",
      content: "Photo",
      timestamp: "2026-12-03T18:05:00.000Z",
    })
    expect(mocks.plugin.channelSend).toHaveBeenCalledWith({
      id: "conv-1",
      text: "Photo",
      actionId: "action-1",
      accountId: "gm-pixel-9",
      replyToId: "msg-1",
      attachments: [
        {
          name: "pic.png",
          bytesBase64: "AAFIaf7/",
          contentType: "image/png",
        },
      ],
    })

    // Fetch attachment with base64 decoding
    mocks.plugin.channelFetchAttachment.mockResolvedValueOnce({
      bytesBase64: "AAFIaf7/",
      contentType: "image/png",
      filename: "pic.png",
      url: "local-media://googlemessages/media-1",
      refreshed: true,
    })
    const fetched = await bridge!.channelFetchAttachment!(
      "googlemessages",
      "local-media://googlemessages/media-1",
      "gm-pixel-9",
      "conv-1",
      "msg-sent-1"
    )
    expect(Array.from(fetched.bytes)).toEqual(Array.from(rawBytes))
    expect(fetched.contentType).toBe("image/png")
    expect(fetched.filename).toBe("pic.png")
    expect(fetched.url).toBe("local-media://googlemessages/media-1")
    expect(fetched.refreshed).toBe(true)
    expect(mocks.plugin.channelFetchAttachment).toHaveBeenCalledWith({
      url: "local-media://googlemessages/media-1",
      accountId: "gm-pixel-9",
      channelId: "conv-1",
      messageId: "msg-sent-1",
    })

    // React, delete, ack, typing
    mocks.plugin.channelReact.mockResolvedValueOnce({ ok: true })
    await bridge!.channelReact!(
      "googlemessages",
      "conv-1",
      "msg-1",
      "👍",
      false,
      "gm-pixel-9"
    )
    expect(mocks.plugin.channelReact).toHaveBeenCalledWith({
      id: "conv-1",
      messageId: "msg-1",
      emoji: "👍",
      remove: false,
      accountId: "gm-pixel-9",
    })

    mocks.plugin.channelDelete.mockResolvedValueOnce({
      deleted: true,
      id: "msg-1",
      channelId: "conv-1",
    })
    await bridge!.channelDelete!(
      "googlemessages",
      "conv-1",
      "msg-1",
      "gm-pixel-9"
    )
    expect(mocks.plugin.channelDelete).toHaveBeenCalledWith({
      id: "conv-1",
      messageId: "msg-1",
      accountId: "gm-pixel-9",
    })

    mocks.plugin.channelAck.mockResolvedValueOnce({ ok: true })
    await bridge!.channelAck!("googlemessages", "conv-1", "msg-1", "gm-pixel-9")
    expect(mocks.plugin.channelAck).toHaveBeenCalledWith({
      id: "conv-1",
      messageId: "msg-1",
      accountId: "gm-pixel-9",
    })

    mocks.plugin.channelTyping.mockResolvedValueOnce({ ok: true })
    await bridge!.channelTyping!("googlemessages", "conv-1", "gm-pixel-9")
    expect(mocks.plugin.channelTyping).toHaveBeenCalledWith({
      id: "conv-1",
      accountId: "gm-pixel-9",
    })

    // Sync methods
    mocks.plugin.chatSyncStatus.mockResolvedValueOnce({
      statuses: [
        {
          key: "gm:gm-pixel-9",
          provider: "googlemessages",
          accountId: "gm-pixel-9",
          chats: [],
          error: "",
          lastSynced: "",
          queued: false,
        },
      ],
    })
    const syncStatuses = await bridge!.chatSyncStatus!("uid-1")
    expect(syncStatuses).toHaveLength(1)
    expect(mocks.plugin.chatSyncStatus).toHaveBeenCalledWith({ uid: "uid-1" })

    mocks.plugin.chatSyncSelect.mockResolvedValueOnce({ statuses: [] })
    await bridge!.chatSyncSelect!(
      "uid-1",
      "googlemessages",
      "conv-1",
      false,
      "gm-pixel-9"
    )
    expect(mocks.plugin.chatSyncSelect).toHaveBeenCalledWith({
      uid: "uid-1",
      provider: "googlemessages",
      id: "conv-1",
      enabled: false,
      accountId: "gm-pixel-9",
    })

    mocks.plugin.chatSyncAccount.mockResolvedValueOnce({ statuses: [] })
    await bridge!.chatSyncAccount!(
      "uid-1",
      "googlemessages",
      "gm-pixel-9",
      true
    )
    expect(mocks.plugin.chatSyncAccount).toHaveBeenCalledWith({
      uid: "uid-1",
      provider: "googlemessages",
      accountId: "gm-pixel-9",
      enabled: true,
    })

    mocks.plugin.chatSyncTouch.mockResolvedValueOnce(undefined)
    await bridge!.chatSyncTouch!(
      "uid-1",
      "googlemessages",
      "conv-1",
      "gm-pixel-9",
      { refreshCatalog: true, force: true }
    )
    expect(mocks.plugin.chatSyncTouch).toHaveBeenCalledWith({
      uid: "uid-1",
      provider: "googlemessages",
      id: "conv-1",
      accountId: "gm-pixel-9",
      refreshCatalog: true,
      force: true,
    })

    mocks.plugin.chatSyncPrepare.mockResolvedValueOnce({
      work: {
        kind: "catalog",
        key: "gm:gm-pixel-9",
        provider: "googlemessages",
        sourceId: "src-1",
        catalogDigest: "digest-1",
      },
    })
    const work = await bridge!.chatSyncPrepare!("uid-1")
    expect(work?.kind).toBe("catalog")

    mocks.plugin.chatSyncRegistered.mockResolvedValueOnce(undefined)
    await bridge!.chatSyncRegistered!("uid-1", "gm:gm-pixel-9", {
      sourceId: "src-1",
      cursor: "cur-1",
    })
    expect(mocks.plugin.chatSyncRegistered).toHaveBeenCalledWith({
      uid: "uid-1",
      key: "gm:gm-pixel-9",
      sourceId: "src-1",
      cursor: "cur-1",
    })

    mocks.plugin.chatSyncCatalogAck.mockResolvedValueOnce(undefined)
    await bridge!.chatSyncCatalogAck!("uid-1", "gm:gm-pixel-9", "digest-1")
    expect(mocks.plugin.chatSyncCatalogAck).toHaveBeenCalledWith({
      uid: "uid-1",
      key: "gm:gm-pixel-9",
      catalogDigest: "digest-1",
    })

    mocks.plugin.chatSyncAck.mockResolvedValueOnce(undefined)
    await bridge!.chatSyncAck!("uid-1", "gm:gm-pixel-9", {
      sourceId: "src-1",
      cursor: "cur-2",
    })
    expect(mocks.plugin.chatSyncAck).toHaveBeenCalledWith({
      uid: "uid-1",
      key: "gm:gm-pixel-9",
      sourceId: "src-1",
      cursor: "cur-2",
    })

    mocks.plugin.chatSyncPaused.mockResolvedValueOnce(undefined)
    await bridge!.chatSyncPaused!("uid-1", "gm:gm-pixel-9")
    expect(mocks.plugin.chatSyncPaused).toHaveBeenCalledWith({
      uid: "uid-1",
      key: "gm:gm-pixel-9",
    })

    mocks.plugin.chatSyncFailed.mockResolvedValueOnce(undefined)
    await bridge!.chatSyncFailed!("uid-1", "gm:gm-pixel-9", {
      reason: "offline",
      code: "network_error",
      status: 503,
    })
    expect(mocks.plugin.chatSyncFailed).toHaveBeenCalledWith({
      uid: "uid-1",
      key: "gm:gm-pixel-9",
      reason: "offline",
      code: "network_error",
      status: 503,
    })

    // Relay methods
    mocks.plugin.channelRelayLink.mockResolvedValueOnce({
      connected: true,
      leaseID: "lease-1",
    })
    const relayLink = await bridge!.channelRelayLink!(
      "uid-1",
      "tok-1",
      "https://api.heyditto.ai"
    )
    expect(relayLink).toEqual({ connected: true, leaseID: "lease-1" })
    expect(mocks.plugin.channelRelayLink).toHaveBeenCalledWith({
      uid: "uid-1",
      token: "tok-1",
      apiBase: "https://api.heyditto.ai",
    })

    mocks.plugin.channelRelayStatus.mockResolvedValueOnce({
      connected: true,
      leaseID: "lease-1",
    })
    expect(await bridge!.channelRelayStatus!()).toEqual({
      connected: true,
      leaseID: "lease-1",
    })

    mocks.plugin.channelRelayUnlink.mockResolvedValueOnce({
      connected: false,
      leaseID: "",
    })
    expect(await bridge!.channelRelayUnlink!()).toEqual({
      connected: false,
      leaseID: "",
    })

    // Open native Google Messages app
    mocks.plugin.openGoogleMessagesApp.mockResolvedValueOnce({ opened: true })
    expect(await openNativeGoogleMessagesApp()).toEqual({ opened: true })
    expect(mocks.plugin.openGoogleMessagesApp).toHaveBeenCalledTimes(1)

    expect(window.dittoDesktop).toBeUndefined()
  })

  it("rejects non-googlemessages services and desktop-only operations cleanly on Android", async () => {
    mocks.state.isNativePlatform = true
    mocks.state.platform = "android"
    const bridge = getLocalChannelBridge()!

    await expect(bridge.channelStatus("discord")).rejects.toThrow(
      /not available on Android/i
    )
    await expect(bridge.channelConversations("telegram")).rejects.toThrow(
      /not available on Android/i
    )
    await expect(bridge.channelMessages("imessage", "c1", 20)).rejects.toThrow(
      /not available on Android/i
    )
    await expect(bridge.channelSend("discord", "c1", "hi")).rejects.toThrow(
      /not available on Android/i
    )
    await expect(bridge.channelLogin("discord")).rejects.toThrow(
      /not available on Android/i
    )
    await expect(
      bridge.chatSyncSelect!("uid-1", "discord", "c1", true)
    ).rejects.toThrow(/not available on Android/i)
    await expect(
      bridge.chatSyncAccount!("uid-1", "discord", "acct-1", true)
    ).rejects.toThrow(/not available on Android/i)
    await expect(
      bridge.chatSyncTouch!("uid-1", "discord", "c1")
    ).rejects.toThrow(/not available on Android/i)
    await expect(bridge.messagesSettings()).rejects.toThrow(/macOS/i)
    await expect(bridge.createPacket("googlemessages", "c1")).rejects.toThrow(
      /Ditto Desktop/i
    )

    expect(mocks.plugin.channelStatus).not.toHaveBeenCalled()
    expect(mocks.plugin.channelConversations).not.toHaveBeenCalled()
    expect(mocks.plugin.channelSend).not.toHaveBeenCalled()
  })

  it("forwards native channelEvent emissions to onChannelEvent subscribers and cleans up on unsubscribe", async () => {
    mocks.state.isNativePlatform = true
    mocks.state.platform = "android"
    const bridge = getLocalChannelBridge()!

    const first = vi.fn()
    const second = vi.fn()
    const unsubFirst = bridge.onChannelEvent(first)
    const unsubSecond = bridge.onChannelEvent(second)

    await Promise.resolve()
    expect(mocks.plugin.addListener).toHaveBeenCalledTimes(1)
    expect(mocks.plugin.addListener).toHaveBeenCalledWith(
      "channelEvent",
      expect.any(Function)
    )

    const event: ChannelEvent = {
      service: "googlemessages",
      event: "message.created",
      accountId: "gm-pixel-9",
      data: { channelId: "conv-1", id: "msg-42" },
    }
    mocks.emitChannelEvent(event)

    expect(first).toHaveBeenCalledWith(event)
    expect(second).toHaveBeenCalledWith(event)

    unsubFirst()
    expect(mocks.removeListener).not.toHaveBeenCalled()

    const statusEvent: ChannelEvent = {
      service: "googlemessages",
      event: "connection.status",
    }
    mocks.emitChannelEvent(statusEvent)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(2)

    unsubSecond()
    expect(mocks.removeListener).toHaveBeenCalledTimes(1)
  })

  it("retries failed native channelEvent listener registration while subscribers remain", async () => {
    vi.useFakeTimers()
    try {
      mocks.state.isNativePlatform = true
      mocks.state.platform = "android"
      const bridge = getLocalChannelBridge()!

      mocks.plugin.addListener.mockRejectedValueOnce(
        new Error("transient bridge error")
      )

      const received = vi.fn()
      const unsub = bridge.onChannelEvent(received)

      await Promise.resolve()
      await Promise.resolve()
      expect(mocks.plugin.addListener).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1000)
      expect(mocks.plugin.addListener).toHaveBeenCalledTimes(2)

      const event: ChannelEvent = {
        service: "googlemessages",
        event: "conversations.updated",
      }
      mocks.emitChannelEvent(event)
      expect(received).toHaveBeenCalledWith(event)

      unsub()
      expect(mocks.removeListener).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
