import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import { getPromptModels } from "@/api/services"
import { getConversationCount } from "@/api/userContent"
import {
  fetchAssessmentsFromAPI,
  personalityKeys,
} from "@/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments"
import { memoryCountBaseQueryKey } from "@/hooks/useMemoryCount"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { queryClient } from "@/lib/queryClient"

const FIVE_MINUTES_MS = 5 * 60 * 1000
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000
const MODELS_PAGE_SIZE = 50

/** Non-iOS speculative warming for surfaces that are not needed at launch. */
export function prefetchNonCriticalQueries(uid: string): void {
  queryClient.prefetchQuery({
    queryKey: memoryCountBaseQueryKey(""),
    queryFn: getConversationCount,
    staleTime: 5 * 1000,
  })

  queryClient.prefetchQuery({
    queryKey: personalityKeys.assessments(uid),
    queryFn: fetchAssessmentsFromAPI,
    staleTime: TWENTY_FOUR_HOURS_MS,
    gcTime: TWENTY_FOUR_HOURS_MS,
  })

  queryClient.prefetchInfiniteQuery({
    queryKey: [
      "modelsV5",
      "infinite",
      MODELS_PAGE_SIZE,
      true,
      "",
      "",
      false,
      "",
      "",
      "release_desc",
      "",
      "",
    ],
    queryFn: async ({ pageParam = 1 }) => {
      const result = await getPromptModels({
        page: Number(pageParam) || 1,
        pageSize: MODELS_PAGE_SIZE,
        includeLegacy: true,
        releaseSort: "release_desc",
      })
      if (result.err) throw result.err
      return result.ok
    },
    initialPageParam: 1,
    staleTime: FIVE_MINUTES_MS,
  })

  queryClient.prefetchInfiniteQuery({
    queryKey: [
      "openRouterModels",
      "infinite",
      uid,
      MODELS_PAGE_SIZE,
      true,
      "",
      "",
      false,
      "",
      "",
      "release_desc",
      "",
      "",
    ],
    queryFn: async ({ pageParam = 1 }) => {
      const query = new URLSearchParams({
        page: String(Number(pageParam) || 1),
        pageSize: String(MODELS_PAGE_SIZE),
        includeLegacy: "true",
        sort: "release_desc",
      })
      return fetchDittoAPIOrThrow(
        `/api/v5/models/openrouter?${query.toString()}`,
        OpenRouterModelsResponseSchema
      )
    },
    initialPageParam: 1,
    staleTime: FIVE_MINUTES_MS,
  })
}
