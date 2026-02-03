import { z } from "zod"
import { FetchDittoAPIOptions, fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Feedback types
export type FeedbackType = "like" | "dislike"

// Request/Response schemas
export const FeedbackResponseSchema = z.object({
  success: z.boolean(),
  pairId: z.string(),
  feedbackType: z.enum(["like", "dislike"]).optional(),
  comment: z.string().nullable().optional(),
  message: z.string().optional(),
})

export type FeedbackResponse = z.infer<typeof FeedbackResponseSchema>

export interface SubmitFeedbackRequest {
  feedbackType: FeedbackType
  comment?: string
}

/**
 * Submit feedback for a message pair (like/dislike with optional comment)
 */
export function submitPairFeedback({
  pairId,
  feedbackType,
  comment,
}: {
  pairId: string
  feedbackType: FeedbackType
  comment?: string
}): Promise<Result<FeedbackResponse>> {
  const body: SubmitFeedbackRequest = {
    feedbackType,
    ...(comment && { comment }),
  }

  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/pairs/${pairId}/feedback`,
    FeedbackResponseSchema,
    { method: "POST", body } as FetchDittoAPIOptions
  )
}

/**
 * Get existing feedback for a message pair
 */
export function getPairFeedback({
  pairId,
}: {
  pairId: string
}): Promise<Result<FeedbackResponse | null>> {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/pairs/${pairId}/feedback`,
    FeedbackResponseSchema
  )
}

/**
 * Delete feedback for a message pair
 */
export function deletePairFeedback({
  pairId,
}: {
  pairId: string
}): Promise<Result<FeedbackResponse>> {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/pairs/${pairId}/feedback`,
    FeedbackResponseSchema,
    { method: "DELETE" }
  )
}
