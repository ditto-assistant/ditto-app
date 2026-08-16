/**
 * Strategic query prefetching for modal data.
 *
 * These queries are prefetched after auth to warm the cache for:
 * - PersonalityAssessmentModal (usePersonalityAssessments, useMemoryCount)
 * - Settings (useUser)
 * - Main chat (useConversationHistory) - most critical for page load
 */
import { getUser } from "@/api/getUser"
import { ConversationResponseSchema } from "@/hooks/useConversationHistory"
import { USER_PROFILE_STALE_TIME_MS } from "@/hooks/useUser"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isNativeIOSPlatform } from "@/lib/platform"
import { queryClient } from "@/lib/queryClient"

const FIVE_MINUTES_MS = 5 * 60 * 1000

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
        if (result.err) throw result.err
        return result.ok
      },
      staleTime: USER_PROFILE_STALE_TIME_MS,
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

    // Native iOS loads only launch-critical data. Settings/personality/model
    // warming is speculative and competes with the first WebView render.
    // Preserve the existing web behavior, but keep its import graph out of the
    // native startup chunk as well as its network work off the launch path.
    if (!isNativeIOSPlatform()) {
      void import("@/lib/prefetchNonCriticalQueries").then(
        ({ prefetchNonCriticalQueries }) => prefetchNonCriticalQueries(uid)
      )
    }
  }

  if ("requestIdleCallback" in window) {
    requestIdleCallback(prefetch)
  } else {
    setTimeout(prefetch, 100)
  }
}
