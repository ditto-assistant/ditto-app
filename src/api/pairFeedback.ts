import { z } from "zod"
import { fetchDittoAPI, FetchDittoAPIOptions } from "@/lib/fetchDittoAPI"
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

type FeedbackResponse = z.infer<typeof FeedbackResponseSchema>

interface SubmitFeedbackRequest {
  feedbackType: FeedbackType
  comment?: string
}

/**
 * Submit feedback for a message pair (like/dislike with optional comment)
 */
export function submitPairFeedback({
  pairId,
  kgId,
  feedbackType,
  comment,
}: {
  pairId: string
  kgId?: string
  feedbackType: FeedbackType
  comment?: string
}): Promise<Result<FeedbackResponse>> {
  const body: SubmitFeedbackRequest = {
    feedbackType,
    ...(comment && { comment }),
  }

  return fetchDittoAPI(
    (userId) =>
      `/api/v4/users/${userId}/pairs/${pairId}/feedback?kg=${encodeURIComponent(kgId ?? "")}`,
    FeedbackResponseSchema,
    { method: "POST", body } as FetchDittoAPIOptions
  )
}

/**
 * Delete feedback for a message pair
 */
export function deletePairFeedback({
  pairId,
  kgId,
}: {
  pairId: string
  kgId?: string
}): Promise<Result<FeedbackResponse>> {
  return fetchDittoAPI(
    (userId) =>
      `/api/v4/users/${userId}/pairs/${pairId}/feedback?kg=${encodeURIComponent(kgId ?? "")}`,
    FeedbackResponseSchema,
    { method: "DELETE" }
  )
}
