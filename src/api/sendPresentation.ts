import { z } from "zod"

export const TweetCaptionTrackSchema = z.object({
  fileName: z.string(),
  mimeType: z.string().nullish(),
  sizeBytes: z.number().int().nonnegative().nullish(),
  sizeLabel: z.string().nullish(),
  sha256: z.string().nullish(),
  languageCode: z.string().nullish(),
  displayName: z.string().nullish(),
  origin: z.string().nullish(),
})

export type TweetCaptionTrack = z.infer<typeof TweetCaptionTrackSchema>

/**
 * Non-secret media attachment descriptor displayed on a tweet or chat card.
 * Reconciled with backend `ToolApprovalMediaItem` (#5456) and `TweetMediaAttachment`.
 * Raw file bytes, cookies, and auth tokens never travel here.
 */
export const TweetMediaAttachmentSchema = z.object({
  id: z.string().nullish(),
  fileName: z.string(),
  mimeType: z.string().nullish(),
  /** Backend ToolApprovalMediaItem uses `mediaType`; draft cards may also pass `kind`. */
  mediaType: z
    .enum(["image", "gif", "video", "caption", "file"])
    .nullish()
    .catch(undefined),
  kind: z
    .enum(["image", "gif", "video", "caption", "file"])
    .nullish()
    .catch(undefined),
  sizeBytes: z.number().int().nonnegative().nullish(),
  sizeLabel: z.string().nullish(),
  sha256: z.string().nullish(),
  altText: z.string().nullish(),
  captionFileName: z.string().nullish(),
  captionTrack: TweetCaptionTrackSchema.nullish().catch(undefined),
  /** Optional local blob:/data:image/ preview URI — never remote credential URLs. */
  previewUrl: z.string().nullish(),
})

export type TweetMediaAttachment = z.infer<typeof TweetMediaAttachmentSchema>

export const ToolApprovalTargetPostSchema = z.object({
  action: z.string().nullish(),
  targetPostId: z.string().nullish(),
  targetHandle: z.string().nullish(),
  accountHandle: z.string().nullish(),
  targetExcerpt: z.string().nullish(),
})

export type ToolApprovalTargetPost = z.infer<
  typeof ToolApprovalTargetPostSchema
>

/**
 * Server-resolved open target for a connected chat app or X tweet card.
 * Carries only non-secret destination URLs/IDs needed to open the conversation,
 * channel, or post in its native app or web client without mutating anything.
 */
export const ChatOpenTargetSchema = z.object({
  deepLink: z.string().nullish(),
  webUrl: z.string().nullish(),
  guildId: z.string().nullish(),
  channelId: z.string().nullish(),
  teamId: z.string().nullish(),
  conversationId: z.string().nullish(),
  groupId: z.string().nullish(),
  messageId: z.string().nullish(),
  forumTopicId: z.string().nullish(),
  postId: z.string().nullish(),
  handle: z.string().nullish(),
})

export type ChatOpenTarget = z.infer<typeof ChatOpenTargetSchema>

const AttachmentFileSchema = z.object({
  artifactId: z.string().min(1).optional(),
  revision: z.number().int().positive().optional(),
  name: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  resolved: z.boolean(),
})

/**
 * How the server describes a held send (DITTO-2469), the same shape for a
 * native tool approval (backend pkg/api/v5) and a connected-app proposal
 * (pkg/api/v2): built from the stored call, never the chat envelope.
 */
export const SendPresentationSchema = z.object({
  kind: z.enum(["connected_send", "email_send", "tweet_send"]),
  provider: z.string(),
  /** X write action kind when kind === "tweet_send". */
  action: z
    .enum(["post", "reply", "quote", "repost", "dm"])
    .nullish()
    .catch(undefined),
  recipient: z.string().nullish(),
  /** Parent channel, server, or team context when distinct from recipient. */
  channel: z.string().nullish(),
  /** Destination classification ("channel", "dm", "group", "discussion", "team", "self"). */
  destinationKind: z
    .enum(["channel", "dm", "group", "discussion", "team", "self"])
    .nullish()
    .catch(undefined),
  /** Connected account label when shown on a chat approval card. */
  account: z.string().nullish(),
  recipientIsSelf: z.boolean().nullish(),
  text: z.string().nullish(),
  /** An empty string denotes an invalid link, distinct from a draft without a link. */
  unlistedPageUrl: z
    .url({ protocol: /^https$/ })
    .nullish()
    .catch(""),
  /** The address an email is sent from; empty when it cannot be shown. */
  sender: z.string().nullish(),
  to: z.array(z.string()).nullish(),
  cc: z.array(z.string()).nullish(),
  bcc: z.array(z.string()).nullish(),
  subject: z.string().nullish(),
  body: z.string().nullish(),
  /** "html" or "text": how the body is shown and edited. */
  bodyFormat: z.enum(["html", "text"]).nullish().catch(undefined),
  hasSubject: z.boolean().nullish(),
  /** A reply whose To is the original message's sender (listed in `to`
   * when the server could read it) and cannot change. */
  toFixed: z.boolean().nullish(),
  /** The send needs a To recipient, not only Cc or Bcc. */
  toRequired: z.boolean().nullish(),
  /** Who a reply or saved draft goes to could not be read: not sendable. */
  recipientUnknown: z.boolean().nullish(),
  /** Provider draft ID for GMAIL_SEND_DRAFT, shown in a Details section. */
  draftId: z.string().nullish(),
  /**
   * Fingerprint of the draft content this card shows (GMAIL_SEND_DRAFT).
   * Approve echoes it; the server refuses with `approval_draft_changed` when
   * the draft changed since, so only the reviewed version is sent.
   */
  draftVersion: z.string().nullish(),
  /** True when the saved draft could not be fetched; blocks Approve/Send. */
  draftFetchFailed: z.boolean().nullish(),
  /** True when edits update the draft first and Send requires a separate approval. */
  editBeforeSend: z.boolean().nullish(),
  /** A send-as address the call names, other than `sender`. */
  from: z.string().nullish(),
  /** A mailbox the call sends from, other than the signed-in user's. */
  mailbox: z.string().nullish(),
  /** Gmail may append the sender's saved signature. */
  signature: z.boolean().nullish(),
  reply: z.string().nullish(),
  attachmentFiles: z
    .array(AttachmentFileSchema.nullable().catch(null))
    .nullish()
    .catch(undefined),
  attachments: z.number().int().nonnegative().nullish(),
  media: z
    .array(TweetMediaAttachmentSchema.optional().catch(undefined))
    .transform((items) =>
      items.filter((item): item is TweetMediaAttachment => item !== undefined)
    )
    .nullish()
    .catch(undefined),
  targetPost: ToolApprovalTargetPostSchema.nullish().catch(undefined),
  targetPostId: z.string().nullish(),
  targetAuthor: z.string().nullish(),
  targetExcerpt: z.string().nullish(),
  isReply: z.boolean().nullish(),
  /** Why the message itself can't be changed ("blocks", "draft"). */
  readOnly: z.string().nullish(),
  editableFields: z.array(z.string()).nullish(),
  editable: z.boolean(),
  standingApprovalDisabled: z.boolean().nullish(),
  maxLength: z.number().int().nonnegative().nullish(),
  maxBytes: z.number().int().nonnegative().nullish(),
  openTarget: ChatOpenTargetSchema.nullish().catch(undefined),
})

export type SendPresentation = z.infer<typeof SendPresentationSchema>

/** A person's change to a held send: only the fields they changed. */
export type SendEdits = Partial<{
  text: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
}>
