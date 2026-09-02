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

import type { InfiniteData } from "@tanstack/solid-query"
import type {
  Connection,
  ConnectionCapabilities,
  ConnectorAttachment,
  ConnectorMessage,
  ConnectorMessagesPage,
  ConnectorSendMode,
} from "@/api/connectors"
import type { TokenUsage } from "@/api/LLM"
import {
  type ConnectorPlatform,
  parseConnectorSource,
  parseTranscriptHeader,
} from "@/lib/connectorTranscript"
import type { ContentV2, Memory } from "@/types/memory"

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
 * oldest→newest list, deduped by row id. Dedupe matters because a page-one
 * recovery fetch can overlap the boundary of an older page fetched earlier,
 * and because an optimistic send may briefly coexist with its reconciled row.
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

const connectorMessageIdentity = (message: ConnectorMessage): string =>
  message.clientActionId
    ? `action:${message.clientActionId}`
    : message.id
      ? `row:${message.id}`
      : `provider:${message.messageId}`

const newestConnectorMessageFirst = (
  left: ConnectorMessage,
  right: ConnectorMessage
): number => {
  const sentAt = Date.parse(right.sentAt) - Date.parse(left.sentAt)
  if (Number.isFinite(sentAt) && sentAt !== 0) return sentAt
  return right.id.localeCompare(left.id)
}

/**
 * Merge pushed canonical rows into already-hydrated infinite-query pages.
 * Existing optimistic rows reconcile by their durable client action id. New
 * rows enter the loaded page whose time range contains them; rows older than a
 * still-paginated tail stay out until that history page is requested.
 */
export function mergeConnectorMessagePages(
  data: InfiniteData<ConnectorMessagesPage>,
  incoming: readonly ConnectorMessage[]
): InfiniteData<ConnectorMessagesPage> {
  if (incoming.length === 0 || data.pages.length === 0) return data
  const pages = data.pages.map((page) => ({
    ...page,
    messages: [...page.messages],
  }))

  for (const message of incoming) {
    const identity = connectorMessageIdentity(message)
    let replaced = false
    for (const page of pages) {
      const index = page.messages.findIndex(
        (current) => connectorMessageIdentity(current) === identity
      )
      if (index < 0) continue
      page.messages[index] = message
      page.messages.sort(newestConnectorMessageFirst)
      replaced = true
      break
    }
    if (replaced) continue

    let destination = pages.find((page) => {
      const oldest = page.messages.at(-1)
      return !oldest || newestConnectorMessageFirst(message, oldest) <= 0
    })
    if (!destination) {
      const tail = pages.at(-1)
      if (!tail || tail.hasMore) continue
      destination = tail
    }
    destination.messages.push(message)
    destination.messages.sort(newestConnectorMessageFirst)
  }

  return { ...data, pages }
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

// ---------------------------------------------------------------------------
// Private "silent Ditto" exchanges
// ---------------------------------------------------------------------------

/**
 * One private user↔Ditto exchange on a connector session — a memory pair the
 * platform never sees. `pending` marks the in-flight optimistic exchange whose
 * `response` is still streaming.
 */
export interface ConnectorPrivateExchange {
  id: string
  prompt: string
  response: string
  /**
   * A Date when freshly mapped — but the persisted query cache
   * (PersistQueryClientProvider) rehydrates it as an ISO STRING after a
   * reload. Consumers must coerce (buildConnectorThreadItems does), the same
   * lesson as `connectionSyncIsStale` below.
   */
  sentAt: Date
  pending?: boolean
  /** Exact provider totals and billed cost for this private Ditto turn. */
  tokenUsage?: TokenUsage
}

const coerceDate = (value: Date | string): Date =>
  value instanceof Date ? value : parseSentAt(String(value))

// Prose part types the rail renders. "text/markdown" is the NORMAL stored
// type for Ditto's markdown prose, so a markdown-only exchange must not
// vanish from the rail on reload. Attachment pointers (originalFilename set,
// content is a URL) are the one text/markdown shape that is NOT prose.
const PROSE_PART_TYPES: ReadonlySet<string> = new Set(["text", "text/markdown"])

const pairTextContent = (parts: readonly ContentV2[] | undefined): string =>
  (parts ?? [])
    .filter(
      (part) =>
        PROSE_PART_TYPES.has(part.type) &&
        !part.originalFilename &&
        part.content.trim().length > 0
    )
    .map((part) => part.content.trim())
    .join("\n\n")

/**
 * Whether a memory pair on a connector session is a LEGACY synced-transcript
 * batch window rather than a private user↔Ditto exchange. Those pairs carry a
 * `chat:<provider>[:scope]` source tag, or (older rows) a synthetic first line
 * like `[slack · #frontend · 2026-08-06 21:44]`. They must never render in the
 * private rail — the per-message stream already shows that content.
 */
export function isConnectorBatchPair(
  pair: Pick<Memory, "source" | "input">
): boolean {
  if (parseConnectorSource(pair.source)) return true
  const text = pairTextContent(pair.input)
  const firstLine = text.split("\n", 1)[0]?.trim() ?? ""
  const header = parseTranscriptHeader(firstLine)
  // Require the `provider · scope` shape: a prompt that merely starts with a
  // one-word bracketed line ("[ok]") is not a batch header.
  return header !== null && header.channel !== undefined
}

/**
 * Map a conversation-history memory pair to a private exchange, or null for
 * pairs that don't belong in the private rail (legacy batch windows, and
 * pairs with no renderable text).
 */
export function connectorPrivateExchangeFromMemory(
  pair: Memory
): ConnectorPrivateExchange | null {
  if (isConnectorBatchPair(pair)) return null
  const prompt = pairTextContent(pair.input)
  const response = pairTextContent(pair.output)
  if (!prompt && !response) return null
  const sentAt =
    pair.timestamp instanceof Date
      ? pair.timestamp
      : parseSentAt(String(pair.timestamp))
  return { id: pair.id, prompt, response, sentAt, tokenUsage: pair.tokenUsage }
}

/** A decorated private exchange in the interleaved thread stream. */
export interface ConnectorPrivateItem {
  kind: "private"
  exchange: ConnectorPrivateExchange
  sentAt: Date
  /** Day-separator label rendered above this card, or null. */
  daySeparator: string | null
}

export type ConnectorPlatformItem = ConnectorChatItem & { kind: "platform" }

export type ConnectorThreadItem = ConnectorPlatformItem | ConnectorPrivateItem

/**
 * Interleave platform messages with private Ditto exchanges chronologically
 * and decorate the merged stream. Day separators are computed across BOTH
 * kinds (one "Today" header, wherever the day starts), but sender-run
 * continuation NEVER crosses a private card: a private exchange between two
 * platform messages breaks the run, so platform and private content can never
 * visually merge. Ties sort platform-first (a private question about a
 * message reads after it).
 */
export function buildConnectorThreadItems(
  messages: readonly ConnectorMessage[],
  privateExchanges: readonly ConnectorPrivateExchange[] = [],
  now: Date = new Date()
): ConnectorThreadItem[] {
  type Entry =
    | { kind: "platform"; message: ConnectorMessage; sentAt: Date }
    | { kind: "private"; exchange: ConnectorPrivateExchange; sentAt: Date }
  const entries: Entry[] = [
    ...messages.map(
      (message): Entry => ({
        kind: "platform",
        message,
        sentAt: parseSentAt(message.sentAt),
      })
    ),
    ...privateExchanges.map(
      (exchange): Entry => ({
        kind: "private",
        exchange,
        // Coerce: a cache-rehydrated exchange carries an ISO string here.
        sentAt: coerceDate(exchange.sentAt),
      })
    ),
  ]
  // Array.prototype.sort is stable: platform entries are listed first, so an
  // exact-timestamp tie keeps the platform message above the private card.
  entries.sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())

  const items: ConnectorThreadItem[] = []
  let prevDay: Date | null = null
  for (const entry of entries) {
    const newDay = !prevDay || !sameDay(prevDay, entry.sentAt)
    const daySeparator = newDay ? connectorDayLabel(entry.sentAt, now) : null
    prevDay = entry.sentAt
    if (entry.kind === "private") {
      items.push({
        kind: "private",
        exchange: entry.exchange,
        sentAt: entry.sentAt,
        daySeparator,
      })
      continue
    }
    const prev = items[items.length - 1]
    // A private card between two platform messages breaks the sender run.
    const prevPlatform = prev?.kind === "platform" ? prev : null
    const continuation =
      !!prevPlatform &&
      !newDay &&
      senderKey(prevPlatform.message) === senderKey(entry.message) &&
      entry.sentAt.getTime() - prevPlatform.sentAt.getTime() <=
        CONNECTOR_CONTINUATION_WINDOW_MS
    items.push({
      kind: "platform",
      message: entry.message,
      sentAt: entry.sentAt,
      continuation,
      daySeparator,
      endOfRun: true, // provisional; corrected below when the run continues
    })
    if (prevPlatform && continuation) prevPlatform.endOfRun = false
  }
  return items
}

/**
 * Decorate an oldest→newest message list with grouping, day separators, and
 * run-boundary timestamp flags. (The platform-only view of
 * buildConnectorThreadItems, kept for callers without private exchanges.)
 */
export function buildConnectorChatItems(
  messages: readonly ConnectorMessage[],
  now: Date = new Date()
): ConnectorChatItem[] {
  return buildConnectorThreadItems(messages, [], now).filter(
    (item): item is ConnectorPlatformItem => item.kind === "platform"
  )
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

// ---------------------------------------------------------------------------
// Composer mode (Thread vs private Ditto)
// ---------------------------------------------------------------------------

/** Where a composer submit goes: the real platform chat, or privately to Ditto. */
export type ConnectorComposerMode = "thread" | "ditto"

// `@ditto` (case-insensitive) at the start of the draft, followed by the end
// of input or a space/comma/colon separator, with any separator run consumed
// by the strip. NOT `\b`: a word boundary matches before `-`, so a draft like
// "@ditto-assistant/backend#2270" would be misread as a Ditto invocation and
// mangled by the strip.
const DITTO_PREFIX_RE = /^@ditto(?=$|[\s,:])[\s,:]*/i

/** Live while-typing check: does the draft invoke Ditto via `@ditto …`? */
export function draftHasDittoPrefix(draft: string): boolean {
  return DITTO_PREFIX_RE.test(draft.trimStart())
}

/** Remove the `@ditto` trigger (and its trailing separators) before sending. */
export function stripDittoPrefix(draft: string): string {
  return draft.trimStart().replace(DITTO_PREFIX_RE, "").trim()
}

/**
 * The mode the composer is actually in. Precedence:
 *   1. an `@ditto` draft prefix forces Ditto LIVE while it is present
 *      (deleting it reverts to whatever the toggle/default said);
 *   2. the user's explicit toggle choice for this thread — except a "thread"
 *      choice cannot stand while platform sending is unavailable;
 *   3. default: Thread when the platform composer can send, otherwise Ditto
 *      (read-only threads open straight into the private mode).
 */
export function effectiveComposerMode(opts: {
  draft: string
  chosen: ConnectorComposerMode | null
  threadSendAvailable: boolean
}): ConnectorComposerMode {
  if (draftHasDittoPrefix(opts.draft)) return "ditto"
  if (opts.chosen === "ditto") return "ditto"
  if (opts.chosen === "thread" && opts.threadSendAvailable) return "thread"
  return opts.threadSendAvailable ? "thread" : "ditto"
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
