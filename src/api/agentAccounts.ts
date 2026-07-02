import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

export const AgentClaimResponseSchema = z.object({
  accountID: z.string(),
  userID: z.string(),
  apiKeyID: z.number(),
  agentCaller: z.string().optional(),
  claimedByUserID: z.string(),
  claimedAt: z.coerce.date().optional().nullable(),
  // Set when the agent was claimed into a dedicated graph; its saves default there.
  scopedKgID: z.string().optional().default(""),
})

export type AgentClaimResponse = z.infer<typeof AgentClaimResponseSchema>

// claimAgentAccount claims an agent. Pass `graph` (a dedicated-graph app_id the
// caller owns) to scope the agent's key to that graph so its saves default there
// instead of the caller's main KG.
export function claimAgentAccount(
  claimToken: string,
  graph?: string
): Promise<Result<AgentClaimResponse>> {
  return fetchDittoAPI("/api/v5/agents/claim", AgentClaimResponseSchema, {
    method: "POST",
    body: graph ? { claimToken, graph } : { claimToken },
  })
}

// --- Thread move (move a thread's memories into a dedicated graph) ---

export const MoveThreadResponseSchema = z.object({
  movingPairs: z.number().default(0),
  subjectsMoved: z.number().default(0),
  subjectsDuplicated: z.number().default(0),
  subjectsMerged: z.number().default(0),
  rekeyedKeyID: z.number().optional().default(0),
})

export type MoveThreadResponse = z.infer<typeof MoveThreadResponseSchema>

// moveThread moves a conversation thread's memories into a dedicated graph the
// caller owns (targetAppID), re-routing the thread's agent to write there.
export function moveThread(
  sessionId: string,
  targetAppID: string
): Promise<Result<MoveThreadResponse>> {
  return fetchDittoAPI("/api/v5/threads/move", MoveThreadResponseSchema, {
    method: "POST",
    body: { sessionId, targetAppID },
  })
}

// --- Agent account management ---

export const AGENT_STATUSES = ["active", "paused", "revoked"] as const
export const AgentStatusSchema = z.enum(AGENT_STATUSES)
export type AgentStatus = z.infer<typeof AgentStatusSchema>

export const AGENT_READ_SCOPES = ["all", "restricted"] as const
export const AgentReadScopeSchema = z.enum(AGENT_READ_SCOPES)
export type AgentReadScope = z.infer<typeof AgentReadScopeSchema>

export const AgentAccountSchema = z.object({
  id: z.string(),
  agentUserID: z.string(),
  agentCaller: z.string().optional().nullable(),
  status: AgentStatusSchema,
  readonly: z.boolean(),
  readScope: AgentReadScopeSchema,
  createdAt: z.coerce.date().optional().nullable(),
  claimedAt: z.coerce.date().optional().nullable(),
  lastUsedAt: z.coerce.date().optional().nullable(),
  threadGrantCount: z.number().optional().default(0),
})

export type AgentAccount = z.infer<typeof AgentAccountSchema>

export const AgentAccountListResponseSchema = z.object({
  agents: z.array(AgentAccountSchema),
})

export type AgentAccountListResponse = z.infer<
  typeof AgentAccountListResponseSchema
>

export const AgentThreadsResponseSchema = z.object({
  threadIds: z.array(z.string()),
})

export type AgentThreadsResponse = z.infer<typeof AgentThreadsResponseSchema>

export interface UpdateAgentInput {
  readonly?: boolean
  readScope?: AgentReadScope
}

export function listAgentAccounts(): Promise<Result<AgentAccountListResponse>> {
  return fetchDittoAPI("/api/v5/agents", AgentAccountListResponseSchema)
}

export function pauseAgentAccount(
  agentId: string
): Promise<Result<AgentAccount>> {
  return fetchDittoAPI(`/api/v5/agents/${agentId}/pause`, AgentAccountSchema, {
    method: "POST",
  })
}

export function resumeAgentAccount(
  agentId: string
): Promise<Result<AgentAccount>> {
  return fetchDittoAPI(`/api/v5/agents/${agentId}/resume`, AgentAccountSchema, {
    method: "POST",
  })
}

export function revokeAgentAccount(
  agentId: string
): Promise<Result<AgentAccount>> {
  return fetchDittoAPI(`/api/v5/agents/${agentId}/revoke`, AgentAccountSchema, {
    method: "POST",
  })
}

export function updateAgentAccount(
  agentId: string,
  input: UpdateAgentInput
): Promise<Result<AgentAccount>> {
  return fetchDittoAPI(`/api/v5/agents/${agentId}`, AgentAccountSchema, {
    method: "PATCH",
    body: input,
  })
}

export function getAgentThreads(
  agentId: string
): Promise<Result<AgentThreadsResponse>> {
  return fetchDittoAPI(
    `/api/v5/agents/${agentId}/threads`,
    AgentThreadsResponseSchema
  )
}

export function setAgentThreads(
  agentId: string,
  threadIds: string[]
): Promise<Result<AgentThreadsResponse>> {
  return fetchDittoAPI(
    `/api/v5/agents/${agentId}/threads`,
    AgentThreadsResponseSchema,
    { method: "PUT", body: { threadIds } }
  )
}
