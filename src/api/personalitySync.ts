import { z } from "zod"
import { routes } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

// Job status response schema (from /personality/job-status)
const PersonalityJobStatusSchema = z.object({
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
const PersonalityRateLimitSchema = z.object({
  rateLimit: z.object({
    canRun: z.boolean(),
    lastAssessmentTime: z.string().optional(),
    hoursRemaining: z.number(),
  }),
})

export type PersonalityRateLimit = z.infer<typeof PersonalityRateLimitSchema>

// Combined type for backwards compatibility
export type PersonalityLastSync = {
  canSync: boolean
  lastSyncTime: string | null
  hoursUntilNextSync: number
  isProcessing: boolean
  status: string | null
}

export async function getPersonalityJobStatus(
  userID: string
): Promise<PersonalityJobStatus | Error> {
  try {
    const response = await fetchWithDittoHeaders(
      () => routes.personalityJobStatus(userID),
      {
        method: "GET",
        headers: { Accept: "application/json" },
      }
    )

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to get job status: HTTP ${response.status} - ${errorText}`
      )
    }

    const data = await response.json()

    const validatedData = PersonalityJobStatusSchema.safeParse(data)
    if (!validatedData.success) {
      console.error("Validation error:", validatedData.error)
      return new Error("Invalid response from server")
    }

    return validatedData.data
  } catch (error) {
    console.error("Error getting personality job status:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}

export async function getPersonalityRateLimit(
  userID: string
): Promise<PersonalityRateLimit | Error> {
  try {
    const response = await fetchWithDittoHeaders(
      () => routes.personalityRateLimit(userID),
      {
        method: "GET",
        headers: { Accept: "application/json" },
      }
    )

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to get rate limit: HTTP ${response.status} - ${errorText}`
      )
    }

    const data = await response.json()

    const validatedData = PersonalityRateLimitSchema.safeParse(data)
    if (!validatedData.success) {
      console.error("Validation error:", validatedData.error)
      return new Error("Invalid response from server")
    }

    return validatedData.data
  } catch (error) {
    console.error("Error getting personality rate limit:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}

/**
 * Combined function that fetches both job status and rate limit.
 * Provides backwards compatibility with the old getPersonalityLastSync function.
 */
export async function getPersonalityLastSync(
  userID: string
): Promise<PersonalityLastSync | Error> {
  try {
    // Fetch both endpoints in parallel
    const [jobStatusResult, rateLimitResult] = await Promise.all([
      getPersonalityJobStatus(userID),
      getPersonalityRateLimit(userID),
    ])

    if (jobStatusResult instanceof Error) {
      return jobStatusResult
    }

    if (rateLimitResult instanceof Error) {
      return rateLimitResult
    }

    const jobStatus = jobStatusResult.status
    const rateLimit = rateLimitResult.rateLimit

    // Check if currently processing
    const isProcessing =
      jobStatus.status === "pending" || jobStatus.status === "processing"

    return {
      canSync: rateLimit.canRun,
      lastSyncTime: rateLimit.lastAssessmentTime ?? null,
      hoursUntilNextSync: rateLimit.hoursRemaining,
      isProcessing,
      status: jobStatus.status,
    }
  } catch (error) {
    console.error("Error getting personality last sync:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}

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

export async function triggerPersonalityAssessment(
  userID: string,
  force = false
): Promise<TriggerPersonalityResponse | Error> {
  try {
    const response = await fetchWithDittoHeaders(
      () => routes.personalityAssessmentStart(userID),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force }),
      }
    )

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    if (response.status === 429) {
      return new Error("Rate limit exceeded - 24 hours between assessments")
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to trigger assessment: HTTP ${response.status} - ${errorText}`
      )
    }

    const data = await response.json()

    const validatedData = TriggerPersonalityResponseSchema.safeParse(data)
    if (!validatedData.success) {
      console.error("Validation error:", validatedData.error)
      return new Error("Invalid response from server")
    }

    return validatedData.data
  } catch (error) {
    console.error("Error triggering personality assessment:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}
