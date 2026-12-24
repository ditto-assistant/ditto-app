import { z } from "zod"

/**
 * WorkflowActionProposalSchema mirrors the backend workflowActionProposal
 * emitted by the in-chat manage_workflow tool
 * (pkg/api/v2/chatv2-workflow-manage.go). The tool only PROPOSES; this card
 * pauses, resumes or deletes the workflow when the user clicks its button.
 */
export const WorkflowActionProposalSchema = z.object({
  kind: z.literal("workflow_action_proposal"),
  status: z.string(),
  action: z.enum(["pause", "resume", "delete"]),
  recipeId: z.string(),
  automationId: z.string().optional(),
  name: z.string(),
  schedule: z.string().optional(),
  summary: z.string(),
})

export type WorkflowActionProposal = z.infer<
  typeof WorkflowActionProposalSchema
>
