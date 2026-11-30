/**
 * Native connector chat view — pure helpers.
 *
 * The v5 connector-threads API returns per-message rows (newest-first pages).
 * This module turns those pages into the flat, decorated list the
 * ConnectorChatSurface renders: oldest→newest order, same-sender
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
import type { ConnectorPlatform } from "@/lib/connectorTranscript"
import {
  parseConnectorSource,
  parseTranscriptHeader,
} from "@/lib/connectorTranscript"
import type { Memory } from "@/api/memories"
import { parseGroupMeReactionKey } from "./connectorReactionIdentity"
import { msg, type TranslateFn } from "@/i18n"

/** Imported transcript batches are context, not private prompt/response turns. */
export function isConnectorBatchPair(
  pair: Pick<Memory, "source" | "input">
): boolean {
  if (parseConnectorSource(pair.source)) return true
  const text = (pair.input ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.content ?? "")
    .join("\n")
  const firstLine = text.split("\n", 1)[0]?.trim() ?? ""
  if (parseTranscriptHeader(firstLine)?.channel) return true
  return /^(?:Telegram|Slack|Discord|WhatsApp|GroupMe|Google Messages) Conversation="[^"\n]*"\s+\d{4}-\d{2}-\d{2}/i.test(
    firstLine
  )
}

/**
 * The native view requests server-filtered private history. Retain a source-only
 * guard for optimistic/cache updates; quoted transcript headers are user text,
 * not proof of an imported batch. Device attribution is filtered by the server.
 */
export function connectorPrivateHistoryMessages<
  T extends Pick<Memory, "source">,
>(messages: readonly T[]): T[] {
  return messages.filter((message) => !message.source?.startsWith("chat:"))
}

/** Same sender within this window renders as a continuation (no name/avatar). */
export const CONNECTOR_CONTINUATION_WINDOW_MS = 5 * 60 * 1000

/** A connection whose last sync is older than this gets one auto-sync on open. */
export const CONNECTOR_SYNC_STALE_MS = 2 * 60 * 1000

const PLATFORMS: readonly ConnectorPlatform[] = [
  "slack",
  "telegram",
  "discord",
  "whatsapp",
  "groupme",
  "googlemessages",
]

export function connectorPlatformForProvider(
  provider: string | undefined
): ConnectorPlatform {
  const raw = provider?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? ""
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

export type ConnectorPlatformItem = ConnectorChatItem & { kind: "platform" }

/**
 * Decorate an oldest→newest message list with grouping, day separators, and
 * run-boundary timestamp flags.
 */
export function buildConnectorChatItems(
  messages: readonly ConnectorMessage[],
  now: Date = new Date()
): ConnectorChatItem[] {
  const items: ConnectorChatItem[] = []
  let prevDay: Date | null = null
  for (const message of messages) {
    const sentAt = parseSentAt(message.sentAt)
    const newDay = !prevDay || !sameDay(prevDay, sentAt)
    const previous = items[items.length - 1]
    const continuation =
      !!previous &&
      !newDay &&
      senderKey(previous.message) === senderKey(message) &&
      sentAt.getTime() - previous.sentAt.getTime() <=
        CONNECTOR_CONTINUATION_WINDOW_MS
    items.push({
      message,
      sentAt,
      continuation,
      daySeparator: newDay ? connectorDayLabel(sentAt, now) : null,
      endOfRun: true,
    })
    if (previous && continuation) previous.endOfRun = false
    prevDay = sentAt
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
  provider?: string
  threadKind?: string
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

/** Compact human-readable byte size for attachment chips and upload trays. */
export function formatAttachmentSize(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0)
    return ""
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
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
  message: Partial<
    Pick<ConnectorMessage, "isFromSelf" | "messageId" | "text" | "sentAt">
  >,
  provider?: string,
  now = Date.now(),
  threadKind?: string
): {
  canReply: boolean
  canReact: boolean
  canEdit: boolean
  canDelete: boolean
  canDeleteForEveryone: boolean
} {
  // A message with no provider id has not landed yet (an optimistic bubble
  // mid-send): nothing can act on it until it exists remotely. Local Discord
  // supports reply, react, edit, and delete; local Telegram/iMessage remain
  // text-send-only for now.
  const messageId = (message.messageId ?? "").trim()
  const isLocal = messageId.startsWith("desktop-local:")
  const isLocalDiscord = messageId.startsWith("desktop-local:discord:")
  const exists = messageId.length > 0 && (!isLocal || isLocalDiscord)
  const normalizedProvider = provider?.trim().toLowerCase() ?? ""
  const groupMe = normalizedProvider === "groupme"
  const isDiscord = normalizedProvider === "discord" || isLocalDiscord
  const age = now - Date.parse(message.sentAt ?? "")
  const mine = message.isFromSelf === true
  return {
    canReply: exists,
    canReact: exists,
    canEdit:
      exists &&
      (isLocalDiscord ||
        !groupMe ||
        threadKind?.trim().toLowerCase() !== "dm") &&
      (isLocalDiscord ||
        !groupMe ||
        (Number.isFinite(age) && age >= 0 && age < 15 * 60 * 1000)) &&
      mine &&
      (message.text ?? "").trim().length > 0,
    // Discord has no "delete for me only" — deleting removes the message for everyone.
    canDelete: exists && !groupMe && !isDiscord,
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
export function connectorReactionLabel(
  reaction: ConnectorReaction,
  t: TranslateFn = (key) => key
): string {
  if (reaction.emoji) return reaction.emoji
  if (parseGroupMeReactionKey(reaction.customEmojiId))
    return t(msg("GroupMe emoji"))
  return "⭐"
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

const IMAGE_FILE_EXT = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico)$/i
const VIDEO_FILE_EXT = /\.(?:mp4|mov|webm|m4v|ogv|mkv)$/i
const AUDIO_FILE_EXT = /\.(?:mp3|wav|ogg|oga|opus|m4a|flac|aac)$/i

/** The chip/preview class the composer and the sent bubble render a file as. */
export function connectorAttachmentTypeForFile(
  file: Pick<File, "type" | "name">
): ConnectorAttachment["type"] {
  const mime = (file.type || "").split(";")[0].trim().toLowerCase()
  if (mime.startsWith("image/")) return "image"
  if (mime.startsWith("video/")) return "video"
  if (mime.startsWith("audio/")) return "audio"
  const name = (file.name || "").trim()
  if (IMAGE_FILE_EXT.test(name)) return "image"
  if (VIDEO_FILE_EXT.test(name)) return "video"
  if (AUDIO_FILE_EXT.test(name)) return "audio"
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
  /** Stable reason for rejected files; the UI translates it. */
  rejection: "" | "file-too-large" | "too-large" | "too-many"
  /** First file name rejected for exceeding the per-file size limit, if any. */
  rejectedFileName?: string
  /** The exact caps that admitted this selection, for actionable feedback. */
  limits: { maxFiles: number; maxBytes: number; maxFileBytes?: number }
}

export function connectorFileRejectionMessage(
  selection: ConnectorFileSelection,
  t: TranslateFn
): string {
  const { rejection: reason, limits, rejectedFileName } = selection
  if (reason === "file-too-large" && limits.maxFileBytes) {
    const cap = `${limits.maxFileBytes / (1024 * 1024)} MB`
    return rejectedFileName
      ? `"${rejectedFileName}" ${t(msg("exceeds the {{value}} per-file upload limit."), { value: cap })}`
      : `${t(msg("File is too large to upload."))} (${t(msg("max {{value}}"), { value: cap })})`
  }
  return reason === "too-large"
    ? `${t(msg("Files are too large to upload."))} (${t(msg("max {{value}}"), { value: `${limits.maxBytes / (1024 * 1024)} MB` })})`
    : reason === "too-many"
      ? t(msg("You can attach up to {{count}} files per message."), {
          count: limits.maxFiles,
        })
      : ""
}

/**
 * Adds picked/pasted/dropped files to the composer's list within the caps the
 * send route enforces. Rejecting here (rather than at the request) is what
 * turns a 413 into a sentence the user can act on before they hit send.
 */
export function addConnectorFiles(
  current: readonly File[],
  incoming: readonly File[],
  limits: { maxFiles: number; maxBytes: number; maxFileBytes?: number }
): ConnectorFileSelection {
  const files = [...current]
  let bytes = files.reduce((total, file) => total + file.size, 0)
  let overCount = false
  let overFileSize = false
  let rejectedFileName: string | undefined
  let overSize = false

  for (const file of incoming) {
    if (files.length >= limits.maxFiles) {
      overCount = true
      continue
    }
    if (
      typeof limits.maxFileBytes === "number" &&
      file.size > limits.maxFileBytes
    ) {
      overFileSize = true
      if (!rejectedFileName) rejectedFileName = file.name || undefined
      continue
    }
    if (bytes + file.size > limits.maxBytes) {
      overSize = true
      continue
    }
    files.push(file)
    bytes += file.size
  }

  let rejection: ConnectorFileSelection["rejection"] = ""
  if (overFileSize) {
    rejection = "file-too-large"
  } else if (overSize) {
    rejection = "too-large"
  } else if (overCount) {
    rejection = "too-many"
  }
  return {
    files,
    rejection,
    ...(rejectedFileName ? { rejectedFileName } : {}),
    limits: { ...limits },
  }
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
  nativeWhenEmpty?: boolean
}): ConnectorSurfaceDecision {
  if (opts.messageCount > 0) return "native"
  if (opts.isError) return "legacy"
  if (!opts.isSuccess) return "pending"
  if (opts.nativeWhenEmpty) return "native"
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
