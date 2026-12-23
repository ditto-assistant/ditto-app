import { z } from "zod"
import {
  ChatOpenTargetSchema,
  type TweetMediaAttachment,
  TweetMediaAttachmentSchema,
} from "@/api/sendPresentation"

/**
 * First-class Tweet Card state model shared across Ditto desktop, mobile, and
 * web chat surfaces.
 *
 * Security invariants:
 * - Holds ONLY non-secret draft text, target account display handle, media
 *   metadata, and status. Never holds OAuth access/refresh tokens, cookies,
 *   passkeys, or session secrets.
 * - Never auto-posts: every send requires an explicit user tap in the
 *   `pending_approval` state (or moving from `draft` -> explicit approval).
 */

export type TweetActionKind = "post" | "reply" | "quote" | "repost" | "dm"

export type TweetCardStatus =
  | "draft"
  | "pending_approval"
  | "sending"
  | "discarding"
  | "sent"
  | "failed"
  | "discarded"
  | "expired"
  | "loading"
  | "unavailable"
  | "load-error"

export type TweetApprovalLifecycleState =
  | "loading"
  | "pending"
  | "approving"
  | "rejecting"
  | "applied"
  | "rejected"
  | "failed"
  | "expired"
  | "unavailable"
  | "load-error"

export type TweetMediaItem = TweetMediaAttachment

export const X_DEFAULT_MAX_CHARS = 280
export const X_LONG_POST_MAX_CHARS = 25_000
export const X_DM_MAX_CHARS = 10_000
export const X_SHORT_URL_WEIGHT = 23

/** Canonical X write tool names mapped to their card action kind. */
export const X_WRITE_TOOLS: Readonly<Record<string, TweetActionKind>> = {
  x_create_post: "post",
  x_post: "post",
  x_publish_post: "post",
  x_draft_post: "post",
  x_reply_post: "reply",
  x_reply: "reply",
  x_quote_post: "quote",
  x_quote: "quote",
  x_repost: "repost",
  x_retweet: "repost",
  x_send_dm: "dm",
  x_dm_send: "dm",
}

const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/
const X_URL_RE = /https?:\/\/[^\s<>()]+/g
const X_NUMERIC_ID_RE = /^\d{1,25}$/

/**
 * Standalone interactive envelope (`kind: "tweet_draft_card"`) for reusable
 * first-class tweet draft cards in chat messages (when an agent drafts a tweet
 * or forwards files from a chat app into an X draft).
 */
export const TweetDraftCardProposalSchema = z.object({
  kind: z.literal("tweet_draft_card"),
  draftId: z.string().min(1),
  action: z.enum(["post", "reply", "quote", "repost", "dm"]).default("post"),
  text: z.string().default(""),
  account: z.string().nullish(),
  recipient: z.string().nullish(),
  media: z.array(TweetMediaAttachmentSchema).default([]),
  targetPostId: z.string().nullish(),
  targetAuthor: z.string().nullish(),
  targetExcerpt: z.string().nullish(),
  maxLength: z.number().int().positive().nullish(),
  status: z
    .enum(["draft", "pending_approval", "sent", "failed"])
    .default("draft"),
  approvalId: z.string().nullish(),
  openTarget: ChatOpenTargetSchema.nullish().catch(undefined),
})

export type TweetDraftCardProposal = z.infer<
  typeof TweetDraftCardProposalSchema
>

export function parseTweetDraftCardProposal(
  value: unknown
): TweetDraftCardProposal | null {
  const parsed = TweetDraftCardProposalSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/**
 * Normalizes a raw X username to `@handle`, rejecting anything that does not
 * match X's strict username shape (so tokens, cookies, or control chars can
 * never render as an account label).
 */
export function normalizeXHandle(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").trim().replace(/^@/, "")
  return X_HANDLE_RE.test(cleaned) ? `@${cleaned}` : ""
}

function isXSingleWeightCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0000 && cp <= 0x10ff) ||
    (cp >= 0x2000 && cp <= 0x200d) ||
    (cp >= 0x2010 && cp <= 0x201f) ||
    (cp >= 0x2032 && cp <= 0x2037)
  )
}

/**
 * Counts X weighted characters (matching backend `sendedit.XWeightedLength`):
 * - Every `http(s)://...` URL counts as 23 characters (`t.co` wrapping).
 * - Standard Latin/punctuation code points count as 1.
 * - CJK, wide symbols, and emoji count as 2.
 */
export function countXWeightedChars(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0

  const countSegment = (segment: string): number => {
    let n = 0
    for (const ch of segment) {
      const cp = ch.codePointAt(0) ?? 0
      n += isXSingleWeightCodePoint(cp) ? 1 : 2
    }
    return n
  }

  let total = 0
  let lastIndex = 0
  X_URL_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = X_URL_RE.exec(trimmed)) !== null) {
    if (match.index > lastIndex) {
      total += countSegment(trimmed.slice(lastIndex, match.index))
    }
    total += X_SHORT_URL_WEIGHT
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < trimmed.length) {
    total += countSegment(trimmed.slice(lastIndex))
  }
  return total
}

/**
 * Resolves the display kind (`image`, `gif`, `video`, `caption`, `file`) for a
 * `TweetMediaAttachment` regardless of whether it arrived via backend
 * `ToolApprovalMediaItem` (`mediaType`) or a draft card (`kind`).
 */
export function mediaKindOf(
  item: TweetMediaAttachment
): "image" | "gif" | "video" | "caption" | "file" {
  return item.kind ?? item.mediaType ?? "file"
}

/**
 * Resolves the sidecar caption file name (e.g. Ditto Video Studio `.srt`) from
 * either `captionTrack.fileName` (backend `ToolApprovalMediaItem`) or flat
 * `captionFileName`.
 */
export function mediaCaptionFileNameOf(item: TweetMediaAttachment): string {
  return (
    item.captionTrack?.fileName?.trim() || item.captionFileName?.trim() || ""
  )
}

/**
 * Returns true when an applied tool result is a proposal-only `x_write_proposal`
 * handoff envelope rather than a completed X API send receipt.
 */
export function isXWriteProposalResult(result: unknown): boolean {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return false
  }
  return (result as Record<string, unknown>).kind === "x_write_proposal"
}

/**
 * Checks whether an applied X write tool result confirms the post/repost/DM
 * actually went through on X. Fails closed if the result or any recognized
 * nested record reports a non-empty `error`, or if the result is a
 * proposal-only `x_write_proposal` envelope.
 */
export function tweetSendConfirmed(
  result: unknown,
  action?: TweetActionKind | null
): boolean {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return false
  }
  const top = result as Record<string, unknown>
  if (top.kind === "x_write_proposal") {
    return false
  }
  const nested = [top, top.data, top.result, top.post, top.tweet, top.dm]
  const hasError = (value: unknown): boolean =>
    value !== undefined && value !== null && value !== false && value !== ""
  if (
    nested.some(
      (entry) =>
        entry &&
        typeof entry === "object" &&
        !Array.isArray(entry) &&
        hasError((entry as Record<string, unknown>).error)
    )
  ) {
    return false
  }
  if (top.sent === true || top.posted === true || top.reposted === true) {
    return true
  }
  if (top.status === "succeeded" || top.status === "sent") {
    return true
  }
  for (const entry of nested) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
    const rec = entry as Record<string, unknown>
    for (const key of ["tweet_id", "post_id", "status_id", "id"]) {
      if (
        typeof rec[key] === "string" &&
        X_NUMERIC_ID_RE.test(rec[key].trim())
      ) {
        return true
      }
    }
    if (
      action === "dm" &&
      typeof rec.dm_event_id === "string" &&
      rec.dm_event_id.trim().length > 0
    ) {
      return true
    }
  }
  return false
}

/**
 * Maps a `ToolApprovalCard` lifecycle state onto the first-class Tweet Card
 * status (`pending_approval`, `sending`, `discarding`, `sent`, `failed`,
 * `discarded`, `expired`, etc.).
 */
export function deriveTweetCardStatus(
  state: TweetApprovalLifecycleState,
  confirmedSent: boolean
): TweetCardStatus {
  switch (state) {
    case "loading":
      return "loading"
    case "pending":
      return "pending_approval"
    case "approving":
      return "sending"
    case "rejecting":
      return "discarding"
    case "applied":
      return confirmedSent ? "sent" : "failed"
    case "rejected":
      return "discarded"
    case "expired":
      return "expired"
    case "failed":
      return "failed"
    case "unavailable":
      return "unavailable"
    case "load-error":
      return "load-error"
  }
}

export interface TweetDraftValidationInput {
  status: TweetCardStatus
  action: TweetActionKind
  text: string
  maxLength: number
  mediaCount: number
  account: string
  recipient?: string
  targetPostId?: string
  refused?: boolean
  localSessionConnected?: boolean
}

export interface TweetDraftValidation {
  weightedLength: number
  remaining: number
  isEmpty: boolean
  isTooLong: boolean
  missingAccount: boolean
  missingRecipient: boolean
  missingTargetPost: boolean
  disconnected: boolean
  canSend: boolean
}

/**
 * Pure validation for a tweet draft card. Enforces:
 * - Target account must be known (so the user sees which X account will post).
 * - Device-local X session must not be revoked/disconnected.
 * - Text must fit within `maxLength` weighted chars; empty text is only valid
 *   for reposts or media-bearing posts/DMs.
 * - Replies/quotes/reposts require a target post ID; DMs require a recipient.
 */
export function validateTweetDraft(
  input: TweetDraftValidationInput
): TweetDraftValidation {
  const weightedLength = countXWeightedChars(input.text)
  const maxLength = input.maxLength > 0 ? input.maxLength : X_DEFAULT_MAX_CHARS
  const remaining = maxLength - weightedLength
  const isRepost = input.action === "repost"
  const isEmpty = !isRepost && weightedLength === 0 && input.mediaCount === 0
  const isTooLong = !isRepost && weightedLength > maxLength
  const missingAccount = !normalizeXHandle(input.account)
  const missingRecipient =
    input.action === "dm" && !normalizeXHandle(input.recipient)
  const missingTargetPost =
    (input.action === "reply" ||
      input.action === "quote" ||
      input.action === "repost") &&
    !X_NUMERIC_ID_RE.test((input.targetPostId ?? "").trim())
  const disconnected = input.localSessionConnected === false
  const sendableStatus =
    input.status === "pending_approval" || input.status === "draft"

  const canSend =
    sendableStatus &&
    !input.refused &&
    !disconnected &&
    !isEmpty &&
    !isTooLong &&
    !missingAccount &&
    !missingRecipient &&
    !missingTargetPost

  return {
    weightedLength,
    remaining,
    isEmpty,
    isTooLong,
    missingAccount,
    missingRecipient,
    missingTargetPost,
    disconnected,
    canSend,
  }
}

/** Formats byte counts into compact human-readable labels for media pills. */
export function formatMediaSize(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return ""
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const SENSITIVE_PREVIEW_PARAM =
  /(?:^|[?&])(?:access_token|refresh_token|oauth_token|token|authorization|cookie|secret|passkey)=/i

// eslint-disable-next-line no-control-regex -- rejecting control characters in preview URIs is intentional
const PREVIEW_CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/

/**
 * Only allows safe device-local image preview URIs (`blob:` or `data:image/`
 * for PNG/JPEG/WEBP/GIF — never `data:image/svg+xml`, `javascript:`, `file:`,
 * or remote URLs carrying tokens).
 */
export function sanitizeMediaPreviewUrl(
  url: string | null | undefined
): string | undefined {
  const trimmed = url?.trim()
  if (!trimmed || PREVIEW_CONTROL_CHAR_RE.test(trimmed)) return undefined
  if (SENSITIVE_PREVIEW_PARAM.test(trimmed)) return undefined
  if (trimmed.startsWith("blob:")) return trimmed
  if (
    /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(
      trimmed
    )
  ) {
    return trimmed
  }
  return undefined
}

const SENSITIVE_KEY_SUBSTRINGS = [
  "access_token",
  "refresh_token",
  "oauth_token",
  "session_secret",
  "auth_token",
  "authorization",
  "cookie",
  "passkey",
  "private_key",
  "ct0",
  "twid",
  "kdt",
  "x_csrf_token",
]

/**
 * Runtime/test security guard: checks whether a serialized payload or object
 * contains any token/cookie/secret field name or Bearer credential pattern.
 */
export function containsSensitiveToken(payload: unknown): boolean {
  const serialized =
    typeof payload === "string" ? payload : JSON.stringify(payload ?? "")
  const lower = serialized.toLowerCase()
  if (/\bbearer\s+[a-z0-9._~+/=-]{8,}/i.test(serialized)) {
    return true
  }
  return SENSITIVE_KEY_SUBSTRINGS.some((needle) => lower.includes(needle))
}
