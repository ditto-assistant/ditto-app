import type {
  LocalConversation,
  LocalGuildEmoji,
  LocalMessage,
  LocalParticipant,
  LocalService,
  LocalStatus,
} from "@/desktop/local-chat-model"
export interface ChannelEventData {
  id?: string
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
  data?: ChannelEventData
}
export interface LocalSendAttachmentPayload {
  name: string
  bytes: Uint8Array
}
export interface LocalSendOptions {
  guildId?: string
  replyToId?: string
  attachments?: LocalSendAttachmentPayload[]
}
export interface DesktopChannelBridge {
  channelStatus: (service: LocalService) => Promise<LocalStatus>
  channelConversations: (service: LocalService) => Promise<LocalConversation[]>
  channelMessages: (
    service: LocalService,
    id: string,
    limit: number,
    beforeId?: string
  ) => Promise<LocalMessage[]>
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
  channelPins?: (service: LocalService, id: string) => Promise<LocalMessage[]>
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
    limit?: number
  ) => Promise<LocalParticipant[]>
  channelFriends?: (service: LocalService) => Promise<LocalParticipant[]>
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
    guildId?: string
  ) => Promise<LocalGuildEmoji[]>
  channelLogin: (
    service: LocalService,
    method?: string
  ) => Promise<LocalStatus & { expiresInSeconds?: number }>
  channelCancelLogin: (service: LocalService) => Promise<unknown>
  channelLogout: (service: LocalService) => Promise<unknown>
  messagesSettings: () => Promise<unknown>
  createPacket: (
    service: LocalService,
    id: string
  ) => Promise<{ path: string; messageCount: number }>
  onChannelEvent: (listener: (event: ChannelEvent) => void) => () => void
}

interface SyncStatus {
  key: string
  provider: string
  accountId: string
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
  kind: "register" | "ingest" | "pause"
  key: string
  provider: string
  sourceId?: string
  registration?: {
    accountId: string
    deviceId: string
    displayName: string
    consentVersion: string
  }
  batch?: { previousCursor: string; cursor: string; messages: unknown[] }
}
export interface DesktopSyncBridge {
  chatSyncStatus(uid: string): Promise<SyncStatus[]>
  chatSyncSelect(
    uid: string,
    provider: string,
    id: string,
    enabled: boolean
  ): Promise<SyncStatus[]>
  chatSyncPrepare(uid: string): Promise<Work | null>
  chatSyncRegistered(
    uid: string,
    key: string,
    receipt: ReceiptValue
  ): Promise<void>
  chatSyncAck(uid: string, key: string, receipt: ReceiptValue): Promise<void>
  chatSyncPaused(uid: string, key: string): Promise<void>
  chatSyncFailed(uid: string, key: string): Promise<void>
}
