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
  ConnectorMention,
  ConnectorMessage,
  ConnectorMessagesPage,
  ConnectorParticipant,
  ConnectorReaction,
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

const sameConnectorMessage = (
  left: ConnectorMessage,
  right: ConnectorMessage
): boolean =>
  (!!left.clientActionId && left.clientActionId === right.clientActionId) ||
  (!!left.id && left.id === right.id) ||
  (!!left.messageId && left.messageId === right.messageId)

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
    let replaced = false
    for (const page of pages) {
      const index = page.messages.findIndex((current) =>
        sameConnectorMessage(current, message)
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

// ---------------------------------------------------------------------------
// Replies, reactions, and message actions
// ---------------------------------------------------------------------------

/**
 * The message a reply answers, resolved against what the thread already has
 * loaded. A parent scrolled out of the loaded pages resolves to undefined —
 * the reply then renders with a muted "original message" quote rather than
 * blocking on a fetch nobody asked for.
 */
export function connectorReplyParent(
  messages: readonly ConnectorMessage[],
  replyToMessageId: string | undefined
): ConnectorMessage | undefined {
  if (!replyToMessageId) return undefined
  return messages.find((message) => message.messageId === replyToMessageId)
}

/** How much of a quoted message a reply header shows before it truncates. */
const QUOTE_PREVIEW_CHARS = 120

/**
 * One line of a quoted message: its first line, clipped. An attachment-only
 * message has no text to quote, so it falls back to naming what it holds.
 */
export function connectorQuotePreview(
  message: Partial<Pick<ConnectorMessage, "text" | "attachments">> | undefined
): string {
  if (!message) return "Original message"
  const line = (message.text ?? "").trim().split("\n")[0]?.trim() ?? ""
  if (line) {
    return line.length > QUOTE_PREVIEW_CHARS
      ? `${line.slice(0, QUOTE_PREVIEW_CHARS - 1)}…`
      : line
  }
  const attachment = (message.attachments ?? [])[0]
  if (!attachment) return "Original message"
  return attachment.name || attachmentKindLabel(attachment.type)
}

function attachmentKindLabel(type: ConnectorAttachment["type"]): string {
  switch (type) {
    case "image":
      return "Photo"
    case "video":
      return "Video"
    case "audio":
      return "Audio"
    default:
      return "File"
  }
}

/**
 * Whether the message shows an "edited" marker.
 *
 * Tolerant of a missing field on purpose: query data is PERSISTED, so right
 * after a deploy the cache still holds rows written by the previous build,
 * which have no editedAt at all. A hard read there crashes the whole thread.
 */
export function connectorMessageWasEdited(
  message: Partial<Pick<ConnectorMessage, "editedAt">>
): boolean {
  return (message.editedAt ?? "").trim().length > 0
}

/**
 * Which actions a message offers. Editing is the author's alone, and only for
 * text — a platform will not let you rewrite someone else's message, and
 * offering the option just to fail is worse than not offering it. Deleting for
 * everyone is likewise the author's; anyone can remove their own copy.
 */
export function connectorMessageActions(
  message: Partial<Pick<ConnectorMessage, "isFromSelf" | "messageId" | "text">>
): {
  canReply: boolean
  canReact: boolean
  canEdit: boolean
  canDelete: boolean
  canDeleteForEveryone: boolean
} {
  // A message with no provider id has not landed yet (an optimistic bubble
  // mid-send): nothing can act on it until it exists remotely.
  const exists = (message.messageId ?? "").trim().length > 0
  const mine = message.isFromSelf === true
  return {
    canReply: exists,
    canReact: exists,
    canEdit: exists && mine && (message.text ?? "").trim().length > 0,
    canDelete: exists,
    canDeleteForEveryone: exists && mine,
  }
}

/**
 * The reaction pills to render, ordered so the ones the user is part of read
 * first and the rest fall in by popularity. Buckets with no count are dropped:
 * a provider can report a reaction that has just been removed.
 */
export function connectorVisibleReactions(
  reactions: readonly ConnectorReaction[] | undefined
): ConnectorReaction[] {
  // Undefined for rows rehydrated from a cache written before reactions
  // existed — see connectorMessageWasEdited.
  return (reactions ?? [])
    .filter((reaction) => reaction.count > 0)
    .slice()
    .sort((left, right) => {
      if (left.byMe !== right.byMe) return left.byMe ? -1 : 1
      return right.count - left.count
    })
}

/** The label on a reaction pill; a custom emoji has no glyph to show. */
export function connectorReactionLabel(reaction: ConnectorReaction): string {
  return reaction.emoji || "⭐"
}

/**
 * The quick reactions the composer offers. Deliberately short: a picker with
 * everything is a search box, and the whole point of a quick reaction is that
 * it takes one tap.
 */
export const CONNECTOR_QUICK_REACTIONS = [
  "👍",
  "❤️",
  "🔥",
  "🎉",
  "😂",
  "😮",
  "😢",
  "🙏",
] as const

// ---------------------------------------------------------------------------
// @mentions
// ---------------------------------------------------------------------------

/** An @mention being typed: what the user has entered, and where it starts. */
export interface ConnectorMentionQuery {
  /** Text after the "@", lowercased for matching. */
  query: string
  /** Index of the "@" in the draft. */
  start: number
}

/**
 * The @mention the caret is currently inside, if any.
 *
 * An "@" only opens the picker at a word boundary (start of the draft or after
 * whitespace), so an email address or a "3@4" does not turn the composer into a
 * mention picker. The token ends at whitespace, which is also why a picker that
 * is open stays open while the user keeps typing a name.
 */
export function connectorMentionQuery(
  draft: string,
  caret: number
): ConnectorMentionQuery | null {
  if (caret < 0 || caret > draft.length) return null
  const before = draft.slice(0, caret)
  const at = before.lastIndexOf("@")
  if (at < 0) return null
  if (at > 0 && !/\s/.test(before[at - 1] ?? "")) return null
  const query = before.slice(at + 1)
  // Whitespace closes the token: "@ali ce" is not a mention of "ali ce".
  if (/\s/.test(query)) return null
  return { query: query.toLowerCase(), start: at }
}

/** Participants matching what has been typed so far, best first. */
export function filterConnectorParticipants(
  participants: readonly ConnectorParticipant[],
  query: string,
  limit = 6
): ConnectorParticipant[] {
  const needle = query.trim().toLowerCase()
  const matches = participants.filter((participant) => {
    // Mentioning yourself is legal but almost never the intent, so self only
    // appears once the user has typed enough to clearly mean it.
    if (participant.isSelf && needle.length < 2) return false
    if (!needle) return true
    return (
      participant.name.toLowerCase().includes(needle) ||
      participant.username.toLowerCase().includes(needle)
    )
  })
  // A prefix match is what the user meant; an interior match is a fallback.
  const rank = (participant: ConnectorParticipant): number => {
    if (!needle) return 1
    const name = participant.name.toLowerCase()
    const username = participant.username.toLowerCase()
    return name.startsWith(needle) || username.startsWith(needle) ? 0 : 1
  }
  return matches
    .slice()
    .sort((left, right) => rank(left) - rank(right))
    .slice(0, limit)
}

/**
 * The text a mention inserts. A handle is what Telegram itself links, so an
 * account with a username is mentioned as "@handle"; one without is mentioned
 * by name, and the send carries an entity that ties that name to the account.
 */
export function connectorMentionLabel(
  participant: Pick<ConnectorParticipant, "name" | "username">
): string {
  return participant.username ? `@${participant.username}` : participant.name
}

export interface ConnectorMentionInsert {
  /** The draft with the mention completed. */
  draft: string
  /** Where the caret lands afterwards (just past the inserted name). */
  caret: number
  /** The mention to send alongside the message. */
  mention: ConnectorMention
}

/**
 * Completes the @mention the caret is inside. The inserted label always ends
 * with a space, so the picker closes and the next word is ordinary text.
 */
export function applyConnectorMention(
  draft: string,
  active: ConnectorMentionQuery,
  participant: ConnectorParticipant
): ConnectorMentionInsert {
  const label = connectorMentionLabel(participant)
  const caretBefore = active.start + 1 + active.query.length
  const head = draft.slice(0, active.start)
  const tail = draft.slice(caretBefore)
  const spacedTail = tail.startsWith(" ") ? tail : ` ${tail}`
  return {
    draft: `${head}${label}${spacedTail}`,
    caret: head.length + label.length + 1,
    mention: { userId: participant.id, label },
  }
}

/**
 * The mentions still present in the text at send time. The composer records a
 * mention when it is inserted, but the user may then delete or rewrite it —
 * sending an entity for text that is no longer there would link the wrong span.
 */
export function activeConnectorMentions(
  draft: string,
  tracked: readonly ConnectorMention[]
): ConnectorMention[] {
  const kept: ConnectorMention[] = []
  let cursor = 0
  for (const mention of tracked) {
    const index = draft.indexOf(mention.label, cursor)
    if (index < 0) continue
    kept.push(mention)
    cursor = index + mention.label.length
  }
  return kept
}

// ---------------------------------------------------------------------------
// Outbound attachments (composer)
// ---------------------------------------------------------------------------

/** The chip/preview class the composer and the sent bubble render a file as. */
export function connectorAttachmentTypeForFile(
  file: Pick<File, "type" | "name">
): ConnectorAttachment["type"] {
  const mime = file.type.toLowerCase()
  if (mime.startsWith("image/")) return "image"
  if (mime.startsWith("video/")) return "video"
  if (mime.startsWith("audio/")) return "audio"
  return "file"
}

/**
 * A pasted image arrives from the clipboard with a generic name ("image.png")
 * or none at all. Give it a unique, timestamped one so a thread of pasted
 * screenshots does not read as the same file sent five times.
 */
export function connectorPastedFileName(
  file: Pick<File, "name" | "type">,
  now: Date = new Date()
): string {
  const named = file.name.trim()
  if (named && named.toLowerCase() !== "image.png" && named !== "blob") {
    return named
  }
  const extension = file.type.split("/")[1]?.split("+")[0] || "png"
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "")
  return `pasted-${stamp}.${extension}`
}

export interface ConnectorFileSelection {
  /** The files to keep — the existing ones plus everything that fit. */
  files: File[]
  /** Why some files were dropped, ready to show as a toast. "" when all fit. */
  rejection: string
}

/**
 * Adds picked/pasted/dropped files to the composer's list within the caps the
 * send route enforces. Rejecting here (rather than at the request) is what
 * turns a 413 into a sentence the user can act on before they hit send.
 */
export function addConnectorFiles(
  current: readonly File[],
  incoming: readonly File[],
  limits: { maxFiles: number; maxBytes: number }
): ConnectorFileSelection {
  const files = [...current]
  let bytes = files.reduce((total, file) => total + file.size, 0)
  let overCount = false
  let overSize = false

  for (const file of incoming) {
    if (files.length >= limits.maxFiles) {
      overCount = true
      continue
    }
    if (bytes + file.size > limits.maxBytes) {
      overSize = true
      continue
    }
    files.push(file)
    bytes += file.size
  }

  let rejection = ""
  if (overSize) {
    rejection = `Files are too large to send together (max ${Math.round(
      limits.maxBytes / (1024 * 1024)
    )} MB per message)`
  } else if (overCount) {
    rejection = `You can attach up to ${limits.maxFiles} files per message`
  }
  return { files, rejection }
}

/**
 * Local previews for a send in flight, keyed by its client action id.
 *
 * A just-sent file is not downloadable from the platform yet — the server row
 * points at Ditto's media route, which only resolves once the next sync mirrors
 * the message. Without this the user's own image would flip from their preview
 * to "Attachment unavailable" seconds after sending. Keyed by action id (not
 * row id) so the preview survives the optimistic row being replaced by the
 * server's, and again by a socket-pushed canonical row.
 */
const localAttachmentPreviews = new Map<string, ConnectorAttachment[]>()

/** How many sends keep their local previews before the oldest are released. */
const MAX_LOCAL_PREVIEW_SENDS = 24

/**
 * Records object-URL previews for one send and returns them, evicting (and
 * revoking) the oldest so a long session cannot accumulate blob URLs.
 */
export function rememberConnectorLocalAttachments(
  actionId: string,
  files: readonly File[]
): ConnectorAttachment[] {
  const attachments = files.map((file) => ({
    type: connectorAttachmentTypeForFile(file),
    name: file.name,
    url:
      typeof URL?.createObjectURL === "function"
        ? URL.createObjectURL(file)
        : "",
  }))
  localAttachmentPreviews.set(actionId, attachments)
  while (localAttachmentPreviews.size > MAX_LOCAL_PREVIEW_SENDS) {
    const oldest = localAttachmentPreviews.keys().next()
    if (oldest.done) break
    forgetConnectorLocalAttachments(oldest.value)
  }
  return attachments
}

/** Releases one send's previews (used by eviction and by failed sends). */
export function forgetConnectorLocalAttachments(actionId: string): void {
  const attachments = localAttachmentPreviews.get(actionId)
  if (!attachments) return
  for (const attachment of attachments) {
    if (attachment.url.startsWith("blob:")) URL.revokeObjectURL(attachment.url)
  }
  localAttachmentPreviews.delete(actionId)
}

/**
 * The attachments to render for a message: this client's own previews when it
 * sent them in this session, otherwise whatever the server described. The
 * counts must match — a mismatch means the server split or dropped something,
 * and its account is the truthful one.
 */
export function connectorMessageAttachments(
  message: Pick<ConnectorMessage, "clientActionId" | "attachments">
): ConnectorAttachment[] {
  const local = message.clientActionId
    ? localAttachmentPreviews.get(message.clientActionId)
    : undefined
  if (local && local.length === message.attachments.length) return local
  return message.attachments
}

/** Test seam: drops every remembered preview. */
export function resetConnectorLocalAttachments(): void {
  for (const actionId of [...localAttachmentPreviews.keys()]) {
    forgetConnectorLocalAttachments(actionId)
  }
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
 * have no rows); error with nothing loaded → legacy so a missing/broken
 * endpoint degrades to the exact behavior that shipped before this surface
 * existed.
 *
 * Rows already on screen win over a failed REFETCH. Solid Query keeps the
 * data and flips `status` to "error" when a background poll fails, and
 * answering "legacy" then tore the whole native surface down — composer,
 * focus, reading position — replaced it with the batch cards for as long as
 * the outage lasted, and remounted it cold when the next poll succeeded.
 * Measured: two 500s on the poll, 159 frames of the legacy stage, then a
 * fresh mount at scrollTop 0. `messageCount` is the retained count, whatever
 * the status.
 */
export function connectorSurfaceDecision(opts: {
  isSuccess: boolean
  isError: boolean
  messageCount: number
}): ConnectorSurfaceDecision {
  if (opts.messageCount > 0) return "native"
  if (opts.isError) return "legacy"
  if (!opts.isSuccess) return "pending"
  return "legacy"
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
