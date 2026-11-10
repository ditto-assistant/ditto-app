import type {
  LocalConversation,
  LocalMessage,
  LocalService,
  LocalStatus,
} from "@/desktop/local-chat-model"
export interface ChannelEvent {
  service: LocalService
  event: string
  data?: { channelId?: string }
}
export interface DesktopChannelBridge {
  channelStatus: (service: LocalService) => Promise<LocalStatus>
  channelConversations: (service: LocalService) => Promise<LocalConversation[]>
  channelMessages: (
    service: LocalService,
    id: string,
    limit: number
  ) => Promise<LocalMessage[]>
  channelSend: (
    service: LocalService,
    id: string,
    text: string,
    handle?: string,
    actionId?: string,
    accountId?: string
  ) => Promise<unknown>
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
