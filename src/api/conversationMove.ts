import { z } from "zod"
import { ChatAgentThreadSchema } from "@/api/chatAgents"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/**
 * Moving a conversation to a new chat
 * (`POST /api/v5/chat-agents/{id}/threads/{threadId}/move`).
 *
 * A message sent from Home is placed into the chat it seems to continue, or
 * into Main. When that was the wrong place, this moves the conversation out:
 * the backend creates a chat under the same agent and re-homes the
 * conversation's messages into it in one transaction. The conversation is the
 * given pair and everything after it, up to the next conversation that started
 * in that thread.
 *
 * It is refused, with nothing changed, while a reply is still being written
 * (`move_busy`), once that part of the chat was summarized
 * (`move_summarized`), when nothing precedes the conversation
 * (`move_nothing_before`), or when the messages are someone else's
 * (`move_forbidden`).
 *
 * The new chat remembers where it came from (`metadata.movedFrom`), and
 * `.../threads/{threadId}/move-back` undoes the move: everything in that chat
 * returns to the chat it left, at the times it was said, and the emptied chat
 * is retired. That is refused when the chat was not created by a move
 * (`move_no_origin`) or the chat it came from is no longer there
 * (`move_origin_gone`).
 */
export const ConversationMoveResponseSchema = z.object({
  thread: ChatAgentThreadSchema,
  movedPairs: z.number().default(0),
})
export type ConversationMoveResponse = z.infer<
  typeof ConversationMoveResponseSchema
>

const seg = (v: string) => encodeURIComponent(v)

export function moveConversationToNewChat(
  agentID: string,
  threadID: string,
  fromPairID: string,
  kg?: string
): Promise<Result<ConversationMoveResponse>> {
  const path = `/api/v5/chat-agents/${seg(agentID)}/threads/${seg(threadID)}/move`
  return fetchDittoAPI(
    kg ? `${path}?kg=${encodeURIComponent(kg)}` : path,
    ConversationMoveResponseSchema,
    { method: "POST", body: { fromPairID } }
  )
}

export const ConversationMoveBackResponseSchema = z.object({
  /** The chat the conversation returned to (the agent's main thread id for Main). */
  originThreadID: z.string(),
  movedPairs: z.number().default(0),
})
export type ConversationMoveBackResponse = z.infer<
  typeof ConversationMoveBackResponseSchema
>

export function moveConversationBack(
  agentID: string,
  threadID: string,
  kg?: string
): Promise<Result<ConversationMoveBackResponse>> {
  const path = `/api/v5/chat-agents/${seg(agentID)}/threads/${seg(threadID)}/move-back`
  return fetchDittoAPI(
    kg ? `${path}?kg=${encodeURIComponent(kg)}` : path,
    ConversationMoveBackResponseSchema,
    { method: "POST", body: {} }
  )
}
