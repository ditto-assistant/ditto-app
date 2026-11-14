import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * "Left on read": the questions, requests and promises in the user's
 * connected chats that are still waiting on them.
 *
 * GET /api/v5/owed-replies scans a bounded window of recent connector threads
 * (backend `pkg/services/owedreplies`). The model only points at messages;
 * every quote, name and timestamp here is copied from the stored message, so
 * a row can always be traced back to the chat it came from.
 */
export const OwedReplyKindSchema = z.enum(["question", "request", "commitment"])
export type OwedReplyKind = z.infer<typeof OwedReplyKindSchema>

export const OwedReplyStatusSchema = z.enum([
  "unanswered",
  "partly_answered",
  "answered_by_other",
])
export type OwedReplyStatus = z.infer<typeof OwedReplyStatusSchema>

export const OwedReplySchema = z.object({
  /** Stored message id: stable across scans, so dismissals keep applying. */
  id: z.string().min(1),
  sessionId: z.string().min(1),
  messageId: z.string().default(""),
  provider: z.string().default(""),
  /** Not sent by the backend yet (thread titles are sealed); the simulator fills it. */
  chatTitle: z.string().optional(),
  kind: OwedReplyKindSchema,
  status: OwedReplyStatusSchema.catch("unanswered"),
  person: z.object({
    name: z.string().min(1),
    id: z.string().optional(),
    avatarUrl: z.string().optional(),
  }),
  quote: z.string(),
  gist: z.string().default(""),
  importance: z.number().int().min(1).max(3).catch(2),
  sentAt: z.string(),
})
export type OwedReply = z.infer<typeof OwedReplySchema>

export const OwedRepliesResponseSchema = z.object({
  items: z.array(OwedReplySchema).default([]),
  scannedThreads: z.number().int().nonnegative().default(0),
  generatedAt: z.string().optional(),
  cached: z.boolean().optional(),
})
export type OwedRepliesResponse = z.infer<typeof OwedRepliesResponseSchema>

export const OwedReplyDraftSchema = z.object({
  text: z.string(),
  /** How many of the user's own messages informed the voice. */
  styleSamples: z.number().int().nonnegative().default(0),
})
export type OwedReplyDraft = z.infer<typeof OwedReplyDraftSchema>

export type OwedReplyTone = "" | "shorter" | "warmer" | "more_detail"

export const OWED_REPLIES_PATH = "/api/v5/owed-replies"
export const OWED_REPLY_DRAFT_PATH = "/api/v5/owed-replies/draft"

/**
 * Drafts one reply. The server re-reads the thread by id, so nothing the
 * client holds is trusted as the quote. Ditto never sends the result.
 */
export function draftOwedReply(
  item: Pick<OwedReply, "id" | "sessionId">,
  tone: OwedReplyTone = "",
  signal?: AbortSignal
): Promise<OwedReplyDraft> {
  return fetchDittoAPIOrThrow(OWED_REPLY_DRAFT_PATH, OwedReplyDraftSchema, {
    method: "POST",
    body: { sessionId: item.sessionId, id: item.id, ...(tone ? { tone } : {}) },
    signal,
  })
}
