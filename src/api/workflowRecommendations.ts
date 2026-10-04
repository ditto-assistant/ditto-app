import { z } from "zod"
import {
  type RecipeThreadSynthesis,
  RecipeThreadSynthesisSchema,
  SuggestedScheduleSchema,
} from "@/api/recipes"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { RecommendationEntry } from "@/lib/workflowEvents"
import type { Result } from "@/types/common"

/**
 * Suggested workflows: tasks the person keeps asking for, found across their
 * chats, imported chats and documents after memory sync. Listed on the
 * Workflows page with their evidence; nothing is pushed. See backend
 * docs/roadmap/2026-09-conversation-to-workflow.md §10.3–10.6.
 */

export const WORKFLOW_RECOMMENDATION_STATUSES = [
  "open",
  "accepted",
  "dismissed",
  "muted",
] as const
export type WorkflowRecommendationStatus =
  (typeof WORKFLOW_RECOMMENDATION_STATUSES)[number]

/** What a person can answer; `open` is only ever written by the server. */
export type WorkflowRecommendationAnswer = Exclude<
  WorkflowRecommendationStatus,
  "open"
>

export const RECOMMENDATION_CADENCE_KINDS = [
  "daily",
  "weekdays",
  "weekly",
  "monthly",
  "irregular",
] as const
export type RecommendationCadenceKind =
  (typeof RECOMMENDATION_CADENCE_KINDS)[number]

const text = z
  .string()
  .nullish()
  .transform((v) => v ?? "")

export const RecommendationCadenceSchema = z.object({
  // An unknown kind reads as irregular: the app then claims no rhythm.
  kind: z.enum(RECOMMENDATION_CADENCE_KINDS).catch("irregular"),
  note: text,
})
export type RecommendationCadence = z.infer<typeof RecommendationCadenceSchema>

const NO_CADENCE: RecommendationCadence = { kind: "irregular", note: "" }

export const RecommendationOccurrenceSchema = z.object({
  pairId: text,
  // Empty for a document, which has no chat to open.
  sessionId: text,
  title: text,
  at: z.string().min(1),
  sourceKind: z.enum(["chat", "imported", "document"]).catch("chat"),
})
export type RecommendationOccurrence = z.infer<
  typeof RecommendationOccurrenceSchema
>

export const WorkflowRecommendationSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1),
  summary: text,
  why: text,
  confidence: z.number().catch(0),
  cadence: RecommendationCadenceSchema.nullish()
    .catch(NO_CADENCE)
    .transform((v) => v ?? NO_CADENCE),
  // A regular cadence's proposed schedule, for the editor to prefill.
  suggestedSchedule: SuggestedScheduleSchema.nullish()
    .catch(undefined)
    .transform((v) => v ?? undefined),
  // Newest first, at most 10. A malformed one is dropped, not the whole list.
  occurrences: z
    .array(z.unknown())
    .nullish()
    .transform((items) =>
      (items ?? []).flatMap((item) => {
        const parsed = RecommendationOccurrenceSchema.safeParse(item)
        return parsed.success ? [parsed.data] : []
      })
    ),
  status: z.enum(WORKFLOW_RECOMMENDATION_STATUSES),
})
export type WorkflowRecommendation = z.infer<
  typeof WorkflowRecommendationSchema
>

/**
 * GET …/workflow-recommendations: open ones, best first. One malformed entry
 * is dropped rather than hiding every suggestion, and anything not `open` is
 * left out whatever the server sends.
 */
export const WorkflowRecommendationListSchema = z.object({
  recommendations: z
    .array(z.unknown())
    .nullish()
    .transform((items) =>
      (items ?? []).flatMap((item) => {
        const parsed = WorkflowRecommendationSchema.safeParse(item)
        return parsed.success && parsed.data.status === "open"
          ? [parsed.data]
          : []
      })
    ),
})
export type WorkflowRecommendationList = z.infer<
  typeof WorkflowRecommendationListSchema
>

export const workflowRecommendationsPath = (userId: string) =>
  `/api/v2/users/${encodeURIComponent(userId)}/workflow-recommendations`

const recommendationPath = (userId: string, id: string) =>
  `${workflowRecommendationsPath(userId)}/${encodeURIComponent(id)}`

/** The backend answers this code when suggestions are switched off. */
export const RECOMMENDATIONS_UNAVAILABLE_CODE =
  "workflow_recommendations_unavailable"

/**
 * POST …/status answers `{id, status}`. Nothing depends on it, so a body the
 * app can't read (or none) still counts as recorded.
 */
export const RecommendationStatusResponseSchema = z
  .object({
    id: text,
    status: z
      .enum(WORKFLOW_RECOMMENDATION_STATUSES)
      .optional()
      .catch(undefined),
  })
  .catch({ id: "", status: undefined })

/**
 * Record the person's answer to a recommendation. `muted` ("Not interested")
 * is final: the backend never offers that task again and won't reopen it.
 */
export function setWorkflowRecommendationStatus(
  userId: string,
  id: string,
  status: WorkflowRecommendationAnswer
): Promise<Result<z.infer<typeof RecommendationStatusResponseSchema>>> {
  return fetchDittoAPI(
    `${recommendationPath(userId, id)}/status`,
    RecommendationStatusResponseSchema,
    { method: "POST", body: { status } }
  )
}

/**
 * Compile a recommendation into a workflow draft: the same body as
 * synthesize-from-thread (synthesis + source + suggestedSchedule), from the
 * recommendation's best occurrence.
 */
export function draftWorkflowFromRecommendation(
  userId: string,
  id: string,
  opts: {
    // Where the person started: the Workflows page (the default) or the
    // empty-chat starter. Analytics only.
    entry?: RecommendationEntry
    // Drafting takes a while; the caller may give up on it.
    signal?: AbortSignal
  } = {}
): Promise<Result<RecipeThreadSynthesis>> {
  return fetchDittoAPI(
    `${recommendationPath(userId, id)}/draft`,
    RecipeThreadSynthesisSchema,
    {
      method: "POST",
      body: opts.entry ? { entry: opts.entry } : {},
      signal: opts.signal,
    }
  )
}
