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

export function formatMessageReplyPreview(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim()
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
  return {
    pairID: draft.pairID,
    role: draft.role,
    available: true,
    preview: draft.preview,
  }
}

export function replyDraftToDraftMeta(
  draft: MessageReplyDraft | null | undefined
): AgentDraftMetadata["replyTo"] {
  if (!draft || !draft.pairID.trim() || !isMessageReplyRole(draft.role)) {
    return undefined
  }
  return {
    messageId: draft.pairID.trim(),
    role: draft.role,
    preview: draft.preview,
    ...(draft.author ? { author: draft.author } : {}),
  }
}

export function replyDraftFromDraftMeta(
  meta: AgentDraftMetadata | undefined
): MessageReplyDraft | null {
  const raw = meta?.replyTo
  if (!raw || !raw.messageId?.trim() || !isMessageReplyRole(raw.role)) {
    return null
  }
  return {
    pairID: raw.messageId.trim(),
    role: raw.role,
    preview: raw.preview ?? "",
    ...(raw.author ? { author: raw.author } : {}),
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
  if (trimmed.startsWith("sending-")) return false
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
