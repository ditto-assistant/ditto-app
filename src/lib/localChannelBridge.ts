import {
  Capacitor,
  type PluginListenerHandle,
  registerPlugin,
} from "@capacitor/core"
import type {
  LocalAccountStatus,
  LocalConversation,
  LocalMessage,
  LocalService,
  LocalStatus,
} from "@/desktop/local-chat-model"
import type {
  ChannelEvent,
  DesktopChannelBridge,
  DesktopSyncBridge,
  LocalFetchedAttachmentResult,
  LocalSendOptions,
  SyncStatus,
} from "@/types/desktopChannels"

export type LocalChannelBridge = DesktopChannelBridge &
  Partial<DesktopSyncBridge>

type DesktopSyncWork = Awaited<ReturnType<DesktopSyncBridge["chatSyncPrepare"]>>
type DesktopSyncReceipt = Parameters<DesktopSyncBridge["chatSyncRegistered"]>[2]
type DesktopSyncFailureDetail = Parameters<
  DesktopSyncBridge["chatSyncFailed"]
>[2]

export interface DittoGoogleMessagesNativeAttachment {
  name: string
  bytesBase64: string
  contentType?: string
}

export interface DittoGoogleMessagesNative {
  channelStatus(): Promise<LocalStatus>
  channelLogin(options?: {
    method?: "google" | "qr"
  }): Promise<LocalStatus & { expiresInSeconds?: number }>
  channelCancelLogin(): Promise<unknown>
  channelLogout(options?: { accountId?: string }): Promise<unknown>
  openGoogleMessagesApp(): Promise<{ opened: boolean }>
  channelConversations(options?: {
    accountId?: string
  }): Promise<{ conversations: LocalConversation[] }>
  channelMessages(options: {
    id: string
    limit: number
    beforeId?: string
    accountId?: string
  }): Promise<{ messages: LocalMessage[] }>
  channelSend(options: {
    id: string
    text: string
    actionId?: string
    accountId?: string
    replyToId?: string
    attachments?: DittoGoogleMessagesNativeAttachment[]
  }): Promise<LocalMessage>
  channelReact(options: {
    id: string
    messageId: string
    emoji: string
    remove: boolean
    accountId?: string
  }): Promise<{ ok: boolean }>
  channelDelete(options: {
    id: string
    messageId: string
    accountId?: string
  }): Promise<{ deleted: boolean; id: string; channelId: string }>
  channelAck(options: {
    id: string
    messageId: string
    accountId?: string
  }): Promise<{ ok: boolean }>
  channelTyping(options: {
    id: string
    accountId?: string
  }): Promise<{ ok: boolean }>
  channelFetchAttachment(options: {
    url: string
    accountId?: string
    channelId?: string
    messageId?: string
  }): Promise<{
    bytesBase64: string
    contentType: string
    filename: string
    url: string
    refreshed: boolean
  }>
  chatSyncStatus(options: { uid: string }): Promise<{ statuses: SyncStatus[] }>
  chatSyncSelect(options: {
    uid: string
    provider: string
    id: string
    enabled: boolean
    accountId?: string
  }): Promise<{ statuses: SyncStatus[] }>
  chatSyncAccount(options: {
    uid: string
    provider: string
    accountId: string
    enabled: boolean
  }): Promise<{ statuses: SyncStatus[] }>
  chatSyncTouch(options: {
    uid: string
    provider: string
    id: string
    accountId?: string
    refreshCatalog?: boolean
    force?: boolean
  }): Promise<void>
  chatSyncPrepare(options: { uid: string }): Promise<{ work: DesktopSyncWork }>
  chatSyncRegistered(options: {
    uid: string
    key: string
    sourceId: string
    cursor: string
  }): Promise<void>
  chatSyncCatalogAck(options: {
    uid: string
    key: string
    catalogDigest: string
  }): Promise<void>
  chatSyncAck(options: {
    uid: string
    key: string
    sourceId: string
    cursor: string
  }): Promise<void>
  chatSyncPaused(options: { uid: string; key: string }): Promise<void>
  chatSyncFailed(options: {
    uid: string
    key: string
    reason?: string
    code?: string
    status?: number
  }): Promise<void>
  channelRelayLink(options: {
    uid: string
    token: string
    apiBase: string
  }): Promise<{ connected: boolean; leaseID: string }>
  channelRelayUnlink(): Promise<{ connected: boolean; leaseID: string }>
  channelRelayStatus(): Promise<{ connected: boolean; leaseID: string }>
  addListener(
    eventName: "channelEvent",
    listenerFunc: (event: ChannelEvent) => void
  ): Promise<PluginListenerHandle>
}

const BASE64_CHUNK_SIZE = 0x4000

function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return ""
  let binary = ""
  for (let i = 0; i < bytes.byteLength; i += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(
      i,
      Math.min(i + BASE64_CHUNK_SIZE, bytes.byteLength)
    )
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

function base64ToUint8Array(base64: string): Uint8Array {
  const normalized = (base64 || "").replace(/\s+/g, "")
  if (!normalized) return new Uint8Array(0)
  const binary = atob(normalized)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

function getDesktopChannels(): LocalChannelBridge | undefined {
  if (typeof window === "undefined") return undefined
  return window.dittoDesktop?.channels as LocalChannelBridge | undefined
}

function assertGoogleMessagesService(service: LocalService): void {
  if (service !== "googlemessages") {
    throw new Error(
      `Local service "${service}" is not available on Android. Only Google Messages is supported locally.`
    )
  }
}

function assertGoogleMessagesProvider(provider: string): void {
  if (provider !== "googlemessages") {
    throw new Error(
      `Local sync provider "${provider}" is not available on Android. Only Google Messages is supported locally.`
    )
  }
}

let nativePlugin: DittoGoogleMessagesNative | null = null
let androidBridge: (DesktopChannelBridge & DesktopSyncBridge) | null = null

function getNativePlugin(): DittoGoogleMessagesNative {
  if (!nativePlugin) {
    nativePlugin = registerPlugin<DittoGoogleMessagesNative>(
      "DittoGoogleMessages"
    )
  }
  return nativePlugin
}

function createAndroidGoogleMessagesBridge(): DesktopChannelBridge &
  DesktopSyncBridge {
  const plugin = getNativePlugin()
  const listeners = new Set<(event: ChannelEvent) => void>()
  let nativeHandle: PluginListenerHandle | null = null
  let attaching = false
  let attachSeq = 0
  let retryTimer: ReturnType<typeof setTimeout> | null = null

  function clearRetryTimer(): void {
    if (retryTimer !== null) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  function ensureNativeListener(): void {
    if (nativeHandle || attaching || listeners.size === 0) return
    clearRetryTimer()
    attaching = true
    const seq = ++attachSeq
    void Promise.resolve(
      plugin.addListener("channelEvent", (event) => {
        if (!event) return
        const normalized: ChannelEvent = {
          ...event,
          service: event.service || "googlemessages",
        }
        for (const listener of [...listeners]) {
          try {
            listener(normalized)
          } catch (error) {
            console.error(
              "[localChannelBridge] channelEvent listener error",
              error
            )
          }
        }
      })
    )
      .then((handle) => {
        if (seq === attachSeq) {
          attaching = false
        }
        if (seq !== attachSeq || listeners.size === 0) {
          void handle?.remove?.().catch(() => {})
          return
        }
        nativeHandle = handle
      })
      .catch(() => {
        if (seq === attachSeq) {
          attaching = false
          if (listeners.size > 0) {
            clearRetryTimer()
            retryTimer = setTimeout(() => {
              retryTimer = null
              ensureNativeListener()
            }, 1000)
          }
        }
      })
  }

  function detachNativeListener(): void {
    attachSeq += 1
    attaching = false
    clearRetryTimer()
    const handle = nativeHandle
    nativeHandle = null
    if (handle) {
      void handle.remove().catch(() => {})
    }
  }

  return {
    async channelStatus(service: LocalService): Promise<LocalStatus> {
      assertGoogleMessagesService(service)
      return plugin.channelStatus()
    },

    async channelAccounts(
      service: LocalService
    ): Promise<LocalAccountStatus[]> {
      assertGoogleMessagesService(service)
      const status = await plugin.channelStatus()
      if (Array.isArray(status.accounts)) return status.accounts
      if (status.connected && status.user?.id) {
        return [
          {
            accountId: status.user.id,
            connected: true,
            user: status.user,
            detail: status.detail,
          },
        ]
      }
      return []
    },

    async channelConversations(
      service: LocalService,
      accountId?: string
    ): Promise<LocalConversation[]> {
      assertGoogleMessagesService(service)
      const res = await plugin.channelConversations(
        accountId ? { accountId } : {}
      )
      return Array.isArray(res?.conversations) ? res.conversations : []
    },

    async channelMessages(
      service: LocalService,
      id: string,
      limit: number,
      beforeId?: string,
      accountId?: string
    ): Promise<LocalMessage[]> {
      assertGoogleMessagesService(service)
      const res = await plugin.channelMessages({
        id,
        limit,
        ...(beforeId ? { beforeId } : {}),
        ...(accountId ? { accountId } : {}),
      })
      return Array.isArray(res?.messages) ? res.messages : []
    },

    async channelSend(
      service: LocalService,
      id: string,
      text: string,
      _handle?: string,
      actionId?: string,
      accountId?: string,
      options?: LocalSendOptions
    ): Promise<LocalMessage> {
      assertGoogleMessagesService(service)
      const attachments = options?.attachments?.map((attachment) => ({
        name: attachment.name,
        bytesBase64: uint8ArrayToBase64(attachment.bytes),
        ...(attachment.contentType
          ? { contentType: attachment.contentType }
          : {}),
      }))
      return plugin.channelSend({
        id,
        text,
        ...(actionId ? { actionId } : {}),
        ...(accountId ? { accountId } : {}),
        ...(options?.replyToId ? { replyToId: options.replyToId } : {}),
        ...(attachments?.length ? { attachments } : {}),
      })
    },

    async channelDelete(
      service: LocalService,
      id: string,
      messageId: string,
      accountId: string
    ): Promise<{ deleted: boolean; id: string; channelId: string }> {
      assertGoogleMessagesService(service)
      return plugin.channelDelete({
        id,
        messageId,
        ...(accountId ? { accountId } : {}),
      })
    },

    async channelReact(
      service: LocalService,
      id: string,
      messageId: string,
      emoji: string,
      remove: boolean,
      accountId: string
    ): Promise<{ ok: boolean }> {
      assertGoogleMessagesService(service)
      return plugin.channelReact({
        id,
        messageId,
        emoji,
        remove,
        ...(accountId ? { accountId } : {}),
      })
    },

    async channelTyping(
      service: LocalService,
      id: string,
      accountId: string
    ): Promise<{ ok: boolean }> {
      assertGoogleMessagesService(service)
      return plugin.channelTyping({
        id,
        ...(accountId ? { accountId } : {}),
      })
    },

    async channelAck(
      service: LocalService,
      id: string,
      messageId: string,
      accountId: string
    ): Promise<{ ok: boolean }> {
      assertGoogleMessagesService(service)
      return plugin.channelAck({
        id,
        messageId,
        ...(accountId ? { accountId } : {}),
      })
    },

    async channelFetchAttachment(
      service: LocalService,
      url: string,
      accountId?: string,
      channelId?: string,
      messageId?: string
    ): Promise<LocalFetchedAttachmentResult> {
      assertGoogleMessagesService(service)
      const res = await plugin.channelFetchAttachment({
        url,
        ...(accountId ? { accountId } : {}),
        ...(channelId ? { channelId } : {}),
        ...(messageId ? { messageId } : {}),
      })
      return {
        bytes: base64ToUint8Array(res.bytesBase64),
        contentType: res.contentType,
        filename: res.filename,
        url: res.url,
        refreshed: Boolean(res.refreshed),
      }
    },

    async channelLogin(
      service: LocalService,
      options?: { addAccount?: boolean; method?: "google" | "qr" }
    ): Promise<LocalStatus & { expiresInSeconds?: number }> {
      assertGoogleMessagesService(service)
      return plugin.channelLogin(
        options?.method ? { method: options.method } : {}
      )
    },

    async channelCancelLogin(service: LocalService): Promise<unknown> {
      assertGoogleMessagesService(service)
      return plugin.channelCancelLogin()
    },

    async channelLogout(
      service: LocalService,
      accountId?: string
    ): Promise<unknown> {
      assertGoogleMessagesService(service)
      return plugin.channelLogout(accountId ? { accountId } : {})
    },

    async messagesSettings(): Promise<unknown> {
      throw new Error("iMessage settings are only available on macOS.")
    },

    async createPacket(service: LocalService): Promise<{
      path: string
      messageCount: number
    }> {
      assertGoogleMessagesService(service)
      throw new Error(
        "Ditto Code context packets are only available on Ditto Desktop."
      )
    },

    async channelRelayLink(
      uid: string,
      token: string,
      apiBase: string
    ): Promise<{ connected: boolean; leaseID: string }> {
      return plugin.channelRelayLink({ uid, token, apiBase })
    },

    async channelRelayUnlink(): Promise<{
      connected: boolean
      leaseID: string
    }> {
      return plugin.channelRelayUnlink()
    },

    async channelRelayStatus(): Promise<{
      connected: boolean
      leaseID: string
    }> {
      return plugin.channelRelayStatus()
    },

    onChannelEvent(listener: (event: ChannelEvent) => void): () => void {
      listeners.add(listener)
      ensureNativeListener()
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          detachNativeListener()
        }
      }
    },

    async chatSyncStatus(uid: string): Promise<SyncStatus[]> {
      const res = await plugin.chatSyncStatus({ uid })
      return Array.isArray(res?.statuses) ? res.statuses : []
    },

    async chatSyncSelect(
      uid: string,
      provider: string,
      id: string,
      enabled: boolean,
      accountId?: string
    ): Promise<SyncStatus[]> {
      assertGoogleMessagesProvider(provider)
      const res = await plugin.chatSyncSelect({
        uid,
        provider,
        id,
        enabled,
        ...(accountId ? { accountId } : {}),
      })
      return Array.isArray(res?.statuses) ? res.statuses : []
    },

    async chatSyncAccount(
      uid: string,
      provider: string,
      accountId: string,
      enabled: boolean
    ): Promise<SyncStatus[]> {
      assertGoogleMessagesProvider(provider)
      const res = await plugin.chatSyncAccount({
        uid,
        provider,
        accountId,
        enabled,
      })
      return Array.isArray(res?.statuses) ? res.statuses : []
    },

    async chatSyncTouch(
      uid: string,
      provider: string,
      id: string,
      accountId?: string,
      options?: { refreshCatalog?: boolean; force?: boolean }
    ): Promise<void> {
      assertGoogleMessagesProvider(provider)
      await plugin.chatSyncTouch({
        uid,
        provider,
        id,
        ...(accountId ? { accountId } : {}),
        ...(options?.refreshCatalog !== undefined
          ? { refreshCatalog: options.refreshCatalog }
          : {}),
        ...(options?.force !== undefined ? { force: options.force } : {}),
      })
    },

    async chatSyncCatalogAck(
      uid: string,
      key: string,
      catalogDigest: string
    ): Promise<void> {
      await plugin.chatSyncCatalogAck({ uid, key, catalogDigest })
    },

    async chatSyncPrepare(uid: string): Promise<DesktopSyncWork> {
      const res = await plugin.chatSyncPrepare({ uid })
      return res?.work ?? null
    },

    async chatSyncRegistered(
      uid: string,
      key: string,
      receipt: DesktopSyncReceipt
    ): Promise<void> {
      await plugin.chatSyncRegistered({
        uid,
        key,
        sourceId: receipt.sourceId,
        cursor: receipt.cursor,
      })
    },

    async chatSyncAck(
      uid: string,
      key: string,
      receipt: DesktopSyncReceipt
    ): Promise<void> {
      await plugin.chatSyncAck({
        uid,
        key,
        sourceId: receipt.sourceId,
        cursor: receipt.cursor,
      })
    },

    async chatSyncPaused(uid: string, key: string): Promise<void> {
      await plugin.chatSyncPaused({ uid, key })
    },

    async chatSyncFailed(
      uid: string,
      key: string,
      detail?: DesktopSyncFailureDetail
    ): Promise<void> {
      await plugin.chatSyncFailed({
        uid,
        key,
        ...(detail?.reason !== undefined ? { reason: detail.reason } : {}),
        ...(detail?.code !== undefined ? { code: detail.code } : {}),
        ...(detail?.status !== undefined ? { status: detail.status } : {}),
      })
    },
  }
}

export function isAndroidGoogleMessagesPlatform(): boolean {
  return (
    !getDesktopChannels() &&
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() === "android"
  )
}

export function getLocalChannelBridge(): LocalChannelBridge | undefined {
  const desktop = getDesktopChannels()
  if (desktop) return desktop
  if (isAndroidGoogleMessagesPlatform()) {
    if (!androidBridge) {
      androidBridge = createAndroidGoogleMessagesBridge()
    }
    return androidBridge
  }
  return undefined
}

export function getLocalServices(): LocalService[] {
  if (getDesktopChannels()) {
    const isMac =
      typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent)
    return [
      "discord",
      "telegram",
      "googlemessages",
      ...(isMac ? (["imessage", "slack"] as const) : []),
    ]
  }
  if (isAndroidGoogleMessagesPlatform()) {
    return ["googlemessages"]
  }
  return []
}

export function hasLocalChannelBridge(): boolean {
  return Boolean(getLocalChannelBridge())
}

export async function openNativeGoogleMessagesApp(): Promise<{
  opened: boolean
}> {
  if (!isAndroidGoogleMessagesPlatform()) {
    return { opened: false }
  }
  try {
    const res = await getNativePlugin().openGoogleMessagesApp()
    return { opened: Boolean(res?.opened) }
  } catch {
    return { opened: false }
  }
}
