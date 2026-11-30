import { queryData } from "@/lib/queryData"
import { useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo, untrack } from "solid-js"
import {
  type WorkflowRecommendation,
  type WorkflowRecommendationList,
  WorkflowRecommendationListSchema,
  workflowRecommendationsPath,
} from "@/api/workflowRecommendations"
import { FLAG_WORKFLOW_RECOMMENDATIONS } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { unseenRecommendationCount } from "@/lib/workflowRecommendations"
import { useDittoQuery } from "@/lib/useDittoQuery"

const EMPTY: WorkflowRecommendationList = { recommendations: [] }
const QUERY_KEY = "workflow-recommendations"
/** The sweep runs at most every 6 h; a few minutes is plenty fresh. */
const STALE_MS = 5 * 60_000

/** The cache key for a user's open recommendations (uid appended last). */
export const workflowRecommendationsKey = (uid: string | undefined) =>
  [QUERY_KEY, uid] as const

export interface WorkflowRecommendationsController {
  /** Open suggestions, best first; empty until the server answers. */
  recommendations: Accessor<WorkflowRecommendation[]>
  /** The server has answered at least once (an empty answer counts). */
  loaded: Accessor<boolean>
  /** Drop one from the cached list (it was answered). */
  forget: (id: string) => void
  /** Ask the server again. */
  refresh: () => void
}

/**
 * The person's open workflow suggestions.
 *
 * Seeded with an empty list (`initialDataUpdatedAt: 0`) and read untracked
 * behind `dataUpdatedAt`: the nav count reads this from always-mounted
 * chrome, so no reader may ever suspend a boundary. An
 * empty seed also means "nothing to show" while loading, which is exactly
 * what every surface renders for no suggestions: no skeleton, no jump.
 *
 * Behind the `workflow_recommendations` flag, read through useFeature (the
 * cache, never the query proxy, and closed while unresolved): with it off
 * nothing is fetched and the list is empty, so the Suggested section and the
 * nav count are simply not there.
 */
export function useWorkflowRecommendations(): WorkflowRecommendationsController {
  const { user } = useAuth()
  const client = useQueryClient()
  const enabled = useFeature(FLAG_WORKFLOW_RECOMMENDATIONS)
  const query = useDittoQuery({
    queryKey: [QUERY_KEY],
    url: (uid) => workflowRecommendationsPath(uid),
    schema: WorkflowRecommendationListSchema,
    enabled,
    initialData: EMPTY,
    initialDataUpdatedAt: 0,
    staleTime: STALE_MS,
    refetchOnWindowFocus: false,
    // An older backend answers 404; asking again won't change that.
    retry: false,
  })

  const recommendations = createMemo(() => {
    // Off (or not known yet): nothing, whatever an earlier answer cached.
    if (!enabled()) return EMPTY.recommendations
    void query.dataUpdatedAt
    return (untrack(() => queryData(query)) ?? EMPTY).recommendations
  })
  const loaded = () => enabled() && query.isSuccess && query.dataUpdatedAt > 0

  return {
    recommendations,
    loaded,
    forget: (id) => {
      const key = workflowRecommendationsKey(user()?.uid)
      const list = client.getQueryData<WorkflowRecommendationList>(key)
      if (!list) return
      client.setQueryData<WorkflowRecommendationList>(key, {
        recommendations: list.recommendations.filter((r) => r.id !== id),
      })
    },
    refresh: () =>
      void client.invalidateQueries({
        queryKey: workflowRecommendationsKey(user()?.uid),
      }),
  }
}

/**
 * The quiet count on the Workflows nav item: open suggestions the person
 * hasn't seen on the Workflows page yet. 0 hides it.
 */
export function useUnseenWorkflowRecommendationCount(): Accessor<number> {
  const { user } = useAuth()
  const { recommendations } = useWorkflowRecommendations()
  return () => unseenRecommendationCount(user()?.uid ?? "", recommendations())
}
