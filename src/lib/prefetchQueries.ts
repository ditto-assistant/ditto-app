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
import { BASE_URL } from "@/firebaseConfig"
import { subjectGraphKeys } from "@/hooks/useSubjectGraph"
import { fetchWithDittoHeaders } from "@/lib/fetch"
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
      queryFn: async () => {
        const result = await getConversationCount()
        if (result instanceof Error) throw result
        return result
      },
      staleTime: 5 * 1000,
    })

    // useSubjectGraph(7) - MemoriesDashboard primary visualization
    queryClient.prefetchQuery({
      queryKey: subjectGraphKeys.graph(uid, 7),
      queryFn: async () => {
        const result = await getTopMemorySubjects(uid, { limit: 7 })
        if (result.err) throw new Error(result.err)
        return result.ok ?? { memories: [], details: {}, subjects: [] }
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
      queryFn: async () => {
        const result = await getSubscriptionTiers()
        if (result.err) throw new Error(result.err)
        return result.ok
      },
    })

    // useConversationHistory - Main chat feed (most critical for page load)
    // Query key matches conversationKeys.list(uid) in useConversationHistory.tsx
    queryClient.prefetchInfiniteQuery({
      queryKey: ["conversations", uid],
      queryFn: async ({ pageParam }) => {
        const url = new URL(`${BASE_URL}/api/v2/users/${uid}/conversations`)
        url.searchParams.set("limit", "5")
        if (pageParam) {
          url.searchParams.set("cursor", pageParam as string)
        }
        const response = await fetchWithDittoHeaders(url.toString())
        if (!response.ok) {
          throw new Error("Failed to fetch conversations")
        }
        return response.json()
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
