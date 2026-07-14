import { createMemo } from "solid-js"
import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  type AccessibleKnowledgeGraph,
  AccessibleKnowledgeGraphsResponseSchema,
  deleteAccessibleKnowledgeGraph,
  MAIN_KG_ALIAS,
} from "@/api/accessibleKnowledgeGraphs"
import { activeGraphAlias, graphAliasMatches } from "@/hooks/activeGraphParam"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { getErrorMessage } from "@/types/errors"

export const ACCESSIBLE_GRAPH_ACCESS_REFRESH_MS = 15 * 1000

export function accessibleGraphAccessRefetchInterval(query: {
  state: {
    data?: { knowledgeGraphs: readonly AccessibleKnowledgeGraph[] }
  }
}): number | false {
  return query.state.data?.knowledgeGraphs.some((graph) => !graph.canWrite)
    ? ACCESSIBLE_GRAPH_ACCESS_REFRESH_MS
    : false
}

// The knowledge graphs the user can browse in the Memories tab: their MAIN KG
// plus every app KG an app has provisioned for them. Always returns at least
// main via the fallback, so the selector renders immediately and never suspends
// the surface on a background poll.
export function useAccessibleKnowledgeGraphs() {
  return useDittoQuery({
    queryKey: "accessibleKnowledgeGraphs",
    url: "/api/v5/knowledge-graphs",
    schema: AccessibleKnowledgeGraphsResponseSchema,
    staleTime: 60 * 1000,
    // Access changes happen in another user's browser, so local query
    // invalidation cannot observe them. Poll only while at least one visible
    // graph is read-only; promotion to editor stops the poll after it lands.
    refetchInterval: accessibleGraphAccessRefetchInterval,
    fallback: {
      knowledgeGraphs: [
        {
          alias: MAIN_KG_ALIAS,
          kgID: "",
          isMain: true,
          appID: "",
          canRead: true,
          canWrite: true,
          name: "",
          owned: false,
        },
      ],
    },
  })
}

export function findKnowledgeGraphByAlias(
  list: AccessibleKnowledgeGraph[],
  alias: string
): AccessibleKnowledgeGraph | undefined {
  return (
    list.find((g) => g.alias === alias) ??
    list.find((g) => graphAliasMatches(g.alias, alias))
  )
}

// Whether the currently-selected Memories KG is writable by the caller. A
// subscribed graph (someone else's) is read-only, so write controls (generate
// insight, edit/delete subject) hide. Guards .data with query status and
// defaults to writable while loading / for an unknown alias — the backend is the
// real enforcement, so this only drives UI affordances, never security. Match
// aliases the same way the active-graph resolver does (`minos` == `@minos`) so
// a public graph deep link cannot briefly mount writable controls.
export function useSelectedKgWritable() {
  const kgQuery = useAccessibleKnowledgeGraphs()
  return createMemo(() => {
    if (kgQuery.isLoading || kgQuery.isPending || kgQuery.status !== "success")
      return true
    const list = kgQuery.data?.knowledgeGraphs ?? []
    const g = findKnowledgeGraphByAlias(list, activeGraphAlias())
    return g ? g.canWrite : true
  })
}

// Permanently delete the caller's own app graph (purges its memories + grants;
// the app and other users' graphs are untouched). On success the graph drops out
// of the accessible-graphs list, so the Memories selector stops offering it.
export function useDeleteAccessibleKnowledgeGraph() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: async (appID: string) => {
      const result = await deleteAccessibleKnowledgeGraph(appID)
      if (result instanceof Error) throw result
      return result
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["memory-count"] })
      toast.success("Workspace deleted")
    },
    onError: (error) => {
      console.error("Failed to delete knowledge graph:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}
