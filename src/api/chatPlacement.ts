import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/**
 * Deciding which chat a message typed on Home belongs in
 * (`POST /api/v5/chat-agents/{id}/placement`).
 *
 * The backend judges whether the message continues one of the agent's existing
 * chats. `placed: true` names that chat; otherwise the message belongs in the
 * agent's main thread and `reason` says why ("no_match", "low_confidence",
 * "no_candidates", "unavailable", "empty_message", "disabled").
 *
 * "Not placed" is an ordinary answer, not a failure: an unsure or unreachable
 * model answers it too. A send must never fail because of placement, so callers
 * treat an error from this call the same way and send to Main.
 */
export const ChatPlacementResponseSchema = z.object({
  placed: z.boolean().default(false),
  threadID: z.string().default(""),
  title: z.string().default(""),
  reason: z.string().default(""),
  confidence: z.number().default(0),
})
export type ChatPlacementResponse = z.infer<typeof ChatPlacementResponseSchema>

const seg = (v: string) => encodeURIComponent(v)

/**
 * `signal` cancels a question nobody is waiting on any more: a draft the user
 * kept typing past, or a send that stopped waiting and went to Main.
 */
export function placeChatMessage(
  agentID: string,
  message: string,
  kg?: string,
  signal?: AbortSignal
): Promise<Result<ChatPlacementResponse>> {
  const path = `/api/v5/chat-agents/${seg(agentID)}/placement`
  return fetchDittoAPI(
    kg ? `${path}?kg=${encodeURIComponent(kg)}` : path,
    ChatPlacementResponseSchema,
    { method: "POST", body: { message }, signal }
  )
}
