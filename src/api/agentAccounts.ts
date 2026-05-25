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
})

export type AgentClaimResponse = z.infer<typeof AgentClaimResponseSchema>

export function claimAgentAccount(
  claimToken: string
): Promise<Result<AgentClaimResponse>> {
  return fetchDittoAPI("/api/v5/agents/claim", AgentClaimResponseSchema, {
    method: "POST",
    body: { claimToken },
  })
}
