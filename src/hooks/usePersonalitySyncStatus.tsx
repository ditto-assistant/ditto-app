import { useQuery } from "@tanstack/solid-query"
import {
  getPersonalityJobStatus,
  getPersonalityLastSync,
  PersonalityJobStatus,
  PersonalityLastSync,
} from "@/api/personalitySync"

/**
 * Hook to poll personality job status (processing, completed, error).
 * Uses v4 API with HTTP caching.
 */
export function usePersonalityJobStatus(userID: string | undefined) {
  return useQuery<PersonalityJobStatus, Error>(() => ({
    queryKey: ["personalityJobStatus", userID],
    queryFn: async () => {
      if (!userID) throw new Error("User ID is required")
      const result = await getPersonalityJobStatus(userID)
      if (result instanceof Error) {
        throw result
      }
      return result
    },
    enabled: !!userID,
    refetchInterval: 5000, // Poll every 5 seconds
    refetchOnMount: false, // Reduce unnecessary requests
    refetchOnWindowFocus: false, // Reduce unnecessary requests
  }))
}

/**
 * Hook to get personality last sync info including rate limit.
 * Combines job status and rate limit data.
 */
export function usePersonalityLastSync(userID: string | undefined) {
  return useQuery<PersonalityLastSync, Error>(() => ({
    queryKey: ["personalityLastSync", userID],
    queryFn: async () => {
      if (!userID) throw new Error("User ID is required")
      const result = await getPersonalityLastSync(userID)
      if (result instanceof Error) {
        throw result
      }
      return result
    },
    enabled: !!userID,
    refetchInterval: 30000, // Poll every 30 seconds (rate limits don't change as frequently)
  }))
}

// Re-export types for convenience
export type { PersonalityJobStatus, PersonalityLastSync }
