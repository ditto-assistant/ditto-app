import { createMemo, createRoot, createSignal } from "solid-js"
import type { Connection } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import type { DesktopChannelBridge } from "@/types/desktopChannels"
import { recordConnectorTyping } from "@/lib/connectorTyping"
import {
  canSendLocally,
  isLocalSessionID,
  type LocalConversation,
  localError,
  type LocalSelection,
  type LocalService,
  localServiceName,
  localServices,
  localSessionID,
  type LocalStatus,
} from "./local-chat-model"
export { isLocalSessionID, localServiceName, localServices }
export const bridge = () =>
  window.dittoDesktop?.channels as DesktopChannelBridge
interface ChannelState {
  status?: LocalStatus
  rows: LocalConversation[]
  loading?: boolean
  error?: string
}
export const [channels, setChannels] = createSignal<
  Partial<Record<LocalService, ChannelState>>
>({})
export const [localSelection, setLocalSelection] =
  createSignal<LocalSelection | null>(null)
export const clearLocalSelection = () => setLocalSelection(null)
const update = (service: LocalService, value: Partial<ChannelState>) =>
  setChannels((current) => ({
    ...current,
    [service]: { rows: [], ...current[service], ...value },
  }))
const flights = new Map<LocalService, Promise<void>>()
export async function refreshChannel(service: LocalService): Promise<void> {
  if (flights.has(service)) return flights.get(service)
  const request = (async () => {
    update(service, { loading: true, error: "" })
    try {
      const status = await bridge().channelStatus(service)
      update(service, {
        status,
        rows: status.connected ? (channels()[service]?.rows ?? []) : [],
      })
      const rows = status.connected
        ? await bridge().channelConversations(service)
        : []
      // Preserve an active conversation's optimistic read state while an
      // earlier directory fetch resolves.
      const current = localSelection()
      const activeConversation =
        current?.service === service ? current.conversation : undefined
      const preserveRead = (row: LocalConversation): LocalConversation => {
        if (
          !activeConversation ||
          row.id !== activeConversation.id ||
          activeConversation.hasUnread !== false
        )
          return row
        if (
          activeConversation.lastReadMessageId &&
          row.lastMessageId &&
          row.lastMessageId !== activeConversation.lastReadMessageId
        )
          return row
        return {
          ...row,
          hasUnread: false,
          mentionCount: 0,
          ...(activeConversation.lastReadMessageId
            ? { lastReadMessageId: activeConversation.lastReadMessageId }
            : {}),
        }
      }
      const nextRows = rows.map(preserveRead)
      update(service, { rows: nextRows })
      if (activeConversation) {
        const refreshed = nextRows.find((r) => r.id === activeConversation.id)
        if (refreshed) setLocalSelection({ service, conversation: refreshed })
      }
    } catch (error) {
      update(service, { error: localError(error) })
    } finally {
      update(service, { loading: false })
    }
  })()
  flights.set(service, request)
  try {
    await request
  } finally {
    flights.delete(service)
  }
}

export function upsertLocalConversation(
  service: LocalService,
  conversation: LocalConversation
): void {
  setChannels((current) => {
    const existing = current[service]
    const rows = existing?.rows ?? []
    const idx = rows.findIndex((r) => r.id === conversation.id)
    const nextRows =
      idx >= 0
        ? rows.map((r, i) => (i === idx ? { ...r, ...conversation } : r))
        : [conversation, ...rows]
    return {
      ...current,
      [service]: { ...existing, rows: nextRows },
    }
  })
}

export function markLocalConversationRead(
  service: LocalService,
  conversationId: string,
  messageId?: string
): void {
  setChannels((current) => {
    const existing = current[service]
    if (!existing) return current
    return {
      ...current,
      [service]: {
        ...existing,
        rows: existing.rows.map((row) =>
          row.id === conversationId
            ? {
                ...row,
                hasUnread: false,
                mentionCount: 0,
                ...(messageId ? { lastReadMessageId: messageId } : {}),
              }
            : row
        ),
      },
    }
  })
  const selected = localSelection()
  if (
    selected?.service === service &&
    selected.conversation?.id === conversationId
  ) {
    setLocalSelection({
      service,
      conversation: {
        ...selected.conversation,
        hasUnread: false,
        mentionCount: 0,
        ...(messageId ? { lastReadMessageId: messageId } : {}),
      },
    })
  }
}

export function openLocalConversation(
  service: LocalService,
  conversation: LocalConversation
): void {
  upsertLocalConversation(service, conversation)
  setLocalSelection({ service, conversation })
  const accountId = channels()[service]?.status?.user?.id || ""
  if (
    service === "discord" &&
    conversation.hasUnread &&
    conversation.lastMessageId &&
    accountId &&
    bridge()?.channelAck
  ) {
    markLocalConversationRead(
      service,
      conversation.id,
      conversation.lastMessageId
    )
    void bridge()
      .channelAck?.(
        service,
        conversation.id,
        conversation.lastMessageId,
        accountId
      )
      .catch(() => {})
  }
}

let initialized = false
const directoryTimers = new Map<LocalService, ReturnType<typeof setTimeout>>()

export function initializeLocalChannels() {
  if (initialized || !bridge()) return
  initialized = true
  // Opening the shared app must not restore provider credentials implicitly.
  // Managing a local service is the first explicit native account access.
  bridge().onChannelEvent((event) => {
    if (
      [
        "connection.ready",
        "login.completed",
        "connection.status",
        "connection.error",
        "login.failed",
      ].includes(event.event)
    ) {
      void refreshChannel(event.service)
      return
    }
    if (event.event === "directory.changed") {
      clearTimeout(directoryTimers.get(event.service))
      directoryTimers.set(
        event.service,
        setTimeout(() => void refreshChannel(event.service), 600)
      )
      return
    }
    if (event.event === "channel.ack" && event.data?.channelId) {
      markLocalConversationRead(
        event.service,
        event.data.channelId,
        event.data.messageId
      )
      return
    }
    if (
      event.event === "typing.started" &&
      event.data?.channelId &&
      event.data.userId
    ) {
      recordConnectorTyping([
        {
          sessionId: localSessionID(event.service, event.data.channelId),
          senderId: event.data.userId,
          senderName: event.data.displayName || "Someone",
          action: "typing",
          expiresInMs: 10_000,
        },
      ])
      return
    }
    if (event.event === "message.created" && event.data?.channelId) {
      const channelId = event.data.channelId
      const msgId = event.data.id
      const ts =
        typeof event.data.timestamp === "string" ? event.data.timestamp : ""
      const isSelf = event.data.author?.isSelf === true
      const active = localSelection()
      const isViewing =
        active?.service === event.service &&
        active.conversation?.id === channelId &&
        !document.hidden
      setChannels((current) => {
        const existing = current[event.service]
        if (!existing) return current
        const found = existing.rows.some((r) => r.id === channelId)
        if (!found) {
          // A brand-new DM or channel arrived that isn't in our directory yet.
          clearTimeout(directoryTimers.get(event.service))
          directoryTimers.set(
            event.service,
            setTimeout(() => void refreshChannel(event.service), 500)
          )
          return current
        }
        return {
          ...current,
          [event.service]: {
            ...existing,
            rows: existing.rows.map((row) =>
              row.id === channelId
                ? {
                    ...row,
                    ...(msgId ? { lastMessageId: msgId } : {}),
                    ...(ts ? { latestMessageAt: ts } : {}),
                    mentionCount:
                      !isSelf &&
                      !isViewing &&
                      event.data?.mentions?.some((mention) => mention.isSelf)
                        ? (row.mentionCount ?? 0) + 1
                        : row.mentionCount,
                    hasUnread: isSelf || isViewing ? false : true,
                  }
                : row
            ),
          },
        }
      })
    }
  })
}
// Module-lifetime derivations, owned by their own root rather than whichever
// component first imports this module.
export const localSessions = createRoot(() =>
  createMemo<Session[]>(() =>
    localServices.flatMap((service) =>
      (channels()[service]?.rows ?? []).map((row) => ({
        id: localSessionID(service, row.id),
        type: "external" as const,
        title: [row.title || "Untitled chat", row.guildName]
          .filter(Boolean)
          .join(" · "),
        status: "active",
        pinned: false,
        createdAt: row.latestMessageAt || "",
        updatedAt: row.latestMessageAt || "",
        metadata: {
          provider: service,
          connector: localServiceName(service),
          source: "desktop-local",
          threadId: row.id,
          threadKind: row.kind,
          chat: row.title,
          contactHandle: row.handle,
        },
      }))
    )
  )
)
export const localHeaderSession = createRoot(() =>
  createMemo(() => {
    const selected = localSelection()
    return selected?.conversation
      ? (localSessions().find(
          (session) =>
            session.id ===
            localSessionID(selected.service, selected.conversation!.id)
        ) ?? null)
      : null
  })
)

export function localConnection(session: Session): Connection | null {
  const selection = localSelection()
  if (
    !selection?.conversation ||
    session.id !== localSessionID(selection.service, selection.conversation.id)
  )
    return null
  return {
    id: `desktop-local:${selection.service}`,
    provider: selection.service,
    name: localServiceName(selection.service),
    displayName: channels()[selection.service]?.status?.user?.displayName || "",
    status: channels()[selection.service]?.status?.connected
      ? "active"
      : "disconnected",
    graphId: "",
    agentId: "",
    logoKey: selection.service,
    messageCount: 0,
    isCatchingUp: false,
    lastError: "",
    capabilities: {
      canSend:
        !!channels()[selection.service]?.status?.connected &&
        canSendLocally(selection),
      canSendTyping:
        selection.service === "discord" &&
        !!channels()[selection.service]?.status?.connected,
      sendHint: canSendLocally(selection)
        ? "Sends as you from this Mac"
        : "This iMessage group is read-only on this Mac",
      sendMode: "user",
    },
  }
}
export function openLocalSession(id: string): boolean {
  const session = localSessions().find((row) => row.id === id)
  if (!session) return false
  const service = session.metadata!.provider as LocalService
  const conversation = channels()[service]?.rows.find(
    (row) => localSessionID(service, row.id) === id
  )
  if (!conversation) return false
  openLocalConversation(service, conversation)
  return true
}
