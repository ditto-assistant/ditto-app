import { z } from "zod"

/**
 * FeedbackApprovalProposalSchema mirrors the backend feedbackProposal emitted
 * by the in-chat file_feedback_for_team / update_feedback_draft tools
 * (pkg/api/v2/chatv2-feedback-tool.go, chatv2-feedback-lifecycle.go).
 *
 * New proposals carry `draftId`: the report already exists server-side as the
 * user's DRAFT (invisible to the team) and Send submits it. Proposals without a
 * draftId (older backends) create the report on Send. Either way nothing
 * reaches the team without that click — this card is the approval gate.
 */
const FeedbackReportSpecSchema = z.object({
  category: z.string(),
  title: z.string(),
  summary: z.string(),
  userMessageQuote: z.string().default(""),
  expectedBehavior: z.string().optional(),
  actualBehavior: z.string().optional(),
  impact: z.string().optional(),
  currentModel: z.string().optional(),
  sessionID: z.string().optional(),
  sourceToolCallId: z.string().optional(),
  // The backend serializes *bool as null when unset, and nil Go slices as
  // null, so accept null — otherwise the whole proposal fails to parse and
  // the card silently falls back to the raw JSON tool-result view.
  requestedFollowUp: z.boolean().nullable().optional(),
  reproductionSteps: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  conversationExcerpt: z.array(z.unknown()).nullable().optional(),
  attachmentMetadata: z.array(z.unknown()).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
})

const ProposalAttachmentSchema = z.object({
  id: z.string(),
  kind: z.string(),
  filename: z.string().default(""),
  contentType: z.string().optional(),
  included: z.boolean().default(true),
})

export const FeedbackApprovalProposalSchema = z.object({
  kind: z.literal("feedback_proposal"),
  status: z.string(),
  message: z.string().default(""),
  draftId: z.string().optional(),
  draftRevision: z.number().optional(),
  attachments: z
    .array(ProposalAttachmentSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  spec: FeedbackReportSpecSchema,
})

export type FeedbackApprovalProposal = z.infer<
  typeof FeedbackApprovalProposalSchema
>

export function parseFeedbackApprovalProposal(
  value: unknown
): FeedbackApprovalProposal | null {
  const result = FeedbackApprovalProposalSchema.safeParse(value)
  return result.success ? result.data : null
}
