import { z } from "zod"
import { WorkflowPlanSchema } from "@/api/agentWorkflows"

/**
 * WorkflowApprovalProposalSchema mirrors the JSON envelope the backend's
 * execute_agent_workflow tool emits (pkg/api/v2/chatv2-tools.go). The tool
 * only PLANS — this card commits the plan when the user clicks Apply. The
 * approve endpoint is intentionally NOT an LLM tool, so this click is the
 * single structural gate before workers run.
 */
export const WorkflowApprovalProposalSchema = z.object({
  kind: z.literal("workflow_approval_proposal"),
  status: z.string(),
  workflowId: z.string(),
  goal: z.string(),
  plan: WorkflowPlanSchema.nullable().optional(),
  estimatedMillicents: z.number(),
  billingMode: z.string().optional(),
  createdAt: z.string().optional(),
})

export type WorkflowApprovalProposal = z.infer<
  typeof WorkflowApprovalProposalSchema
>
