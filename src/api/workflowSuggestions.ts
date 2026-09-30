import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * End-of-turn "save this as a workflow?" offer the backend records on a chat
 * pair (`metadata.workflowSuggestion`) and announces live as a
 * `workflow.suggestion` event. See backend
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

/**
 * A pair's `metadata`. Other keys pass through untouched; a malformed
 * suggestion is dropped rather than failing the whole conversations page.
 */
export const PairMetadataSchema = z
  .object({
    workflowSuggestion: WorkflowSuggestionSchema.optional().catch(undefined),
  })
  .passthrough()
export type PairMetadata = z.infer<typeof PairMetadataSchema>

/** `workflow.suggestion` payload (SSE `data.data`, WS frame `data`). */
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

/**
 * Answer a suggestion. The server only applies allowed transitions and always
 * returns the status on record, so callers render from the response.
 */
export function setWorkflowSuggestionStatus(
  userId: string,
  pairId: string,
  status: WorkflowSuggestionAnswer
): Promise<Result<WorkflowSuggestionEvent>> {
  return fetchDittoAPI(
    `/api/v2/users/${userId}/chat-pairs/${encodeURIComponent(pairId)}/workflow-suggestion`,
    WorkflowSuggestionEventSchema,
    { method: "POST", body: { status } }
  )
}
