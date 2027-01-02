/**
 * Strategic query prefetching on auth ready.
 *
 * Critical boot queries (Main chat feed, Terms status, user profile) start
 * immediately so the main chat feed and prompt submission gate settle as fast
 * as the network allows — in parallel with FullApp mounting.
 *
 * Secondary modal/settings caches (PersonalityAssessment, Settings → Models)
 * stay deferred to idle time so they never compete with the main chat feed on
 * mobile networks or main-thread JSON parsing.
 */
import { z } from "zod"
import { AccessibleKnowledgeGraphsResponseSchema } from "@/api/accessibleKnowledgeGraphs"
import {
  ChatSidebarCountsSchema,
  chatSidebarCountsUrl,
  ChatSidebarListSchema,
  chatSidebarListUrl,
} from "@/api/chatSidebar"
import { getUser } from "@/api/getUser"
import {
  ONBOARDING_PROFILE_PATH,
  OnboardingProfileSchema,
} from "@/api/onboardingProfile"
import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import { getPromptModels } from "@/api/services"
import { getConversationCount } from "@/api/userContent"
import {
  fetchAssessmentsFromAPI,
  personalityKeys,
} from "@/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments"
import { fetchConversationHistoryPage } from "@/api/conversationFeed"
import { AGENT_DIRECTORY_FIRST_PAGE } from "@/hooks/useChatAgentDirectory"
import { memoryCountQueryKey } from "@/hooks/useMemoryCount"
import { USER_PROFILE_STALE_TIME_MS } from "@/hooks/useUser"
import {
  agentsHomeCountsEpoch,
  agentsHomeDirectoryEpoch,
  agentsHomeSnapshotClearGeneration,
  readAgentsHomeSnapshot,
  snapshotToAgentDirectoryData,
  writeAgentsHomeCountsSnapshot,
  writeAgentsHomeDirectorySnapshot,
} from "@/lib/agentsHomeSnapshot"
import { hydrateChatCardStates } from "@/lib/chatCardState"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getActiveAuth } from "@/lib/firebase"
import {
  readMainFeedSnapshot,
  writeMainFeedSnapshot,
} from "@/lib/mainFeedSnapshot"
import {
  prefetchAccountMentionSources,
  prefetchMentionSources,
} from "@/lib/prefetchMentionSources"
import { queryClient } from "@/lib/queryClient"

const FIVE_MINUTES_MS = 5 * 60 * 1000
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000
const MODELS_PAGE_SIZE = 50

const TermsOfServicePrefetchSchema = z.object({
  id: z.number(),
  content: z.string(),
  version: z.string(),
  published_at: z.string(),
})

const TOSStatusPrefetchSchema = z.object({
  has_accepted: z.boolean(),
  ever_accepted: z.boolean().optional(),
  tos_version: z.string().optional(),
  accepted_at: z.string().optional(),
})

/**
 * Prefetch critical main-chat queries immediately after auth resolves, and
 * defer non-critical modal/settings prefetches to browser idle time.
 *
 * @param _uidAtAuthEvent - User ID captured when the auth event fired. NOT used
 *   for keying: see cross-account safety comment below.
 */
export function prefetchQueries(_uidAtAuthEvent: string) {
  let criticalPrefetched = false
  const prefetchCritical = (uid: string) => {
    criticalPrefetched = true
    const mainFeedKey = ["conversations", uid, "", "main"] as const
    const agentDirectoryKey = [
      "sessions",
      "",
      uid,
      "agent-directory",
      "",
    ] as const
    const sidebarCountsKey = ["sessions", "", uid, "counts", ""] as const

    // Seed Personal Main's head page synchronously from the compact localStorage
    // snapshot before IndexedDB restore finishes, so the feed paints on frame 0.
    if (queryClient.getQueryData(mainFeedKey) === undefined) {
      const snapshot = readMainFeedSnapshot(uid)
      if (snapshot && (snapshot.data.pages[0]?.items.length ?? 0) > 0) {
        queryClient.setQueryData(mainFeedKey, snapshot.data, {
          updatedAt: snapshot.savedAt,
        })
      }
    }

    // Seed the Agents home screen (Main Ditto identity, agents list, chat apps)
    // synchronously from localStorage so phone home and desktop sidebar paint
    // immediately before IndexedDB hydration or network responses land.
    const homeSnapshot = readAgentsHomeSnapshot(uid, "")
    if (homeSnapshot) {
      if (queryClient.getQueryData(agentDirectoryKey) === undefined) {
        const seededDirectory = snapshotToAgentDirectoryData(homeSnapshot)
        if (seededDirectory) {
          queryClient.setQueryData(agentDirectoryKey, seededDirectory, {
            updatedAt: homeSnapshot.agentsSavedAt ?? homeSnapshot.savedAt,
          })
        }
      }
      if (
        homeSnapshot.counts &&
        queryClient.getQueryData(sidebarCountsKey) === undefined
      ) {
        queryClient.setQueryData(sidebarCountsKey, homeSnapshot.counts, {
          updatedAt: homeSnapshot.countsSavedAt ?? homeSnapshot.savedAt,
        })
      }
    }

    // Agents directory first page — refreshed in the background immediately on
    // auth ready (staleTime: 0 so a freshly seeded local snapshot always
    // revalidates against the server).
    void queryClient.prefetchInfiniteQuery({
      queryKey: agentDirectoryKey,
      queryFn: async ({ pageParam }) => {
        const cursor = typeof pageParam === "string" ? pageParam : ""
        const clearGen = agentsHomeSnapshotClearGeneration(uid)
        const dirEpoch = agentsHomeDirectoryEpoch(uid, "")
        const page = await fetchDittoAPIOrThrow(
          () =>
            chatSidebarListUrl(uid, {
              kgID: "",
              view: "agents",
              excludeConnectors: true,
              agentLimit: AGENT_DIRECTORY_FIRST_PAGE,
              agentCursor: cursor || undefined,
            }),
          ChatSidebarListSchema,
          { expectedUserID: uid }
        )
        if (getActiveAuth().currentUser?.uid !== uid) {
          throw new Error("Active account changed during directory prefetch")
        }
        if (
          !cursor &&
          Array.isArray(page?.agents) &&
          agentsHomeSnapshotClearGeneration(uid) === clearGen &&
          agentsHomeDirectoryEpoch(uid, "") === dirEpoch
        ) {
          writeAgentsHomeDirectorySnapshot(uid, "", page)
        }
        return page
      },
      initialPageParam: "",
      staleTime: 0,
    })

    // Sidebar provider counts (Chat apps + unread badges) — refreshed in the
    // background alongside the agent directory.
    void queryClient.prefetchQuery({
      queryKey: sidebarCountsKey,
      queryFn: async ({ signal }) => {
        const clearGen = agentsHomeSnapshotClearGeneration(uid)
        const countsEpoch = agentsHomeCountsEpoch(uid, "")
        const counts = await fetchDittoAPIOrThrow(
          () => chatSidebarCountsUrl(uid, ""),
          ChatSidebarCountsSchema,
          { expectedUserID: uid, signal }
        )
        if (getActiveAuth().currentUser?.uid !== uid) {
          throw new Error("Active account changed during counts prefetch")
        }
        if (
          !signal?.aborted &&
          agentsHomeSnapshotClearGeneration(uid) === clearGen &&
          agentsHomeCountsEpoch(uid, "") === countsEpoch &&
          counts &&
          Array.isArray(counts.providers)
        ) {
          writeAgentsHomeCountsSnapshot(uid, "", counts)
        }
        return counts
      },
      staleTime: 0,
    })

    // Accessible knowledge graphs — warms the space switcher dropdown early.
    void queryClient.prefetchQuery({
      queryKey: ["accessibleKnowledgeGraphs", uid],
      queryFn: () =>
        fetchDittoAPIOrThrow(
          "/api/v5/knowledge-graphs",
          AccessibleKnowledgeGraphsResponseSchema,
          { expectedUserID: uid }
        ),
      staleTime: 0,
    })

    // Main chat feed — highest priority for instant boot. Use staleTime: 0 so a
    // freshly seeded localStorage snapshot still revalidates against the server.
    void queryClient.prefetchInfiniteQuery({
      queryKey: mainFeedKey,
      queryFn: async ({ pageParam, signal }) => {
        const cursor = typeof pageParam === "string" ? pageParam : ""
        const page = await fetchConversationHistoryPage({
          uid,
          graphID: "",
          sessionID: "main",
          cursor,
          signal,
        })
        if (getActiveAuth().currentUser?.uid !== uid) {
          throw new Error("Active account changed during feed prefetch")
        }
        hydrateChatCardStates(queryClient, uid, page.cardStates, {
          graphId: "",
          sessionId: "main",
        })
        if (!cursor) writeMainFeedSnapshot(uid, page)
        return page
      },
      initialPageParam: "",
      staleTime: 0,
    })

    // Terms of Service & user acceptance status — fetched immediately so
    // TermsSendHoldSync settles before the user finishes typing their first
    // message (no silent send hold on cold launch).
    void queryClient.prefetchQuery({
      queryKey: ["termsOfService", undefined],
      queryFn: () =>
        fetchDittoAPIOrThrow(
          "/api/v2/terms-of-service",
          TermsOfServicePrefetchSchema,
          { cache: "no-store" }
        ),
      staleTime: 0,
      gcTime: TWENTY_FOUR_HOURS_MS,
    })
    void queryClient.prefetchQuery({
      queryKey: ["tosStatus", uid],
      queryFn: () =>
        fetchDittoAPIOrThrow(
          `/api/v2/users/${encodeURIComponent(uid)}/tos-status`,
          TOSStatusPrefetchSchema,
          { expectedUserID: uid }
        ),
      staleTime: 0,
    })
    void queryClient.prefetchQuery({
      queryKey: ["onboarding-profile", uid],
      queryFn: () =>
        fetchDittoAPIOrThrow(ONBOARDING_PROFILE_PATH, OnboardingProfileSchema, {
          expectedUserID: uid,
          cache: "no-store",
        }),
      staleTime: 0,
    })

    // User profile — used by avatar, header, and composer tier checks.
    void queryClient.prefetchQuery({
      queryKey: ["user", uid],
      queryFn: async () => {
        const result = await getUser(uid)
        if (result.err) throw result.err
        return result.ok
      },
      staleTime: USER_PROFILE_STALE_TIME_MS,
    })
  }

  // CROSS-ACCOUNT SAFETY: derive uid from getActiveAuth() at execution time so
  // the cache key always matches the active account whose token the fetcher uses.
  const immediateUid = getActiveAuth().currentUser?.uid
  if (immediateUid) {
    prefetchCritical(immediateUid)
  }

  const prefetchIdle = () => {
    const uid = getActiveAuth().currentUser?.uid
    if (!uid) return
    if (!criticalPrefetched || uid !== immediateUid) {
      prefetchCritical(uid)
    }

    // Composer @ mention tools/sources — proactively warm connected apps, MCP
    // servers, GitHub status/repos, and (on Personal Main) workflows/files
    // during idle time so the @ picker opens immediately without blocking
    // initial render or boot. For non-main `?graph=` routes, SendMessage warms
    // the resolved space's workflows/files/policy once activeGraph() settles.
    const requestedGraph =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("graph")
        : null
    const isMainGraph = !requestedGraph || requestedGraph === "main"
    if (isMainGraph) {
      prefetchMentionSources({
        uid,
        kgID: "",
        threadId: null,
        canWrite: true,
        includeWorkflows: true,
        includeFiles: true,
      })
    } else {
      prefetchAccountMentionSources(uid)
    }

    // useMemoryCount - PersonalityAssessment
    void queryClient.prefetchQuery({
      queryKey: memoryCountQueryKey("", uid),
      queryFn: () => getConversationCount(uid),
      staleTime: 5 * 1000,
    })

    // usePersonalityAssessments - PersonalityAssessmentModal
    void queryClient.prefetchQuery({
      queryKey: personalityKeys.assessments(uid),
      queryFn: () => fetchAssessmentsFromAPI(uid),
      staleTime: TWENTY_FOUR_HOURS_MS,
      gcTime: TWENTY_FOUR_HOURS_MS,
    })

    // Settings → Models: warm both the fast DB fallback and the default
    // OpenRouter provider tab after auth, during idle time.
    void queryClient.prefetchInfiniteQuery({
      queryKey: [
        "modelsV5",
        "infinite",
        MODELS_PAGE_SIZE,
        true,
        "",
        "",
        false,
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

    void queryClient.prefetchInfiniteQuery({
      queryKey: [
        "openRouterModels",
        "infinite",
        uid,
        MODELS_PAGE_SIZE,
        true,
        "",
        "",
        false,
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
          OpenRouterModelsResponseSchema,
          { expectedUserID: uid }
        )
      },
      initialPageParam: 1,
      staleTime: FIVE_MINUTES_MS,
    })
  }

  if ("requestIdleCallback" in window) {
    requestIdleCallback(prefetchIdle)
  } else {
    setTimeout(prefetchIdle, 100)
  }
}
