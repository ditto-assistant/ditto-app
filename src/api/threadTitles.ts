import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/**
 * Naming a new thread from its opening prompt
 * (`POST /api/v5/chat-agents/{id}/threads/{threadId}/title`).
 *
 * The backend already titles threads after a turn is recorded, but that runs as
 * a River job in the worker process — after the reply has streamed and been
 * persisted as a memory pair — so a new row carries its writer default ("New
 * Thread") for as long as the whole turn takes. This endpoint asks for the
 * title up front, from the first user message alone, on the interactive model
 * policy (cheap and fast first). The app calls it alongside sending the
 * message, not before it: titling must never delay the send.
 *
 * `status: "skipped"` is an ordinary answer, not a failure — the thread was
 * already named, the user renamed it meanwhile, or the model gave nothing
 * usable. The post-turn job remains the backstop in that last case.
 */
export const ThreadTitleResponseSchema = z.object({
  title: z.string().default(""),
  status: z.enum(["renamed", "skipped"]).or(z.string()),
  reason: z.string().default("").optional(),
})
export type ThreadTitleResponse = z.infer<typeof ThreadTitleResponseSchema>

const seg = (v: string) => encodeURIComponent(v)

export function generateThreadTitle(
  agentID: string,
  threadID: string,
  prompt: string,
  kg?: string
): Promise<Result<ThreadTitleResponse>> {
  const path = `/api/v5/chat-agents/${seg(agentID)}/threads/${seg(threadID)}/title`
  return fetchDittoAPI(
    kg ? `${path}?kg=${encodeURIComponent(kg)}` : path,
    ThreadTitleResponseSchema,
    { method: "POST", body: { prompt } }
  )
}
