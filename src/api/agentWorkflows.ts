import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Workflow plan shape (matches pkg/services/agentjobs/orchestrator/types.go) ---

export const WorkflowSubTaskSchema = z.object({
  label: z.string(),
  prompt: z.string(),
  estimate: z
    .object({
      inputTokens: z.number().optional(),
      outputTokens: z.number().optional(),
      costMillicents: z.number().optional(),
      confidenceLow: z.number().optional(),
      confidenceHigh: z.number().optional(),
    })
    .partial()
    .optional(),
})
export type WorkflowSubTask = z.infer<typeof WorkflowSubTaskSchema>

export const WorkflowPlanSchema = z.object({
  goal: z.string().optional(),
  rationale: z.string().optional(),
  synthesisPrompt: z.string().optional(),
  synthesizerModel: z.string().optional(),
  subTasks: z
    .array(WorkflowSubTaskSchema)
    .nullable()
    .transform((v) => v ?? []),
  estimate: z
    .object({
      inputTokens: z.number().optional(),
      outputTokens: z.number().optional(),
      costMillicents: z.number().optional(),
      confidenceLow: z.number().optional(),
      confidenceHigh: z.number().optional(),
    })
    .partial()
    .optional(),
  plannerCost: z
    .object({
      inputTokens: z.number().optional(),
      outputTokens: z.number().optional(),
      costMillicents: z.number().optional(),
    })
    .partial()
    .optional(),
})
export type WorkflowPlan = z.infer<typeof WorkflowPlanSchema>

// --- Approve endpoint response (pkg/api/v2/agent_jobs.go: ApproveAgentWorkflow) ---

export const ApproveAgentWorkflowResponseSchema = z.object({
  workflowId: z.string(),
  status: z.string(),
  approvedAt: z.string().nullable().optional(),
  estimatedMillicents: z.number(),
})
export type ApproveAgentWorkflowResponse = z.infer<
  typeof ApproveAgentWorkflowResponseSchema
>

/**
 * approveAgentWorkflow commits a planned workflow and launches its workers.
 *
 * The backend intentionally does NOT expose this as an LLM tool — committing
 * balance to a fan-out is a frontend Apply click, not something the chat model
 * can do autonomously. This is the structural counterpart of the approval gate.
 */
export function approveAgentWorkflow(
  userId: string,
  workflowId: string
): Promise<Result<ApproveAgentWorkflowResponse>> {
  return fetchDittoAPI(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/workflows/${encodeURIComponent(workflowId)}/approve`,
    ApproveAgentWorkflowResponseSchema,
    { method: "POST" }
  )
}
