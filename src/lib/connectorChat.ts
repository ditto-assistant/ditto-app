/**
 * Native connector chat view — pure helpers.
 *
 * The v5 connector-threads API returns per-message rows (newest-first pages).
 * This module turns those pages into the flat, decorated list the
 * V2ConnectorChatSurface renders: oldest→newest order, same-sender
 * continuation grouping, day separators, run-boundary timestamps, plus the
 * composer gating matrix and the native-vs-legacy surface decision. Pure so
 * every branch is unit-testable without mounting the surface.
 */

import type {
  Connection,
  ConnectionCapabilities,
  ConnectorAttachment,
  ConnectorMessage,
  ConnectorMessagesPage,
  ConnectorSendMode,
} from "@/api/connectors"
import type { ConnectorPlatform } from "@/lib/connectorTranscript"

/** Same sender within this window renders as a continuation (no name/avatar). */
export const CONNECTOR_CONTINUATION_WINDOW_MS = 5 * 60 * 1000

/** A connection whose last sync is older than this gets one auto-sync on open. */
export const CONNECTOR_SYNC_STALE_MS = 2 * 60 * 1000

const PLATFORMS: readonly ConnectorPlatform[] = ["slack", "telegram", "discord"]

export function connectorPlatformForProvider(
  provider: string | undefined
): ConnectorPlatform {
  const raw = provider?.toLowerCase() ?? ""
  return (PLATFORMS as readonly string[]).includes(raw)
    ? (raw as ConnectorPlatform)
    : "unknown"
}

/**
 * Flatten newest-first pages (each page itself newest-first) into one
 * oldest→newest list, deduped by row id. Dedupe matters because a 15s poll of
 * page one can overlap the boundary of an older page fetched earlier, and
 * because an optimistic send may briefly coexist with its reconciled row.
 */
export function flattenConnectorPages(
  pages: readonly ConnectorMessagesPage[] | undefined
): ConnectorMessage[] {
  if (!pages || pages.length === 0) return []
  const seen = new Set<string>()
  const out: ConnectorMessage[] = []
  // Oldest page last, oldest message last within a page — walk both backwards.
  for (let p = pages.length - 1; p >= 0; p--) {
    const page = pages[p]
    for (let m = page.messages.length - 1; m >= 0; m--) {
      const message = page.messages[m]
      if (seen.has(message.id)) continue
      seen.add(message.id)
      out.push(message)
    }
  }
  return out
}

const sameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate()

/** "Today", "Yesterday", "Aug 28", or "Aug 28, 2025" across a year boundary. */
export function connectorDayLabel(date: Date, now: Date = new Date()): string {
  if (sameDay(date, now)) return "Today"
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  yesterday.setDate(yesterday.getDate() - 1)
  if (sameDay(date, yesterday)) return "Yesterday"
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  })
}

export function connectorTimeLabel(date: Date): string {
  return date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })
}

export interface ConnectorChatItem {
  message: ConnectorMessage
  /** Parsed sentAt; invalid dates collapse to epoch so rendering never throws. */
  sentAt: Date
  /**
   * Continues the previous message: same sender, same side, same day, within
   * the continuation window. Suppresses the repeated name/avatar and tightens
   * the gap — the grouping that makes a stream read as a conversation.
   */
  continuation: boolean
  /** Day-separator label rendered above this message, or null. */
  daySeparator: string | null
  /** Last message of a sender run — where the subtle timestamp renders. */
  endOfRun: boolean
}

const senderKey = (m: ConnectorMessage): string =>
  `${m.isFromSelf ? "self" : "peer"}:${m.senderId || m.senderName}`

const parseSentAt = (raw: string): Date => {
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed
}

/**
 * Decorate an oldest→newest message list with grouping, day separators, and
 * run-boundary timestamp flags.
 */
export function buildConnectorChatItems(
  messages: readonly ConnectorMessage[],
  now: Date = new Date()
): ConnectorChatItem[] {
  const items: ConnectorChatItem[] = []
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]
    const sentAt = parseSentAt(message.sentAt)
    const prev = items[items.length - 1]
    const newDay = !prev || !sameDay(prev.sentAt, sentAt)
    const continuation =
      !!prev &&
      !newDay &&
      senderKey(prev.message) === senderKey(message) &&
      sentAt.getTime() - prev.sentAt.getTime() <=
        CONNECTOR_CONTINUATION_WINDOW_MS
    items.push({
      message,
      sentAt,
      continuation,
      daySeparator: newDay ? connectorDayLabel(sentAt, now) : null,
      endOfRun: true, // provisional; corrected below when the run continues
    })
    if (prev && continuation) prev.endOfRun = false
  }
  return items
}

// ---------------------------------------------------------------------------
// Composer gating
// ---------------------------------------------------------------------------

export type ConnectorComposerReason =
  | "ready"
  | "flag-off" // chat_connectors off — surface shouldn't even exist, belt+braces
  | "send-flag-off" // chat_connectors_send off
  | "cannot-send" // connection capabilities.canSend false
  | "no-connection" // no live connection matches the thread's provider

export interface ConnectorComposerState {
  enabled: boolean
  reason: ConnectorComposerReason
  /** User-facing explanation for a disabled composer ("" when enabled). */
  hint: string
}

/**
 * The full composer gating matrix. Order matters: the feature flags own the
 * rollout story, so they win over per-connection capability hints.
 */
export function connectorComposerState(opts: {
  connectorsEnabled: boolean
  sendEnabled: boolean
  connection: Pick<Connection, "capabilities"> | null | undefined
}): ConnectorComposerState {
  if (!opts.connectorsEnabled) {
    return {
      enabled: false,
      reason: "flag-off",
      hint: "Chat connectors are not enabled for this account",
    }
  }
  if (!opts.sendEnabled) {
    return {
      enabled: false,
      reason: "send-flag-off",
      hint: "Sending not enabled",
    }
  }
  if (!opts.connection) {
    return {
      enabled: false,
      reason: "no-connection",
      hint: "Connect this app to send messages",
    }
  }
  const capabilities: ConnectionCapabilities | undefined =
    opts.connection.capabilities
  if (!capabilities?.canSend) {
    return {
      enabled: false,
      reason: "cannot-send",
      hint: capabilities?.sendHint || "Sending is read-only for this app",
    }
  }
  return { enabled: true, reason: "ready", hint: "" }
}

export function connectorComposerPlaceholder(chat: string | undefined): string {
  const target = chat?.trim()
  return target ? `Message ${target}` : "Message"
}

/**
 * The header's sync-status flavor. `webhook` is called out honestly — the
 * message posts as the user via a bot webhook, not from their own account —
 * and everything else collapses to plain read+send vs read-only. A composer
 * that is disabled for ANY reason reads as read-only regardless of sendMode.
 */
export type ConnectorSendStatus =
  | "read-send"
  | "read-send-webhook"
  | "read-only"

export function connectorSendStatus(opts: {
  composerEnabled: boolean
  sendMode: ConnectorSendMode | undefined
}): ConnectorSendStatus {
  if (!opts.composerEnabled || opts.sendMode === "read_only") return "read-only"
  return opts.sendMode === "webhook" ? "read-send-webhook" : "read-send"
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

/** An image the backend can serve renders inline; everything else is a chip. */
export function connectorAttachmentIsInlineImage(
  attachment: ConnectorAttachment
): boolean {
  return attachment.type === "image" && attachment.url.length > 0
}

/** Chip label: the platform filename, or a generic fallback. */
export function connectorAttachmentLabel(
  attachment: ConnectorAttachment
): string {
  return attachment.name || "Attachment"
}

/**
 * Whether the message has text worth a bubble. Attachment-only messages
 * (text "") render their attachments alone — never an empty bubble.
 */
export function connectorMessageHasText(
  message: Pick<ConnectorMessage, "text">
): boolean {
  return message.text.trim().length > 0
}

// ---------------------------------------------------------------------------
// Native-vs-legacy surface decision
// ---------------------------------------------------------------------------

export type ConnectorSurfaceDecision = "pending" | "native" | "legacy"

/**
 * Whether an external connector thread gets the native per-message view.
 * Empty first page → legacy (connections synced before per-message storage
 * have no rows); error → legacy so a missing/broken endpoint degrades to the
 * exact behavior that shipped before this surface existed.
 */
export function connectorSurfaceDecision(opts: {
  isSuccess: boolean
  isError: boolean
  messageCount: number
}): ConnectorSurfaceDecision {
  if (opts.isError) return "legacy"
  if (!opts.isSuccess) return "pending"
  return opts.messageCount > 0 ? "native" : "legacy"
}

/**
 * Pick the live connection backing a connector thread. Prefers an `active`
 * connection over errored/disconnected ones so capability gating reflects the
 * connection that would actually carry a send.
 */
export function connectionForProvider(
  connections: readonly Connection[],
  provider: string | undefined
): Connection | null {
  if (!provider) return null
  const matches = connections.filter(
    (c) => c.provider.toLowerCase() === provider.toLowerCase()
  )
  if (matches.length === 0) return null
  return matches.find((c) => c.status === "active") ?? matches[0]
}

/**
 * True when the connection's last sync is older than the staleness window.
 *
 * `lastSyncedAt` is a Date straight off the Zod parse, but the persisted
 * query cache (PersistQueryClientProvider) rehydrates it as an ISO STRING
 * after a reload — coerce rather than trust the static type, or the first
 * connector thread opened on a warm cache throws.
 */
export function connectionSyncIsStale(
  connection: Pick<Connection, "lastSyncedAt">,
  now: Date = new Date(),
  staleMs: number = CONNECTOR_SYNC_STALE_MS
): boolean {
  const last: unknown = connection.lastSyncedAt
  if (!last) return true
  const lastMs =
    last instanceof Date ? last.getTime() : Date.parse(String(last))
  if (Number.isNaN(lastMs)) return true
  return now.getTime() - lastMs > staleMs
}
