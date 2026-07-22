import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

/** A single agent's persisted composer draft. */
export const AgentDraftSchema = z.object({ prompt: z.string() })
export type AgentDraft = z.infer<typeof AgentDraftSchema>

/**
 * Draft storage is per-agent, keyed by the active thread/agent id ("main" for
 * the default thread). These hit the agent-scoped endpoints
 * (GET/PATCH/DELETE /api/v5/agents/{id}/draft) so each agent keeps its own
 * in-progress composer text; the GET side is fetched by usePromptStorage via
 * useDittoQuery.
 */
export const agentDraftPath = (agentID: string) =>
  `/api/v5/agents/${encodeURIComponent(agentID)}/draft`

/** Persist an agent's draft (PATCH). */
export function saveAgentDraft(agentID: string, prompt: string) {
  return fetchDittoAPI(agentDraftPath(agentID), AgentDraftSchema, {
    method: "PATCH",
    body: { prompt },
  })
}

/** Clear an agent's draft (DELETE) — used when the composer is emptied/sent. */
export function deleteAgentDraft(agentID: string) {
  return fetchDittoAPI(agentDraftPath(agentID), z.void(), {
    method: "DELETE",
  })
}
