import type {
  LocalAccountStatus,
  LocalConversation,
  LocalGuildEmoji,
  LocalMessage,
  LocalParticipant,
  LocalService,
  LocalStatus,
} from "@/desktop/local-chat-model"
export interface ChannelEventData {
  id?: string
  accountId?: string
  channelId?: string
  messageId?: string
  guildId?: string
  userId?: string
  displayName?: string
  isSelf?: boolean
  emoji?: string
  customEmojiId?: string
  customEmojiName?: string
  animated?: boolean
  emojiUrl?: string
  reason?: string
  message?: string
  content?: string
  timestamp?: string | number
  editedAt?: string
  author?: LocalParticipant
  attachments?: LocalMessage["attachments"]
  reactions?: LocalMessage["reactions"]
  embeds?: LocalMessage["embeds"]
  stickers?: LocalMessage["stickers"]
  mentions?: LocalParticipant[]
  pinned?: boolean
  replyToId?: string
  replyToAuthor?: string
  replyToContent?: string
  threadId?: string
  threadName?: string
  nonce?: string
}
export interface ChannelEvent {
  service: LocalService
  event: string
  accountId?: string
  data?: ChannelEventData
}
export interface LocalSendAttachmentPayload {
  name: string
  bytes: Uint8Array
  contentType?: string
}
export interface LocalRefreshedAttachmentUrl {
  original: string
  refreshed: string
}
export interface LocalRefreshAttachmentsResult {
  accountId?: string
  refreshedUrls: LocalRefreshedAttachmentUrl[]
}
export interface LocalFetchedAttachmentResult {
  bytes: Uint8Array
  contentType: string
  filename: string
  url: string
  refreshed: boolean
}
export interface LocalSendOptions {
  guildId?: string
  replyToId?: string
  attachments?: LocalSendAttachmentPayload[]
}
export interface DesktopChannelBridge {
  channelStatus: (service: LocalService) => Promise<LocalStatus>
  channelAccounts?: (service: LocalService) => Promise<LocalAccountStatus[]>
  channelSetMultiAccount?: (
    enabled: boolean
  ) => Promise<{ multiAccountEnabled: boolean }>
  channelConversations: (
    service: LocalService,
    accountId?: string
  ) => Promise<LocalConversation[]>
  channelMessages: (
    service: LocalService,
    id: string,
    limit: number,
    beforeId?: string,
    accountId?: string
  ) => Promise<LocalMessage[]>
  channelSearch?: (
    service: LocalService,
    query: string,
    options?: { accountId?: string; channelId?: string; limit?: number }
  ) => Promise<
    (LocalMessage & {
      channelTitle?: string
      channelKind?: string
      workspaceName?: string
    })[]
  >
  channelFiles?: (
    service: LocalService,
    options?: {
      accountId?: string
      channelId?: string
      downloadedOnly?: boolean
      limit?: number
    }
  ) => Promise<
    {
      id: string
      filename: string
      title?: string
      contentType?: string
      filetype?: string
      size?: number
      permalink?: string
      localPath?: string
      downloadedOnDisk: boolean
      createdAt?: string
      accountId?: string
      workspaceName?: string
      channelIds?: string[]
      authorName?: string
    }[]
  >
  channelSend: (
    service: LocalService,
    id: string,
    text: string,
    handle?: string,
    actionId?: string,
    accountId?: string,
    options?: LocalSendOptions
  ) => Promise<LocalMessage | unknown>
  channelEdit?: (
    service: LocalService,
    id: string,
    messageId: string,
    text: string,
    accountId: string,
    guildId?: string
  ) => Promise<LocalMessage>
  channelDelete?: (
    service: LocalService,
    id: string,
    messageId: string,
    accountId: string,
    guildId?: string
  ) => Promise<{ deleted: boolean; id: string; channelId: string }>
  channelReact?: (
    service: LocalService,
    id: string,
    messageId: string,
    emoji: string,
    remove: boolean,
    accountId: string,
    guildId?: string
  ) => Promise<{ ok: boolean }>
  channelPins?: (
    service: LocalService,
    id: string,
    accountId?: string
  ) => Promise<LocalMessage[]>
  channelPin?: (
    service: LocalService,
    id: string,
    messageId: string,
    pinned: boolean,
    accountId: string,
    guildId?: string
  ) => Promise<{ pinned: boolean }>
  channelTyping?: (
    service: LocalService,
    id: string,
    accountId: string,
    guildId?: string
  ) => Promise<{ ok: boolean }>
  channelAck?: (
    service: LocalService,
    id: string,
    messageId: string,
    accountId: string
  ) => Promise<{ ok: boolean }>
  channelMembers?: (
    service: LocalService,
    id: string,
    guildId?: string,
    query?: string,
    limit?: number,
    accountId?: string
  ) => Promise<LocalParticipant[]>
  channelFriends?: (
    service: LocalService,
    accountId?: string
  ) => Promise<LocalParticipant[]>
  channelOpenDm?: (
    service: LocalService,
    userId: string,
    accountId: string
  ) => Promise<LocalConversation>
  channelCreateThread?: (
    service: LocalService,
    id: string,
    name: string,
    messageId: string | undefined,
    accountId: string,
    guildId?: string
  ) => Promise<LocalConversation>
  channelEmojis?: (
    service: LocalService,
    guildId?: string,
    accountId?: string
  ) => Promise<LocalGuildEmoji[]>
  channelRefreshAttachments?: (
    service: LocalService,
    urls: string[],
    accountId?: string,
    channelId?: string,
    messageId?: string
  ) => Promise<LocalRefreshAttachmentsResult>
  channelFetchAttachment?: (
    service: LocalService,
    url: string,
    accountId?: string,
    channelId?: string,
    messageId?: string
  ) => Promise<LocalFetchedAttachmentResult>
  channelLogin: (
    service: LocalService,
    options?: { addAccount?: boolean; method?: "google" | "qr" | "web" }
  ) => Promise<LocalStatus & { expiresInSeconds?: number }>
  channelCancelLogin: (service: LocalService) => Promise<unknown>
  channelLogout: (service: LocalService, accountId?: string) => Promise<unknown>
  setMessagesPermission?: (
    kind: "read" | "send",
    enabled: boolean
  ) => Promise<unknown>
  messagesSettings: () => Promise<unknown>
  slackSettings?: () => Promise<unknown>
  createPacket: (
    service: LocalService,
    id: string,
    accountId?: string
  ) => Promise<{ path: string; messageCount: number }>
  channelRelayLink?: (
    uid: string,
    token: string,
    apiBase: string
  ) => Promise<{ connected: boolean; leaseID: string }>
  /** With a uid, closes only that account's relay (machine-level connectors). */
  channelRelayUnlink?: (
    uid?: string
  ) => Promise<{ connected: boolean; leaseID: string }>
  channelRelayStatus?: (
    uid?: string
  ) => Promise<{ connected: boolean; leaseID: string }>
  /** desktop_machine_chat_connectors: report the resolved flag to the shell. */
  connectorGrantsSetEnabled?: (
    enabled: boolean
  ) => Promise<{ enabled: boolean }>
  /** Which machine-level connectors each signed-in Ditto account may use. */
  connectorGrantsList?: (uids: string[]) => Promise<MachineConnectorGrantsList>
  connectorGrant?: (
    service: MachineConnectorService,
    uid: string
  ) => Promise<{ service: MachineConnectorService; granted: boolean }>
  connectorRevoke?: (
    service: MachineConnectorService,
    uid: string
  ) => Promise<{ service: MachineConnectorService; granted: boolean }>
  onChannelEvent: (listener: (event: ChannelEvent) => void) => () => void
}

export interface SyncStatus {
  key: string
  provider: string
  accountId: string
  displayName?: string
  handle?: string
  syncMode?: "account" | "chat"
  accountEnabled?: boolean
  hasConsented?: boolean
  excludedChatIds?: string[]
  catalogCount?: number
  chats: { id: string; enabled: boolean; complete: boolean }[]
  error: string
  lastSynced: string
  queued: boolean
}
interface ReceiptValue {
  sourceId: string
  cursor: string
  windowsWritten?: number
}
interface Work {
  kind: "register" | "catalog" | "ingest" | "pause"
  key: string
  provider: string
  sourceId?: string
  catalogDigest?: string
  registration?: {
    accountId: string
    deviceId: string
    displayName: string
    consentVersion: string
  }
  batch?:
    | { previousCursor: string; cursor: string; messages: unknown[] }
    | {
        accountDisplayName?: string
        accountHandle?: string
        conversations: unknown[]
      }
}
export interface DesktopSyncBridge {
  chatSyncStatus(uid: string): Promise<SyncStatus[]>
  chatSyncSelect(
    uid: string,
    provider: string,
    id: string,
    enabled: boolean,
    accountId?: string
  ): Promise<SyncStatus[]>
  chatSyncAccount?(
    uid: string,
    provider: string,
    accountId: string,
    enabled: boolean
  ): Promise<SyncStatus[]>
  chatSyncTouch?(
    uid: string,
    provider: string,
    id: string,
    accountId?: string,
    options?: { refreshCatalog?: boolean; force?: boolean }
  ): Promise<void>
  chatSyncCatalogAck?(
    uid: string,
    key: string,
    catalogDigest: string
  ): Promise<void>
  chatSyncPrepare(uid: string): Promise<Work | null>
  chatSyncRegistered(
    uid: string,
    key: string,
    receipt: ReceiptValue
  ): Promise<void>
  chatSyncAck(uid: string, key: string, receipt: ReceiptValue): Promise<void>
  chatSyncPaused(uid: string, key: string): Promise<void>
  chatSyncFailed(
    uid: string,
    key: string,
    detail?: { reason?: string; code?: string; status?: number }
  ): Promise<void>
}

/** Chat connectors whose sessions belong to the computer in machine mode. */
export type MachineConnectorService =
  | "discord"
  | "googlemessages"
  | "telegram"
  | "linkedin"

export interface MachineConnectorGrantsList {
  enabled: boolean
  grants: Record<string, MachineConnectorService[]>
}
