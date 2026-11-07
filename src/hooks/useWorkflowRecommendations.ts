import { queryData } from "@/lib/queryData"
import { useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  untrack,
} from "solid-js"
import {
  type WorkflowRecommendation,
  type WorkflowRecommendationList,
  WorkflowRecommendationListSchema,
  workflowRecommendationsPath,
} from "@/api/workflowRecommendations"
import { FLAG_WORKFLOW_RECOMMENDATIONS } from "@/api/features"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import {
  dismissedStarterIds,
  dismissStarter,
  readStarterRecord,
  starterDecision,
  unseenRecommendationCount,
  writeStarterRecord,
} from "@/lib/workflowRecommendations"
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
 * behind `dataUpdatedAt`: the nav count and the chat home's starter read this
 * from always-mounted chrome, so no reader may ever suspend a boundary. An
 * empty seed also means "nothing to show" while loading, which is exactly
 * what every surface renders for no suggestions: no skeleton, no jump.
 *
 * Behind the `workflow_recommendations` flag, read through useFeature (the
 * cache, never the query proxy, and closed while unresolved): with it off
 * nothing is fetched and the list is empty, so the Suggested section, the nav
 * count and the starter prompt are all simply not there.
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

export interface WorkflowStarter {
  /** The suggestion to offer as a starter prompt, if any this week. */
  recommendation: Accessor<WorkflowRecommendation | undefined>
  /** Tapped: open Workflows on it; no other starter until the week is over. */
  open: (recommendation: WorkflowRecommendation) => void
  /** Closed with its ×: never offered as a starter again. */
  dismiss: (recommendation: WorkflowRecommendation) => void
}

/**
 * At most one empty-chat starter prompt a week, for the strongest open
 * suggestion (confidence ≥ 0.85): "Turn your weekly PR digest into a
 * workflow". Tapping it opens the Workflows page with that suggestion in
 * view; its small × closes it for good (remembered per suggestion, on this
 * device). Nothing else announces suggestions: no toast, no notification.
 */
export function useWorkflowStarter(): WorkflowStarter {
  const { user } = useAuth()
  const recs = useWorkflowRecommendations()
  const [revision, setRevision] = createSignal(0)

  const decision = createMemo<{
    uid?: string
    decided: ReturnType<typeof starterDecision>
  }>(() => {
    revision()
    const uid = user()?.uid
    if (!uid || !recs.loaded()) return { uid, decided: {} }
    return {
      uid,
      decided: starterDecision(
        recs.recommendations(),
        readStarterRecord(uid),
        Date.now(),
        dismissedStarterIds(uid)
      ),
    }
  })

  // Showing one starts its week; remembered so the next one waits.
  createEffect(decision, ({ uid, decided }) => {
    if (uid && decided.start) writeStarterRecord(uid, decided.start)
  })

  return {
    recommendation: () => decision().decided.show,
    open: (recommendation) => {
      const uid = user()?.uid
      if (uid) {
        const record = readStarterRecord(uid)
        writeStarterRecord(uid, {
          id: recommendation.id,
          at: record?.id === recommendation.id ? record.at : Date.now(),
          used: true,
        })
        setRevision((n) => n + 1)
      }
      openWorkflowTarget({
        recommendationId: recommendation.id,
        fromStarter: true,
      })
    },
    dismiss: (recommendation) => {
      const uid = user()?.uid
      if (!uid) return
      dismissStarter(uid, recommendation.id)
      setRevision((n) => n + 1)
    },
  }
}
