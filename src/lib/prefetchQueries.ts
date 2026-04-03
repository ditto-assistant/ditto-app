/**
 * Strategic query prefetching for modal data.
 *
 * These queries are prefetched after auth to warm the cache for:
 * - MemoriesDashboardModal (useSubjectGraph, useMemoryCount)
 * - PersonalityAssessmentModal (usePersonalityAssessments, useMemoryCount)
 * - Settings (useUser, useSubscriptionTiers)
 * - Main chat (useConversationHistory) - most critical for page load
 */
import { getUser } from "@/api/getUser"
import { getTopMemorySubjects } from "@/api/memories"
import { getSubscriptionTiers } from "@/api/subscriptions"
import { getConversationCount } from "@/api/userContent"
import {
  fetchAssessmentsFromAPI,
  personalityKeys,
} from "@/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments"
import { ConversationResponseSchema } from "@/hooks/useConversationHistory"
import { subjectGraphKeys } from "@/hooks/useSubjectGraph"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { queryClient } from "@/lib/queryClient"

const FIVE_MINUTES_MS = 5 * 60 * 1000
const TEN_MINUTES_MS = 1000 * 60 * 10
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000

/**
 * Prefetch strategic queries after user authentication.
 * Uses requestIdleCallback to avoid blocking critical resources.
 *
 * @param uid - User ID
 */
export function prefetchQueries(uid: string) {
  const prefetch = () => {
    // useUser - Settings modal, many components
    queryClient.prefetchQuery({
      queryKey: ["user", uid],
      queryFn: async () => {
        const result = await getUser()
        if (result.err) throw new Error(result.err)
        return result.ok
      },
      staleTime: TEN_MINUTES_MS,
    })

    // useMemoryCount - MemoriesDashboard, PersonalityAssessment
    queryClient.prefetchQuery({
      queryKey: ["memory-count", uid],
      queryFn: getConversationCount,
      staleTime: 5 * 1000,
    })

    // useSubjectGraph(7) - MemoriesDashboard primary visualization
    queryClient.prefetchQuery({
      queryKey: subjectGraphKeys.graph(uid, 7, 20),
      queryFn: async () => {
        return await getTopMemorySubjects({ limit: 7, memoryLimit: 20 })
      },
      staleTime: TEN_MINUTES_MS,
    })

    // usePersonalityAssessments - PersonalityAssessmentModal
    queryClient.prefetchQuery({
      queryKey: personalityKeys.assessments(uid),
      queryFn: fetchAssessmentsFromAPI,
      staleTime: TWENTY_FOUR_HOURS_MS,
      gcTime: TWENTY_FOUR_HOURS_MS, // match staleTime to prevent early GC
    })

    // useSubscriptionTiers - Settings subscription tab
    queryClient.prefetchQuery({
      queryKey: ["subscriptionTiers"],
      queryFn: getSubscriptionTiers,
    })

    // useConversationHistory - Main chat feed (most critical for page load)
    // Query key matches conversationKeys.list(uid) in useConversationHistory.tsx
    queryClient.prefetchInfiniteQuery({
      queryKey: ["conversations", uid],
      queryFn: async ({ pageParam }) => {
        const params = new URLSearchParams({ limit: "5" })
        if (pageParam) {
          params.set("cursor", pageParam as string)
        }
        return fetchDittoAPIOrThrow(
          `/api/v2/users/${uid}/conversations?${params}`,
          ConversationResponseSchema
        )
      },
      initialPageParam: "",
      staleTime: FIVE_MINUTES_MS, // Match useConversationHistory staleTime
    })
  }

  if ("requestIdleCallback" in window) {
    requestIdleCallback(prefetch)
  } else {
    setTimeout(prefetch, 100)
  }
}
