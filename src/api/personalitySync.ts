import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

// Job status response schema (from /personality/job-status)
export const PersonalityJobStatusSchema = z.object({
  status: z.object({
    userId: z.string(),
    status: z.string(),
    lastAssessmentTime: z.string().optional(),
    messageCount: z.number().optional(),
    errorMessage: z.string().optional(),
    startedAt: z.string().optional(),
    completedAt: z.string().optional(),
  }),
})

export type PersonalityJobStatus = z.infer<typeof PersonalityJobStatusSchema>

// Rate limit response schema (from /personality/rate-limit)
export const PersonalityRateLimitSchema = z.object({
  rateLimit: z.object({
    canRun: z.boolean(),
    lastAssessmentTime: z.string().optional(),
    hoursRemaining: z.number(),
  }),
})

// Trigger personality assessment
const TriggerPersonalityResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  jobId: z.string().optional(),
  status: z.string(),
})

export type TriggerPersonalityResponse = z.infer<
  typeof TriggerPersonalityResponseSchema
>

/**
 * Trigger a personality assessment
 * @param force - Force assessment even if rate limited
 * @returns Result<TriggerPersonalityResponse> - caller can check for "HTTP 429" in error for rate limit
 */
export function triggerPersonalityAssessment(force = false) {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/personality/assessment`,
    TriggerPersonalityResponseSchema,
    { method: "POST", body: { force } }
  )
}
