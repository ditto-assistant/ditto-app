import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * "Save this as a workflow?" offer the backend records on a chat pair
 * (`metadata.workflowSuggestion`). It is decided a few seconds AFTER the turn
 * (a background judge) and announced as a `workflow.suggestion` frame on the
 * author's own user stream (`userstream:<uid>`, no streamID or seq); a client
 * that wasn't connected picks it up from the pair's metadata on the next
 * load. It never rides the turn's own stream. See backend
 * docs/roadmap/2026-09-conversation-to-workflow.md §4.3.
 */
export const WORKFLOW_SUGGESTION_STATUSES = [
  "open",
  "accepted",
  "dismissed",
  "muted",
] as const

export type WorkflowSuggestionStatus =
  (typeof WORKFLOW_SUGGESTION_STATUSES)[number]

/** The statuses a person can set; `open` is only ever written by the server. */
export type WorkflowSuggestionAnswer = Exclude<WorkflowSuggestionStatus, "open">

export const WorkflowSuggestionSchema = z.object({
  version: z.number(),
  status: z.enum(WORKFLOW_SUGGESTION_STATUSES),
  stepCount: z.number(),
  toolCount: z.number().optional().default(0),
  integrations: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  title: z.string().optional().default(""),
  // The turn's tool fingerprint; what "Don't suggest this" mutes. Opaque to
  // the client.
  signature: z.string().optional().default(""),
})
export type WorkflowSuggestion = z.infer<typeof WorkflowSuggestionSchema>

export const MessageMentionSchema = z.object({
  type: z.enum(["agent", "user"]),
  id: z.string(),
  name: z.string().optional(),
  token: z.string().optional(),
})

export const RespondingAgentSchema = z.object({
  id: z.string(),
  name: z.string(),
})

export const MentionChainSchema = z.object({
  originAgentID: z.string().optional(),
  originPairID: z.string().optional(),
  triggeredByAgentID: z.string().optional(),
  triggeredByAgentName: z.string().optional(),
  path: z.array(z.string()).optional(),
  blockedAgentIDs: z.array(z.string()).optional(),
  hop: z.number().optional().default(0),
  maxHops: z.number().optional().default(3),
  stoppedByHopCap: z.boolean().optional(),
})

/**
 * A pair's `metadata`. Other keys pass through untouched; a malformed
 * suggestion is dropped rather than failing the whole conversations page.
 */
export const PairMetadataSchema = z
  .object({
    workflowSuggestion: WorkflowSuggestionSchema.optional().catch(undefined),
    mentions: z.array(MessageMentionSchema).optional().catch(undefined),
    respondingAgent: RespondingAgentSchema.optional().catch(undefined),
    mentionChain: MentionChainSchema.optional().catch(undefined),
  })
  .passthrough()
export type PairMetadata = z.infer<typeof PairMetadataSchema>

/** `workflow.suggestion` payload (the user-stream frame's `data`). */
export const WorkflowSuggestionEventSchema = z.object({
  pairId: z.string().min(1),
  suggestion: WorkflowSuggestionSchema,
})
export type WorkflowSuggestionEvent = z.infer<
  typeof WorkflowSuggestionEventSchema
>

/** Parse a `workflow.suggestion` payload; null when it isn't one. */
export function parseWorkflowSuggestionEvent(
  data: unknown
): WorkflowSuggestionEvent | null {
  const parsed = WorkflowSuggestionEventSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

/** The backend answers this code (404) when the chip is switched off. */
export const INLINE_SUGGESTIONS_UNAVAILABLE_CODE =
  "workflow_inline_suggestions_unavailable"

/**
 * Answer a suggestion, or acknowledge it. The server only applies allowed
 * transitions and always returns the status on record, so callers render from
 * the response.
 *
 * `seen` is an acknowledgement, not an answer: the chip was actually on
 * screen. It never changes the status (the reply usually still says `open`),
 * is recorded once, and is harmless to repeat. The backend's backoff only
 * counts a chip as ignored once it was reported seen.
 */
export function setWorkflowSuggestionStatus(
  userId: string,
  pairId: string,
  status: WorkflowSuggestionAnswer | "seen"
): Promise<Result<WorkflowSuggestionEvent>> {
  return fetchDittoAPI(
    `/api/v2/users/${userId}/chat-pairs/${encodeURIComponent(pairId)}/workflow-suggestion`,
    WorkflowSuggestionEventSchema,
    { method: "POST", body: { status } }
  )
}
