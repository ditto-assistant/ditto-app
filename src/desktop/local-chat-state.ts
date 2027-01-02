import { createMemo, createRoot, createSignal } from "solid-js"
import type { Connection } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import type { DesktopChannelBridge } from "@/types/desktopChannels"
import { recordConnectorTyping } from "@/lib/connectorTyping"
import {
  canSendLocally,
  connectedLocalAccounts,
  isLocalSessionID,
  localAccountShortLabel,
  type LocalConversation,
  localError,
  type LocalSelection,
  type LocalService,
  localServiceName,
  localServices,
  localSessionID,
  type LocalStatus,
} from "./local-chat-model"
import { observeDiscordHealth } from "./discord-health"
import { touchLocalChatForSync } from "./chat-sync-touch"
export { isLocalSessionID, localServiceName, localServices }
export const bridge = () =>
  window.dittoDesktop?.channels as DesktopChannelBridge
interface ChannelState {
  status?: LocalStatus
  /** The desktop channel bridge instance that produced `status`. */
  bridge?: DesktopChannelBridge
  rows: LocalConversation[]
  loading?: boolean
  error?: string
  /** Set only when `channelStatus` itself fails, distinct from directory-listing errors. */
  statusError?: string
}
export const [channels, setChannels] = createSignal<
  Partial<Record<LocalService, ChannelState>>
>({})
const [localSelection, setLocalSelectionRaw] =
  createSignal<LocalSelection | null>(null)
export { localSelection }
export const DISCORD_BOT_ACCOUNT_FILTER = "bot:ditto"
export const [discordAccountFilter, setDiscordAccountFilter] =
  createSignal<string>("all")
export const [pendingAddAccountRequest, setPendingAddAccountRequest] =
  createSignal<{ service: LocalService; seq: number } | null>(null)
let addAccountRequestSeq = 0
export function setLocalSelection(
  next:
    | LocalSelection
    | null
    | ((prev: LocalSelection | null) => LocalSelection | null)
): void {
  const resolved = typeof next === "function" ? next(localSelection()) : next
  const pending = pendingAddAccountRequest()
  if (
    pending &&
    (!resolved ||
      resolved.service !== pending.service ||
      Boolean(resolved.conversation))
  ) {
    setPendingAddAccountRequest(null)
  }
  setLocalSelectionRaw(resolved)
}
export function requestAddLocalAccount(service: LocalService): void {
  addAccountRequestSeq += 1
  const current = localSelection()
  if (current?.service !== service || current.conversation) {
    setLocalSelectionRaw({ service })
  }
  setPendingAddAccountRequest({ service, seq: addAccountRequestSeq })
}
export function clearPendingAddAccountRequest(seq: number): void {
  setPendingAddAccountRequest((current) =>
    current?.seq === seq ? null : current
  )
}
export const clearLocalSelection = () => {
  setLocalSelection(null)
}
const update = (service: LocalService, value: Partial<ChannelState>) =>
  setChannels((current) => ({
    ...current,
    [service]: { rows: [], ...current[service], ...value },
  }))

function sameConversation(
  row: LocalConversation,
  conversationId: string,
  accountId?: string
): boolean {
  if (row.id !== conversationId) return false
  if (accountId && row.accountId) return row.accountId === accountId
  // Do not let an unscoped event (no accountId) match an account-tagged row
  // when multiple accounts could share the same channelId.
  if (!accountId && row.accountId) return false
  return true
}

interface ConversationIndex {
  byScopedKey: Map<string, LocalConversation>
  byUnscopedId: Map<string, LocalConversation>
}

function indexConversations(rows: LocalConversation[]): ConversationIndex {
  const byScopedKey = new Map<string, LocalConversation>()
  const byUnscopedId = new Map<string, LocalConversation>()
  for (const row of rows) {
    if (row.accountId) {
      const key = `${row.accountId}\0${row.id}`
      if (!byScopedKey.has(key)) byScopedKey.set(key, row)
    } else if (!byUnscopedId.has(row.id)) {
      byUnscopedId.set(row.id, row)
    }
  }
  return { byScopedKey, byUnscopedId }
}

function lookupIndexedConversation(
  index: ConversationIndex,
  conversationId: string,
  accountId?: string
): LocalConversation | undefined {
  if (accountId) {
    return (
      index.byScopedKey.get(`${accountId}\0${conversationId}`) ??
      index.byUnscopedId.get(conversationId)
    )
  }
  return index.byUnscopedId.get(conversationId)
}

function conversationFieldsUnchanged(
  existing: LocalConversation,
  incoming: LocalConversation
): boolean {
  if (existing === incoming) return true
  const keys = Object.keys(incoming) as (keyof LocalConversation)[]
  for (const key of keys) {
    if (existing[key] !== incoming[key]) return false
  }
  return true
}

export function resolveConversationAccountId(
  service: LocalService,
  conversation?: LocalConversation
): string {
  if (conversation?.accountId) return conversation.accountId
  const connected = connectedLocalAccounts(channels()[service]?.status)
  if (connected.length === 1) return connected[0].accountId
  // Never pick an implicit default when multiple accounts are connected.
  return ""
}

function isNewerSnowflake(candidate?: string, current?: string): boolean {
  if (!candidate) return false
  if (!current) return true
  if (/^\d+$/.test(candidate) && /^\d+$/.test(current)) {
    if (candidate.length !== current.length)
      return candidate.length > current.length
    return candidate > current
  }
  return candidate > current
}

const flights = new Map<
  LocalService,
  { bridge: DesktopChannelBridge; promise: Promise<void> }
>()
const pendingRefreshes = new Set<LocalService>()
export async function refreshChannel(
  service: LocalService,
  options?: { queueIfInFlight?: boolean }
): Promise<void> {
  const activeBridge = bridge()
  if (!activeBridge) return
  const existingFlight = flights.get(service)
  if (existingFlight && existingFlight.bridge === activeBridge) {
    if (options?.queueIfInFlight !== false) {
      pendingRefreshes.add(service)
    }
    return existingFlight.promise
  }
  pendingRefreshes.delete(service)
  let flightEntry!: { bridge: DesktopChannelBridge; promise: Promise<void> }
  const request = (async () => {
    update(service, { loading: true, error: "", statusError: "" })
    let statusResolved = false
    try {
      const status = await activeBridge.channelStatus(service)
      if (bridge() !== activeBridge) return
      statusResolved = true
      const connected = connectedLocalAccounts(status)
      update(service, {
        status,
        bridge: activeBridge,
        rows: status.connected ? (channels()[service]?.rows ?? []) : [],
      })
      if (
        service === "discord" &&
        discordAccountFilter() !== "all" &&
        discordAccountFilter() !== DISCORD_BOT_ACCOUNT_FILTER &&
        !connected.some((acct) => acct.accountId === discordAccountFilter())
      ) {
        setDiscordAccountFilter("all")
      }
      let rows: LocalConversation[] = []
      let partialError = ""
      if (status.connected) {
        if (
          (service === "discord" || service === "slack") &&
          connected.length > 1
        ) {
          let failedCount = 0
          let firstError: unknown = null
          const perAccount = await Promise.all(
            connected.map(async (acct) => {
              try {
                const list = await activeBridge.channelConversations(
                  service,
                  acct.accountId
                )
                return {
                  accountId: acct.accountId,
                  rows: (Array.isArray(list) ? list : []).map((row) => ({
                    ...row,
                    accountId: row.accountId || acct.accountId,
                  })),
                }
              } catch (err) {
                failedCount += 1
                if (firstError === null) firstError = err
                return { accountId: acct.accountId, rows: null }
              }
            })
          )
          if (bridge() !== activeBridge) return
          if (failedCount === connected.length && firstError !== null) {
            throw firstError
          }
          if (firstError !== null) {
            partialError = localError(firstError)
          }
          const latestRows = channels()[service]?.rows ?? []
          rows = perAccount.flatMap((entry) =>
            entry.rows !== null
              ? entry.rows
              : latestRows.filter((row) => row.accountId === entry.accountId)
          )
        } else {
          rows = await activeBridge.channelConversations(service)
          if (bridge() !== activeBridge) return
        }
      }
      // Preserve optimistic read state and any newer realtime message activity
      // that arrived while this directory fetch was in flight. Compute inside
      // setChannels so queued Solid 2 state updates are never overwritten.
      const current = localSelection()
      const activeConversation =
        current?.service === service ? current.conversation : undefined
      let nextRows: LocalConversation[] = rows
      setChannels((currentChannels) => {
        const latestRows = currentChannels[service]?.rows ?? []
        const latestIndex =
          latestRows.length > 0 ? indexConversations(latestRows) : null
        const preserveLiveState = (
          row: LocalConversation
        ): LocalConversation => {
          let merged = row
          const liveRow = latestIndex
            ? lookupIndexedConversation(latestIndex, row.id, row.accountId)
            : undefined
          if (liveRow) {
            const liveHasNewerMsg = isNewerSnowflake(
              liveRow.lastMessageId,
              merged.lastMessageId
            )
            const liveTs = Date.parse(liveRow.latestMessageAt || "") || 0
            const mergedTs = Date.parse(merged.latestMessageAt || "") || 0
            if (liveHasNewerMsg || liveTs > mergedTs) {
              merged = {
                ...merged,
                ...(liveHasNewerMsg && liveRow.lastMessageId
                  ? { lastMessageId: liveRow.lastMessageId }
                  : {}),
                ...(liveTs > mergedTs && liveRow.latestMessageAt
                  ? { latestMessageAt: liveRow.latestMessageAt }
                  : {}),
                ...(liveRow.hasUnread === false
                  ? {
                      hasUnread: false,
                      mentionCount: 0,
                      ...(liveRow.lastReadMessageId
                        ? { lastReadMessageId: liveRow.lastReadMessageId }
                        : {}),
                    }
                  : liveRow.hasUnread
                    ? { hasUnread: true }
                    : {}),
                ...(liveRow.hasUnread !== false &&
                liveRow.mentionCount &&
                liveRow.mentionCount > (merged.mentionCount ?? 0)
                  ? { mentionCount: liveRow.mentionCount }
                  : {}),
              }
            } else if (
              liveRow.hasUnread === false &&
              (!merged.lastMessageId ||
                merged.lastMessageId === liveRow.lastMessageId ||
                merged.lastMessageId === liveRow.lastReadMessageId)
            ) {
              merged = {
                ...merged,
                hasUnread: false,
                mentionCount: 0,
                ...(liveRow.lastReadMessageId
                  ? { lastReadMessageId: liveRow.lastReadMessageId }
                  : {}),
              }
            }
          }
          if (
            !activeConversation ||
            !sameConversation(
              merged,
              activeConversation.id,
              activeConversation.accountId
            ) ||
            activeConversation.hasUnread !== false
          )
            return merged
          if (
            activeConversation.lastReadMessageId &&
            merged.lastMessageId &&
            merged.lastMessageId !== activeConversation.lastReadMessageId
          )
            return merged
          return {
            ...merged,
            hasUnread: false,
            mentionCount: 0,
            ...(activeConversation.lastReadMessageId
              ? { lastReadMessageId: activeConversation.lastReadMessageId }
              : {}),
          }
        }
        nextRows = rows.map(preserveLiveState)
        return {
          ...currentChannels,
          [service]: {
            ...currentChannels[service],
            rows: nextRows,
            ...(partialError ? { error: partialError } : {}),
          },
        }
      })
      if (activeConversation) {
        const refreshed = nextRows.find((r) =>
          sameConversation(
            r,
            activeConversation.id,
            activeConversation.accountId
          )
        )
        if (refreshed) {
          setLocalSelection({ service, conversation: refreshed })
        } else if (
          activeConversation.accountId &&
          !connected.some((a) => a.accountId === activeConversation.accountId)
        ) {
          setLocalSelection({ service })
        }
      }
    } catch (error) {
      if (bridge() !== activeBridge) return
      const message = localError(error)
      update(service, {
        error: message,
        ...(statusResolved ? {} : { statusError: message }),
      })
    } finally {
      if (flights.get(service) === flightEntry) {
        setChannels((current) =>
          current[service]
            ? { ...current, [service]: { ...current[service], loading: false } }
            : current
        )
      }
    }
  })()
  flightEntry = { bridge: activeBridge, promise: request }
  flights.set(service, flightEntry)
  try {
    await request
  } finally {
    if (flights.get(service) === flightEntry) {
      flights.delete(service)
      if (pendingRefreshes.has(service) && bridge()) {
        pendingRefreshes.delete(service)
        void refreshChannel(service)
      }
    }
  }
}

export function touchLocalConversationActivity(
  service: LocalService,
  conversationId: string,
  options: {
    accountId?: string
    messageId?: string
    timestamp?: string
    isSelf?: boolean
    isViewing?: boolean
    isMention?: boolean
    provisionalDM?: {
      title?: string
      avatarUrl?: string
      handle?: string
    }
  }
): boolean {
  const { accountId, messageId, isSelf, isViewing, isMention, provisionalDM } =
    options
  const ts = options.timestamp || new Date().toISOString()
  let found = false
  setChannels((current) => {
    const existing = current[service]
    if (!existing) return current
    found = existing.rows.some((r) =>
      sameConversation(r, conversationId, accountId)
    )
    if (!found) {
      if (service === "discord" && provisionalDM) {
        const row: LocalConversation = {
          id: conversationId,
          ...(accountId ? { accountId } : {}),
          title: provisionalDM.title || "Direct Message",
          kind: "direct",
          ...(provisionalDM.avatarUrl
            ? { avatarUrl: provisionalDM.avatarUrl }
            : {}),
          ...(provisionalDM.handle ? { handle: provisionalDM.handle } : {}),
          ...(messageId ? { lastMessageId: messageId } : {}),
          latestMessageAt: ts,
          hasUnread: isSelf || isViewing ? false : true,
          mentionCount: !isSelf && !isViewing && isMention ? 1 : 0,
        }
        return {
          ...current,
          [service]: {
            ...existing,
            rows: [row, ...existing.rows],
          },
        }
      }
      return current
    }
    return {
      ...current,
      [service]: {
        ...existing,
        rows: existing.rows.map((row) =>
          sameConversation(row, conversationId, accountId)
            ? {
                ...row,
                ...(messageId && isNewerSnowflake(messageId, row.lastMessageId)
                  ? { lastMessageId: messageId }
                  : {}),
                ...(ts ? { latestMessageAt: ts } : {}),
                mentionCount:
                  !isSelf && !isViewing && isMention
                    ? (row.mentionCount ?? 0) + 1
                    : isSelf || isViewing
                      ? 0
                      : row.mentionCount,
                hasUnread: isSelf || isViewing ? false : true,
              }
            : row
        ),
      },
    }
  })
  return found
}

export function upsertLocalConversation(
  service: LocalService,
  conversation: LocalConversation
): void {
  setChannels((current) => {
    const existing = current[service]
    const rows = existing?.rows ?? []
    const idx = rows.findIndex((r) =>
      sameConversation(r, conversation.id, conversation.accountId)
    )
    if (idx >= 0 && conversationFieldsUnchanged(rows[idx], conversation)) {
      return current
    }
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
  messageId?: string,
  accountId?: string
): void {
  setChannels((current) => {
    const existing = current[service]
    if (!existing) return current
    return {
      ...current,
      [service]: {
        ...existing,
        rows: existing.rows.map((row) =>
          sameConversation(row, conversationId, accountId)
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
    selected.conversation &&
    sameConversation(selected.conversation, conversationId, accountId)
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
  setPendingAddAccountRequest(null)
  const accountId = resolveConversationAccountId(service, conversation)
  const shouldMarkRead = Boolean(
    service === "discord" &&
    conversation.hasUnread &&
    conversation.lastMessageId &&
    accountId
  )
  const shouldAckDiscord = shouldMarkRead && Boolean(bridge()?.channelAck)
  const targetConversation: LocalConversation = shouldMarkRead
    ? {
        ...conversation,
        hasUnread: false,
        mentionCount: 0,
        lastReadMessageId: conversation.lastMessageId,
      }
    : conversation
  upsertLocalConversation(service, targetConversation)
  setLocalSelection({ service, conversation: targetConversation })
  if (
    (service === "discord" || service === "googlemessages") &&
    targetConversation.id
  ) {
    touchLocalChatForSync(
      service,
      targetConversation.id,
      accountId || targetConversation.accountId || undefined
    )
  }
  if (shouldAckDiscord && conversation.lastMessageId) {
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

let initializedBridge: DesktopChannelBridge | null = null
let unsubscribeChannelEvents: (() => void) | undefined
const directoryTimers = new Map<LocalService, ReturnType<typeof setTimeout>>()

export function initializeLocalChannels() {
  const currentBridge = bridge()
  if (
    !currentBridge ||
    typeof currentBridge.onChannelEvent !== "function" ||
    initializedBridge === currentBridge
  ) {
    return
  }
  unsubscribeChannelEvents?.()
  initializedBridge = currentBridge
  // Opening the shared app must not restore provider credentials implicitly.
  // Managing a local service is the first explicit native account access.
  unsubscribeChannelEvents = currentBridge.onChannelEvent((event) => {
    observeDiscordHealth(event)
    const eventAccountId = event.accountId || event.data?.accountId || ""
    if (event.event === "access.changed") {
      // A grant changed or the active Ditto account switched (machine-level
      // connectors). Re-read only services already opened, so this never
      // starts a sidecar or restores a session implicitly.
      if (channels()[event.service] !== undefined)
        void refreshChannel(event.service)
      return
    }
    if (
      ["connection.ready", "login.completed", "connection.status"].includes(
        event.event
      )
    ) {
      void refreshChannel(event.service)
      return
    }
    if (["connection.error", "login.failed"].includes(event.event)) {
      // Do not queue a trailing refresh when an error fires during an in-flight
      // status/restore check; otherwise a failing restore loops indefinitely.
      void refreshChannel(event.service, { queueIfInFlight: false })
      return
    }
    if (event.event === "directory.changed") {
      clearTimeout(directoryTimers.get(event.service))
      directoryTimers.set(
        event.service,
        setTimeout(() => void refreshChannel(event.service), 200)
      )
      return
    }
    if (event.event === "channel.ack" && event.data?.channelId) {
      markLocalConversationRead(
        event.service,
        event.data.channelId,
        event.data.messageId,
        eventAccountId || undefined
      )
      return
    }
    if (
      event.event === "typing.started" &&
      event.data?.channelId &&
      event.data.userId
    ) {
      const matchingRow = channels()[event.service]?.rows.find((row) =>
        sameConversation(
          row,
          event.data!.channelId!,
          eventAccountId || undefined
        )
      )
      recordConnectorTyping([
        {
          sessionId: localSessionID(
            event.service,
            event.data.channelId,
            matchingRow?.accountId || eventAccountId || undefined
          ),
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
      const isMention = Boolean(
        event.data?.mentions?.some((mention) => mention.isSelf)
      )
      const active = localSelection()
      const isViewing =
        active?.service === event.service &&
        !!active.conversation &&
        sameConversation(
          active.conversation,
          channelId,
          eventAccountId || undefined
        ) &&
        !document.hidden
      const provisionalDM =
        event.service === "discord" && !event.data.guildId
          ? {
              title:
                (!isSelf
                  ? event.data.author?.displayName || event.data.author?.handle
                  : undefined) || "Direct Message",
              avatarUrl: !isSelf ? event.data.author?.avatarUrl : undefined,
              handle: !isSelf ? event.data.author?.handle : undefined,
            }
          : undefined
      const found = touchLocalConversationActivity(event.service, channelId, {
        accountId: eventAccountId || undefined,
        messageId: msgId,
        timestamp: ts || undefined,
        isSelf,
        isViewing,
        isMention,
        provisionalDM,
      })
      if (!found) {
        // Enrich provisional DM or newly created channel metadata quickly in the background.
        clearTimeout(directoryTimers.get(event.service))
        directoryTimers.set(
          event.service,
          setTimeout(() => void refreshChannel(event.service), 150)
        )
      }
    }
  })
}
// Module-lifetime derivations, owned by their own root rather than whichever
// component first imports this module.
const sessionCacheByService = new Map<
  LocalService,
  WeakMap<LocalConversation, Session>
>()

function cachedLocalSession(
  service: LocalService,
  row: LocalConversation
): Session {
  let cache = sessionCacheByService.get(service)
  if (!cache) {
    cache = new WeakMap<LocalConversation, Session>()
    sessionCacheByService.set(service, cache)
  }
  const existing = cache.get(row)
  if (existing) return existing
  const created: Session = {
    id: localSessionID(service, row.id, row.accountId),
    type: "external",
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
      ...(row.accountId ? { accountId: row.accountId } : {}),
    },
  }
  cache.set(row, created)
  return created
}

export const localSessions = createRoot(() =>
  createMemo<Session[]>(() =>
    localServices.flatMap((service) =>
      (channels()[service]?.rows ?? []).map((row) =>
        cachedLocalSession(service, row)
      )
    )
  )
)
const localSessionsById = createRoot(() =>
  createMemo(
    () => new Map(localSessions().map((session) => [session.id, session]))
  )
)
export const localHeaderSession = createRoot(() =>
  createMemo(() => {
    const selected = localSelection()
    return selected?.conversation
      ? (localSessionsById().get(
          localSessionID(
            selected.service,
            selected.conversation.id,
            selected.conversation.accountId
          )
        ) ?? null)
      : null
  })
)

export function localConnection(session: Session): Connection | null {
  const selection = localSelection()
  if (
    !selection?.conversation ||
    session.id !==
      localSessionID(
        selection.service,
        selection.conversation.id,
        selection.conversation.accountId
      )
  )
    return null
  const status = channels()[selection.service]?.status
  const connected = connectedLocalAccounts(status)
  const targetAccountId = resolveConversationAccountId(
    selection.service,
    selection.conversation
  )
  const matchedAccount = targetAccountId
    ? connected.find((acct) => acct.accountId === targetAccountId)
    : undefined
  const accountConnected =
    connected.length > 0 ? Boolean(matchedAccount) : Boolean(status?.connected)
  const shortLabel = localAccountShortLabel(matchedAccount)
  const deviceNoun =
    selection.service === "googlemessages" ? "this computer" : "this Mac"
  const canSend = canSendLocally(selection, status)
  const sendHint = !canSend
    ? selection.service === "googlemessages"
      ? "Read-only access to recent texts. Attachments are unavailable."
      : `This ${localServiceName(selection.service)} group is read-only on ${deviceNoun}`
    : selection.service === "googlemessages" &&
        (status?.pairingMethod === "web" ||
          selection.conversation.pairingMethod === "web")
      ? status?.sendInDitto
        ? "Text only. Sends from Ditto."
        : "Text only. Confirm each send or enable sending in Account."
      : connected.length > 1 && shortLabel
        ? `Sends as ${shortLabel} from ${deviceNoun}`
        : `Sends as you from ${deviceNoun}`
  return {
    id: targetAccountId
      ? `desktop-local:${selection.service}:${targetAccountId}`
      : `desktop-local:${selection.service}`,
    provider: selection.service,
    name: localServiceName(selection.service),
    displayName:
      matchedAccount?.user?.displayName || status?.user?.displayName || "",
    status: accountConnected ? "active" : "disconnected",
    graphId: "",
    agentId: "",
    logoKey: selection.service,
    messageCount: 0,
    isCatchingUp: false,
    lastError: "",
    capabilities: {
      canSend: accountConnected && canSend,
      canSendTyping: selection.service === "discord" && accountConnected,
      sendHint,
      sendMode: "user",
    },
  }
}
export function openLocalSession(id: string): boolean {
  const session = localSessions().find((row) => row.id === id)
  if (!session) return false
  const service = session.metadata!.provider as LocalService
  const conversation = channels()[service]?.rows.find(
    (row) => localSessionID(service, row.id, row.accountId) === id
  )
  if (!conversation) return false
  openLocalConversation(service, conversation)
  return true
}
