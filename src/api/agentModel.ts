import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * The model and space an agent runs in, as the backend resolves them for the
 * signed-in person (`pkg/services/agentmodel`, DITTO-2130). `model` is what
 * their next turn with the agent runs on; the app never re-derives it.
 */
export const AgentModelSchema = z.object({
  /** The model the agent's turns run on. */
  model: z.string(),
  /** The account's preferred main model. */
  accountModel: z.string(),
  /** The agent's own model, "" when it uses the account's. */
  agentModel: z.string(),
  source: z.enum(["account", "agent"]),
  /** The agent has a model of its own this person may not pick. */
  agentModelUnavailable: z.boolean().optional().default(false),
  /** "" for a Main that has no stored agent yet. */
  agentId: z.string(),
  /** The space the agent lives in ("" = main memory). */
  kgId: z.string(),
})
export type AgentModel = z.infer<typeof AgentModelSchema>

export function agentModelUrl(threadId: string, kgId = "") {
  return `/api/v5/chat-threads/${encodeURIComponent(threadId)}/model?kg=${encodeURIComponent(kgId)}`
}

/** Sets the agent's own model, or clears it back to the account's with "". */
export function saveAgentModel(
  agentId: string,
  kgId: string,
  model: string,
  user: User
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/chat-agents/${encodeURIComponent(agentId)}/model?kg=${encodeURIComponent(kgId)}`,
    AgentModelSchema,
    model
      ? { user, method: "PUT", body: { model } }
      : { user, method: "DELETE" }
  )
}
