/**
 * Strategic query prefetching for modal data.
 *
 * These queries are prefetched after auth to warm the cache for:
 * - PersonalityAssessmentModal (usePersonalityAssessments, useMemoryCount)
 * - Settings (useUser)
 * - Main chat (useConversationHistory) - most critical for page load
 */
import { getUser } from "@/api/getUser"
import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import { getPromptModels } from "@/api/services"
import { getConversationCount } from "@/api/userContent"
import {
  fetchAssessmentsFromAPI,
  personalityKeys,
} from "@/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments"
import { ConversationResponseSchema } from "@/hooks/useConversationHistory"
import { memoryCountBaseQueryKey } from "@/hooks/useMemoryCount"
import { USER_PROFILE_STALE_TIME_MS } from "@/hooks/useUser"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getActiveAuth } from "@/lib/firebase"
import { queryClient } from "@/lib/queryClient"

const FIVE_MINUTES_MS = 5 * 60 * 1000
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000
const MODELS_PAGE_SIZE = 50

/**
 * Prefetch strategic queries after user authentication.
 * Uses requestIdleCallback to avoid blocking critical resources.
 *
 * @param _uidAtAuthEvent - User ID captured when the auth event fired. NOT used
 *   for keying: see below.
 */
export function prefetchQueries(_uidAtAuthEvent: string) {
  const prefetch = () => {
    // CROSS-ACCOUNT SAFETY: re-derive the uid from getActiveAuth() HERE, inside
    // the idle callback, instead of trusting the uid captured when the auth event
    // fired. The prefetch fetchers below (getUser(), the /api/v2 + /api/v5 URL
    // builders via fetchWithDittoHeaders) all resolve the *currently active*
    // account at fetch time and ignore any passed uid. requestIdleCallback can
    // run well after the auth event, and during multi-account restore/switch the
    // active account can change in that window — so keying by the stale event-time
    // uid caches the now-active account's profile/data under the OTHER account's
    // key (cross-account cache poisoning, e.g. the free-handle prompt showing for
    // an account that already has a handle). Deriving the uid from the same source
    // the fetchers use keeps the key and the fetched data on the same account.
    const uid = getActiveAuth().currentUser?.uid
    if (!uid) return

    // useUser - Settings modal, many components
    queryClient.prefetchQuery({
      queryKey: ["user", uid],
      queryFn: async () => {
        const result = await getUser()
        if (result.err) throw result.err
        return result.ok
      },
      staleTime: USER_PROFILE_STALE_TIME_MS,
    })

    // useMemoryCount - PersonalityAssessment
    queryClient.prefetchQuery({
      queryKey: memoryCountBaseQueryKey(""),
      queryFn: getConversationCount,
      staleTime: 5 * 1000,
    })

    // usePersonalityAssessments - PersonalityAssessmentModal
    queryClient.prefetchQuery({
      queryKey: personalityKeys.assessments(uid),
      queryFn: fetchAssessmentsFromAPI,
      staleTime: TWENTY_FOUR_HOURS_MS,
      gcTime: TWENTY_FOUR_HOURS_MS, // match staleTime to prevent early GC
    })

    // useConversationHistory - Main chat feed (most critical for page load).
    // The key MUST match the live 4-segment conversationKeys.list(uid, kgID,
    // sessionId) in useConversationHistory.tsx — for first paint that's the main
    // graph ("") + main thread ("main"). A 2-segment ["conversations", uid] key
    // warmed a DEAD cache entry the live query never read, so first paint still
    // cold-fetched. URL carries no session_id and no kg (both = main default).
    queryClient.prefetchInfiniteQuery({
      queryKey: ["conversations", uid, "", "main"],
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

    // Settings → Models: warm both the fast DB fallback and the default
    // OpenRouter provider tab after auth, during idle time. These query keys
    // intentionally match usePromptModelsInfinite/useOpenRouterModelsInfinite.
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

  if ("requestIdleCallback" in window) {
    requestIdleCallback(prefetch)
  } else {
    setTimeout(prefetch, 100)
  }
}
