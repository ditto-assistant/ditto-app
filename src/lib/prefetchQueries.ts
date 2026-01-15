/**
 * Strategic query prefetching for modal data.
 *
 * These queries are prefetched after auth to warm the cache for:
 * - MemoriesDashboardModal (useSubjectGraph, useMemoryCount)
 * - PersonalityAssessmentModal (usePersonalityAssessments, useMemoryCount)
 * - Settings (useUser, useSubscriptionTiers)
 */
import { getUser } from "@/api/getUser"
import { getTopMemorySubjects } from "@/api/memories"
import { getSubscriptionTiers } from "@/api/subscriptions"
import { getConversationCount } from "@/api/userContent"
import {
  fetchAssessmentsFromAPI,
  personalityKeys,
} from "@/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments"
import { subjectGraphKeys } from "@/hooks/useSubjectGraph"
import { queryClient } from "@/lib/queryClient"

const TEN_MINUTES_MS = 1000 * 60 * 10
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000

/**
 * Prefetch strategic queries after user authentication.
 * Uses requestIdleCallback to avoid blocking critical resources.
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
  }

  if ("requestIdleCallback" in window) {
    requestIdleCallback(prefetch)
  } else {
    setTimeout(prefetch, 100)
  }
}
