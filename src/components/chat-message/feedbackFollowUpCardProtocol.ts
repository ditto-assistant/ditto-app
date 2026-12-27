import { z } from "zod"

/**
 * send_feedback_followup is proposal-only on the backend: the model drafts
 * the follow-up, the user approves it here, and only then does it reach the
 * team (POST .../feedback-reports/{id}/messages).
 */
const FeedbackFollowUpProposalSchema = z.object({
  kind: z.literal("feedback_followup_proposal"),
  status: z.string(),
  message: z.string().default(""),
  reportId: z.string(),
  ticketLabel: z.string().optional(),
  title: z.string().default(""),
  body: z.string(),
})

export type FeedbackFollowUpProposal = z.infer<
  typeof FeedbackFollowUpProposalSchema
>

export function parseFeedbackFollowUpProposal(
  value: unknown
): FeedbackFollowUpProposal | null {
  const result = FeedbackFollowUpProposalSchema.safeParse(value)
  return result.success ? result.data : null
}
