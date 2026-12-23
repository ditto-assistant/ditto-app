import {
  PersonalityJobStatusSchema,
  PersonalityRateLimitSchema,
} from "@/api/personalitySync"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { isTerminalPollError } from "@/types/errors"

/**
 * Hook to poll personality job status (processing, completed, error).
 * Polls every 5 seconds while a job is pending or processing (or recovering
 * from a transient initial error), backs off to 60 seconds once settled so
 * assessments started on another device are still discovered, and stops on
 * terminal HTTP errors.
 */
export function usePersonalityJobStatus() {
  return useDittoQuery({
    queryKey: "personalityJobStatus",
    url: (userId) => `/api/v4/users/${userId}/personality/job-status`,
    schema: PersonalityJobStatusSchema,
    refetchInterval: (query) => {
      if (isTerminalPollError(query.state.error)) return false
      const status = query.state.data?.status.status
      return !status || status === "processing" || status === "pending"
        ? 5000
        : 60000
    },
    refetchOnMount: false, // Reduce unnecessary requests
    refetchOnWindowFocus: false, // Reduce unnecessary requests
  })
}

/**
 * Hook to get personality rate limit info (can sync, hours remaining).
 * Polls every 30 seconds only while rate-limited (`!canRun`) so the countdown
 * updates; stops once syncing is allowed or on terminal errors.
 */
export function usePersonalityLastSync() {
  return useDittoQuery({
    queryKey: "personalityLastSync",
    url: (userId) => `/api/v4/users/${userId}/personality/rate-limit`,
    schema: PersonalityRateLimitSchema,
    refetchInterval: (query) => {
      if (isTerminalPollError(query.state.error)) return false
      const rateLimit = query.state.data?.rateLimit
      return !rateLimit || !rateLimit.canRun ? 30000 : false
    },
  })
}
