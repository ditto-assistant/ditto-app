import { Lexer, type Token, type Tokens } from "marked"
import type { AgentDraftMetadata } from "@/api/userDrafts"
import { isClientPlaceholderPairId } from "@/lib/memory-utils"

export type MessageReplyRole = "user" | "assistant"

export interface MessageReplyRef {
  pairID: string
  role: MessageReplyRole
}

export interface MessageReplyDraft extends MessageReplyRef {
  preview: string
  author?: string
  authorUID?: string
  available?: boolean
}

export interface ResolvedMessageReply extends MessageReplyRef {
  available: boolean
  preview?: string
  authorUID?: string
}

export const INVALID_REPLY_TARGET_CODE = "invalid_reply_target"
export const MAX_MESSAGE_REPLY_PREVIEW_CHARS = 160

export function isMessageReplyRole(value: unknown): value is MessageReplyRole {
  return value === "user" || value === "assistant"
}

/** The text of each Markdown block, without the marks that make it one. */
function blockTexts(tokens: Token[]): string[] {
  return tokens.flatMap((token) => {
    switch (token.type) {
      case "space":
      case "hr":
      case "checkbox":
        return []
      case "list":
        return (token as Tokens.List).items.flatMap((item) =>
          blockTexts(item.tokens)
        )
      case "blockquote":
        return blockTexts((token as Tokens.Blockquote).tokens)
      case "table": {
        const table = token as Tokens.Table
        return [table.header, ...table.rows]
          .map((row) =>
            row
              .map((cell) => cell.text.trim())
              .filter(Boolean)
              .join(", ")
          )
          .filter(Boolean)
          .join("; ")
      }
      case "heading":
      case "paragraph":
      case "text":
      case "code":
        return (token as Tokens.Text).text
      default:
        return token.raw
    }
  })
}

/**
 * A message as the one line a reply quote shows. Headings, lists, quotes,
 * tables, dividers and code fences lose their marks here, while the line breaks
 * that give them meaning are still there; inline marks stay for `ReplyPreview`
 * to draw. The backend's `messagereply.FormatPreview` does the same for a saved
 * quote, so the text does not change once a message is saved.
 */
export function formatMessageReplyPreview(text: string): string {
  const oneLine = (value: string) => value.replace(/\s+/g, " ").trim()
  // A message that is nothing but block marks still needs a quote.
  const collapsed =
    oneLine(blockTexts(Lexer.lex(text, { gfm: true })).join(" ")) ||
    oneLine(text)
  if (!collapsed) return ""
  const chars = Array.from(collapsed)
  if (chars.length <= MAX_MESSAGE_REPLY_PREVIEW_CHARS) return collapsed
  return `${chars
    .slice(0, MAX_MESSAGE_REPLY_PREVIEW_CHARS - 1)
    .join("")
    .trimEnd()}…`
}

export function replyDraftKey(
  reply: Pick<MessageReplyRef, "pairID" | "role"> | null | undefined
): string {
  return reply ? `${reply.pairID}:${reply.role}` : ""
}

/** The same target once its message is gone; nothing quoted is kept. */
export function unavailableReplyDraft(
  draft: MessageReplyDraft
): MessageReplyDraft {
  return {
    pairID: draft.pairID,
    role: draft.role,
    preview: "",
    available: false,
  }
}

export function replyDraftToRef(
  draft: MessageReplyDraft | null | undefined
): MessageReplyRef | undefined {
  if (!draft || !draft.pairID.trim() || !isMessageReplyRole(draft.role)) {
    return undefined
  }
  return { pairID: draft.pairID.trim(), role: draft.role }
}

export function replyDraftToResolved(
  draft: MessageReplyDraft
): ResolvedMessageReply {
  if (draft.available === false) {
    return {
      pairID: draft.pairID,
      role: draft.role,
      available: false,
    }
  }
  return {
    pairID: draft.pairID,
    role: draft.role,
    available: true,
    preview: draft.preview,
    ...(draft.authorUID ? { authorUID: draft.authorUID } : {}),
  }
}

export function replyDraftToDraftMeta(
  draft: MessageReplyDraft | null | undefined
): AgentDraftMetadata["replyTo"] {
  if (!draft || !draft.pairID.trim() || !isMessageReplyRole(draft.role)) {
    return undefined
  }
  // Persist only the canonical pointer in user_drafts.metadata (stored as
  // plaintext JSON on the server). Previews are resolved dynamically on read
  // so encrypted or deleted message text is never copied into draft storage.
  return {
    messageId: draft.pairID.trim(),
    role: draft.role,
    preview: "",
  }
}

export function replyDraftFromDraftMeta(
  meta: AgentDraftMetadata | undefined
): MessageReplyDraft | null {
  const raw = meta?.replyTo
  if (!raw || !raw.messageId?.trim() || !isMessageReplyRole(raw.role)) {
    return null
  }
  const available =
    typeof raw.available === "boolean" ? raw.available : undefined
  return {
    pairID: raw.messageId.trim(),
    role: raw.role,
    preview: available === false ? "" : (raw.preview ?? ""),
    ...(available !== undefined ? { available } : {}),
    ...(raw.author ? { author: raw.author } : {}),
    ...(raw.authorUID ? { authorUID: raw.authorUID } : {}),
  }
}

export function parseReplyMetadata(
  metadata: Record<string, unknown> | null | undefined
): ResolvedMessageReply | null {
  if (!metadata || typeof metadata !== "object") return null
  const raw = metadata.replyTo
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const pairID = typeof record.pairID === "string" ? record.pairID.trim() : ""
  if (!pairID || !isMessageReplyRole(record.role)) return null
  const preview =
    typeof record.preview === "string" ? record.preview.trim() : undefined
  const authorUID =
    typeof record.authorUID === "string" && record.authorUID.trim()
      ? record.authorUID.trim()
      : undefined
  const available =
    typeof record.available === "boolean" ? record.available : Boolean(preview)
  if (!available) {
    return { pairID, role: record.role, available: false }
  }
  return {
    pairID,
    role: record.role,
    available: true,
    ...(preview ? { preview } : {}),
    ...(authorUID ? { authorUID } : {}),
  }
}

export function isReplyablePairId(pairID: string | undefined): boolean {
  const trimmed = pairID?.trim() ?? ""
  if (!trimmed) return false
  if (trimmed.startsWith("sending-") || trimmed.startsWith("temp-"))
    return false
  return !isClientPlaceholderPairId(trimmed)
}

export function isInvalidReplyTargetError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const record = error as Record<string, unknown>
  if (record.code === INVALID_REPLY_TARGET_CODE) return true
  const payload = record.payload
  if (
    payload &&
    typeof payload === "object" &&
    (payload as Record<string, unknown>).code === INVALID_REPLY_TARGET_CODE
  ) {
    return true
  }
  return false
}
