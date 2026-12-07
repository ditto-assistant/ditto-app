import { z } from "zod"

/**
 * Server-resolved open target for a connected chat app card. Carries only
 * non-secret destination URLs/IDs needed to open the conversation or channel
 * in its native app or web client without mutating anything.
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
})

export type ChatOpenTarget = z.infer<typeof ChatOpenTargetSchema>

/**
 * How the server describes a held send (DITTO-2469), the same shape for a
 * native tool approval (backend pkg/api/v5) and a connected-app proposal
 * (pkg/api/v2): built from the stored call, never the chat envelope.
 */
export const SendPresentationSchema = z.object({
  kind: z.enum(["connected_send", "email_send"]),
  provider: z.string(),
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
  /** A send-as address the call names, other than `sender`. */
  from: z.string().nullish(),
  /** A mailbox the call sends from, other than the signed-in user's. */
  mailbox: z.string().nullish(),
  /** Gmail may append the sender's saved signature. */
  signature: z.boolean().nullish(),
  reply: z.string().nullish(),
  attachments: z.number().int().nonnegative().nullish(),
  isReply: z.boolean().nullish(),
  /** Why the message itself can't be changed ("blocks", "draft"). */
  readOnly: z.string().nullish(),
  editableFields: z.array(z.string()).nullish(),
  editable: z.boolean(),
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
