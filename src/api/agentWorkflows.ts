import { z } from "zod"
import { AgentJobStatusSchema } from "@/api/agentJobs"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

// --- Workflow plan shape (matches pkg/services/agentjobs/orchestrator/types.go) ---

export const WorkflowSubTaskSchema = z.object({
  label: z.string(),
  prompt: z.string(),
  estimate: z
    .object({
      inputTokens: z.number().optional(),
      outputTokens: z.number().optional(),
      costMillicents: z.number().optional(),
      confidenceLowMillicents: z.number().optional(),
      confidenceHighMillicents: z.number().optional(),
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
      confidenceLowMillicents: z.number().optional(),
      confidenceHighMillicents: z.number().optional(),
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

// --- Workflow row (matches pkg/services/agentjobs/orchestrator/types.go: Workflow) ---

export const AgentWorkflowStatusSchema = z.enum([
  "planning",
  "awaiting_approval",
  "fanning_out",
  "running",
  "synthesizing",
  "completed",
  "failed",
  "cancelled",
])
export type AgentWorkflowStatus = z.infer<typeof AgentWorkflowStatusSchema>

/** What the single-workflow read says about each job the workflow started. */
export const AgentWorkflowJobSchema = z.object({
  id: z.string(),
  label: z.string(),
  status: AgentJobStatusSchema,
  actualMillicents: z.number(),
})
export type AgentWorkflowJob = z.infer<typeof AgentWorkflowJobSchema>

export const AgentWorkflowSchema = z.object({
  id: z.string(),
  userId: z.string(),
  parentChatId: z.string().nullable().optional(),
  kgId: z.string(),
  goal: z.string(),
  status: AgentWorkflowStatusSchema,
  plan: WorkflowPlanSchema.nullable().optional(),
  jobIds: z
    .array(z.string())
    .nullable()
    .transform((v) => v ?? []),
  // Absent in lists, and when the server couldn't read them.
  jobs: z.array(AgentWorkflowJobSchema).nullish(),
  estimatedMillicents: z.number(),
  actualMillicents: z.number(),
  actualInputTokens: z.number(),
  actualOutputTokens: z.number(),
  synthesisOutput: z.string().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  billingMode: z.string(),
  createdAt: z.string(),
  approvedAt: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  updatedAt: z.string(),
})
export type AgentWorkflow = z.infer<typeof AgentWorkflowSchema>

export const AgentWorkflowListResponseSchema = z.object({
  workflows: z
    .array(AgentWorkflowSchema)
    .nullable()
    .transform((v) => v ?? []),
  total: z.number(),
})
export type AgentWorkflowListResponse = z.infer<
  typeof AgentWorkflowListResponseSchema
>

export function listAgentWorkflows(
  userId: string,
  options?: {
    status?: AgentWorkflowStatus
    limit?: number
    offset?: number
    kg?: string
  }
): Promise<Result<AgentWorkflowListResponse>> {
  const params = new URLSearchParams()
  if (options?.status) params.set("status", options.status)
  if (options?.limit) params.set("limit", String(options.limit))
  if (options?.offset) params.set("offset", String(options.offset))
  // The active knowledge graph ("" = main). Scopes the list to that workspace
  // and, for a subscribed/shared graph, lets the server read the OWNER's runs.
  if (options?.kg) params.set("kg", options.kg)
  const qs = params.toString()
  return fetchDittoAPI(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/workflows${qs ? `?${qs}` : ""}`,
    AgentWorkflowListResponseSchema
  )
}

export function getAgentWorkflow(
  userId: string,
  workflowId: string,
  kg?: string
): Promise<Result<AgentWorkflow>> {
  const qs = kg ? `?kg=${encodeURIComponent(kg)}` : ""
  return fetchDittoAPI(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/workflows/${encodeURIComponent(workflowId)}${qs}`,
    AgentWorkflowSchema
  )
}

export interface CreateAgentWorkflowPayload {
  goal: string
  billingMode?: "ditto_tokens" | "byok_openrouter"
  maxParallel?: number
  synthesizerModel?: string
  // The active knowledge graph to run in ("" / omitted = main). The server
  // gates a non-empty graph by write access and tags the workflow + child jobs.
  kgID?: string
}

/**
 * createAgentWorkflow plans a new workflow directly (without going through
 * the chatv2 LLM tool). Returns the AgentWorkflow row in `awaiting_approval`
 * — the caller renders the plan and calls approveAgentWorkflow when the
 * user clicks Apply.
 */
export function createAgentWorkflow(
  userId: string,
  payload: CreateAgentWorkflowPayload
): Promise<Result<AgentWorkflow>> {
  return fetchDittoAPI(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/workflows`,
    AgentWorkflowSchema,
    { method: "POST", body: payload }
  )
}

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

export const CancelAgentWorkflowResponseSchema = z.object({
  workflowId: z.string(),
  // Loose z.string() (parity with the approve response) so an unexpected status
  // value can't fail the parse and surface a *successful* cancel as an error.
  status: z.string(),
})
export type CancelAgentWorkflowResponse = z.infer<
  typeof CancelAgentWorkflowResponseSchema
>

/**
 * cancelAgentWorkflow marks a workflow cancelled and best-effort cancels each
 * child agent job. Like approveAgentWorkflow, this is intentionally NOT an LLM
 * tool — destroying running work is a user-driven click against this endpoint.
 */
export function cancelAgentWorkflow(
  userId: string,
  workflowId: string
): Promise<Result<CancelAgentWorkflowResponse>> {
  return fetchDittoAPI(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/workflows/${encodeURIComponent(workflowId)}/cancel`,
    CancelAgentWorkflowResponseSchema,
    { method: "POST" }
  )
}
