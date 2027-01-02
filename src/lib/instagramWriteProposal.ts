import { z } from "zod"

// Apart from instagramWriteClient.ts because a chat reads proposals at startup;
// carrying one out loads with its card.

export const InstagramWriteActionSchema = z.enum([
  "create_post",
  "schedule_post",
  "cancel_scheduled_post",
])
export type InstagramWriteAction = z.infer<typeof InstagramWriteActionSchema>

export const InstagramWriteMediaAttachmentSchema = z.object({
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().optional(),
  altText: z.string().optional(),
  artifactId: z.string().optional(),
  agentId: z.string().optional(),
  artifactUri: z.string().optional(),
  contentPath: z.string().optional(),
  path: z.string().optional(),
})
export type InstagramWriteMediaAttachment = z.infer<
  typeof InstagramWriteMediaAttachmentSchema
>

export const InstagramWriteProposalSpecSchema = z.object({
  proposalId: z.string().min(1),
  toolCallId: z.string().optional(),
  idempotencyKey: z.string().optional(),
  toolName: z.string().min(1),
  action: InstagramWriteActionSchema,
  postKind: z.enum(["single", "carousel"]).optional(),
  editable: z.boolean(),
  caption: z.string().optional(),
  maxCaptionLength: z.number().optional(),
  location: z.string().optional(),
  scheduledFor: z.string().optional(),
  timezone: z.string().optional(),
  scheduledPostId: z.string().optional(),
  captionPreview: z.string().optional(),
  targetAccount: z.string().optional(),
  mediaAttachments: z.array(InstagramWriteMediaAttachmentSchema).optional(),
})
export type InstagramWriteProposalSpec = z.infer<
  typeof InstagramWriteProposalSpecSchema
>

export const InstagramWriteProposalSchema = z.object({
  ok: z.boolean().optional(),
  kind: z.literal("instagram_write_proposal"),
  status: z.string(),
  executionTarget: z.literal("device_local").default("device_local"),
  neverAutoPost: z.boolean().default(true),
  requiresExplicitApproval: z.boolean().default(true),
  message: z.string().default(""),
  spec: InstagramWriteProposalSpecSchema,
})
export type InstagramWriteProposal = z.infer<
  typeof InstagramWriteProposalSchema
>

export function parseInstagramWriteProposal(
  value: unknown
): InstagramWriteProposal | null {
  const result = InstagramWriteProposalSchema.safeParse(value)
  return result.success ? result.data : null
}
