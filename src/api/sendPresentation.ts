import { z } from "zod"

/**
 * How the server describes a held send (DITTO-2469), the same shape for a
 * native tool approval (backend pkg/api/v5) and a connected-app proposal
 * (pkg/api/v2): built from the stored call, never the chat envelope.
 */
export const SendPresentationSchema = z.object({
  kind: z.enum(["connected_send", "email_send"]),
  provider: z.string(),
  recipient: z.string().nullish(),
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
  /** A reply that goes to the original sender, who is not listed. */
  toFixed: z.boolean().nullish(),
  reply: z.string().nullish(),
  attachments: z.number().int().nonnegative().nullish(),
  isReply: z.boolean().nullish(),
  /** Why the message itself can't be changed ("blocks", "draft"). */
  readOnly: z.string().nullish(),
  editableFields: z.array(z.string()).nullish(),
  editable: z.boolean(),
  maxLength: z.number().int().nonnegative().nullish(),
  maxBytes: z.number().int().nonnegative().nullish(),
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
