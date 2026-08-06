import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

/** A single agent's persisted composer draft. */
export const AgentDraftSchema = z.object({
  agentID: z.string().optional().default("main"),
  kgID: z.string().optional().default(""),
  prompt: z.string(),
})
export type AgentDraft = z.infer<typeof AgentDraftSchema>

/**
 * Draft storage is per-agent, keyed by the active thread/agent id ("main" for
 * the default thread). These hit the agent-scoped endpoints
 * (GET/PATCH/DELETE /api/v5/agents/{id}/draft) so each agent keeps its own
 * in-progress composer text; the GET side is fetched by usePromptStorage via
 * useDittoQuery.
 */
export const agentDraftPath = (agentID: string, kgID: string) =>
  `/api/v5/agents/${encodeURIComponent(agentID)}/draft?kg=${encodeURIComponent(kgID)}`

/** Persist an agent's draft (PATCH). */
export function saveAgentDraft(agentID: string, kgID: string, prompt: string) {
  return fetchDittoAPI(agentDraftPath(agentID, kgID), AgentDraftSchema, {
    method: "PATCH",
    body: { prompt },
  })
}

/** Clear an agent's draft (DELETE) — used when the composer is emptied/sent. */
export function deleteAgentDraft(agentID: string, kgID: string) {
  return fetchDittoAPI(agentDraftPath(agentID, kgID), z.void(), {
    method: "DELETE",
  })
}
