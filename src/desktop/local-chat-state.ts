import { createMemo, createRoot, createSignal } from "solid-js"
import type { Connection } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import type { DesktopChannelBridge } from "@/types/desktopChannels"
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
      update(service, { rows })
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
let initialized = false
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
    )
      void refreshChannel(event.service)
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
  setLocalSelection({ service, conversation })
  return true
}
