import {
  PersonalityJobStatusSchema,
  PersonalityRateLimitSchema,
} from "@/api/personalitySync"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * Hook to poll personality job status (processing, completed, error).
 * Uses v4 API with HTTP caching.
 */
export function usePersonalityJobStatus() {
  return useDittoQuery({
    queryKey: "personalityJobStatus",
    url: (userId) => `/api/v4/users/${userId}/personality/job-status`,
    schema: PersonalityJobStatusSchema,
    refetchInterval: 5000, // Poll every 5 seconds
    refetchOnMount: false, // Reduce unnecessary requests
    refetchOnWindowFocus: false, // Reduce unnecessary requests
  })
}

/**
 * Hook to get personality rate limit info (can sync, hours remaining).
 * For processing status, use usePersonalityJobStatus instead.
 */
export function usePersonalityLastSync() {
  return useDittoQuery({
    queryKey: "personalityLastSync",
    url: (userId) => `/api/v4/users/${userId}/personality/rate-limit`,
    schema: PersonalityRateLimitSchema,
    refetchInterval: 30000, // Poll every 30 seconds
  })
}
