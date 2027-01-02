import { z } from "zod"

// Apart from xWriteClient.ts because a chat reads proposals at startup;
// carrying one out loads with its card.

export const XWriteActionSchema = z.enum([
  "create_post",
  "reply_post",
  "repost",
  "quote_post",
  "send_dm",
])
export type XWriteAction = z.infer<typeof XWriteActionSchema>

export const XWriteMediaAttachmentSchema = z.object({
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().optional(),
  altText: z.string().optional(),
  artifactId: z.string().optional(),
})
export type XWriteMediaAttachment = z.infer<typeof XWriteMediaAttachmentSchema>

export const XWriteProposalSpecSchema = z.object({
  proposalId: z.string().min(1),
  toolCallId: z.string().optional(),
  idempotencyKey: z.string().optional(),
  toolName: z.string().min(1),
  action: XWriteActionSchema,
  editable: z.boolean(),
  text: z.string().optional(),
  maxLength: z.number().optional(),
  targetAccount: z.string().optional(),
  targetPostId: z.string().optional(),
  targetPostUrl: z.string().optional(),
  targetAuthor: z.string().optional(),
  targetPreview: z.string().optional(),
  replySettings: z
    .enum([
      "everyone",
      "mentionedUsers",
      "following",
      "subscribers",
      "verified",
    ])
    .optional(),
  recipientHandle: z.string().optional(),
  recipientUserId: z.string().optional(),
  dmConversationId: z.string().optional(),
  encryptedDm: z.boolean().optional(),
  dmProtocolNotice: z.string().optional(),
  mediaAttachments: z.array(XWriteMediaAttachmentSchema).optional(),
  contentRedacted: z.boolean().optional(),
})
export type XWriteProposalSpec = z.infer<typeof XWriteProposalSpecSchema>

export const XWriteProposalSchema = z.object({
  ok: z.boolean().optional(),
  kind: z.literal("x_write_proposal"),
  status: z.string(),
  executionTarget: z.literal("device_local").default("device_local"),
  neverAutoPost: z.boolean().default(true),
  requiresExplicitApproval: z.boolean().default(true),
  message: z.string().default(""),
  spec: XWriteProposalSpecSchema,
})
export type XWriteProposal = z.infer<typeof XWriteProposalSchema>

export function parseXWriteProposal(value: unknown): XWriteProposal | null {
  const result = XWriteProposalSchema.safeParse(value)
  return result.success ? result.data : null
}
