import { type Accessor, createMemo } from "solid-js"
import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  type AccessibleKnowledgeGraph,
  AccessibleKnowledgeGraphSchema,
  AccessibleKnowledgeGraphsResponseSchema,
  deleteAccessibleKnowledgeGraph,
} from "@/api/accessibleKnowledgeGraphs"
import { activeGraphAlias, graphAliasMatches } from "@/hooks/activeGraphParam"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { getErrorMessage } from "@/types/errors"

export const ACCESSIBLE_GRAPH_ACCESS_REFRESH_MS = 15 * 1000

const DEFAULT_ACCESSIBLE_KNOWLEDGE_GRAPHS = {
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
}

export function accessibleGraphAccessRefetchInterval(query: {
  state: {
    data?: { knowledgeGraphs: readonly AccessibleKnowledgeGraph[] }
  }
}): number | false {
  // Access to any non-personal graph can change in another user's browser.
  // Keep the authoritative ACL snapshot fresh even while every visible grant
  // is currently writable, so editor -> viewer/removal fails closed promptly.
  return query.state.data?.knowledgeGraphs.some(
    (graph) => !graph.isMain && (!!graph.companyID || !graph.owned)
  )
    ? ACCESSIBLE_GRAPH_ACCESS_REFRESH_MS
    : false
}

// The knowledge graphs the user can browse in the Memories tab: their MAIN KG
// plus every app KG an app has provisioned for them. Fetch and validation
// failures resolve to main so graph selectors always retain a safe option.
export function useAccessibleKnowledgeGraphs() {
  return useDittoQuery({
    queryKey: "accessibleKnowledgeGraphs",
    url: "/api/v5/knowledge-graphs",
    schema: AccessibleKnowledgeGraphsResponseSchema,
    // Authorization is a live safety boundary. A direct navigation/remount
    // after another account changes this user's role must not reuse a fresh
    // viewer/editor snapshot for up to a minute.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    // Access changes happen in another user's browser, so local query
    // invalidation cannot observe them. Poll while any external/company graph
    // is visible, including currently-writable grants that may be downgraded.
    refetchInterval: accessibleGraphAccessRefetchInterval,
    fallback: DEFAULT_ACCESSIBLE_KNOWLEDGE_GRAPHS,
  })
}

export function findKnowledgeGraphByAlias(
  list: readonly AccessibleKnowledgeGraph[],
  alias: string
): AccessibleKnowledgeGraph | undefined {
  return (
    list.find((g) => g.alias === alias) ??
    list.find((g) => graphAliasMatches(g.alias, alias))
  )
}

export function selectedKgWritable(
  query: {
    isPending: boolean
    data?: { knowledgeGraphs: readonly AccessibleKnowledgeGraph[] }
  },
  alias: string
): boolean {
  if (query.isPending) return false
  return (
    findKnowledgeGraphByAlias(query.data?.knowledgeGraphs ?? [], alias)
      ?.canWrite ?? false
  )
}

// Whether the currently-selected Memories KG is writable by the caller. A
// subscribed graph (someone else's) is read-only, so write controls (generate
// insight, edit/delete subject) hide. Guards .data with query status and
// fails closed while access is unresolved or the alias is unknown. Retained data
// remains authoritative during a failed background refetch. Match aliases the
// same way the active-graph resolver does (`minos` == `@minos`) so a public graph
// deep link cannot briefly mount writable controls.
export function useSelectedKgWritable() {
  const kgQuery = useAccessibleKnowledgeGraphs()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  return createMemo(() => {
    // Message action rows mount while a response is finalizing. Reading the
    // Solid Query `data` proxy there can register its unresolved resource with
    // the app-wide Suspense boundary and remount the entire shell. Track the
    // safe result timestamp for reactivity, then read the synchronous cache.
    void kgQuery.dataUpdatedAt
    const cached = queryClient.getQueryData<
      typeof DEFAULT_ACCESSIBLE_KNOWLEDGE_GRAPHS
    >(["accessibleKnowledgeGraphs", authUser()?.uid])
    const list =
      cached?.knowledgeGraphs ??
      DEFAULT_ACCESSIBLE_KNOWLEDGE_GRAPHS.knowledgeGraphs
    const g = findKnowledgeGraphByAlias(list, activeGraphAlias())
    return g ? g.canWrite : true
  })
}

// Permanently delete the caller's own app graph (purges its memories + grants;
// the app and other users' graphs are untouched). On success the graph drops out
// of the accessible-graphs list, so the Memories selector stops offering it.
export function useDeleteAccessibleKnowledgeGraph() {
  const t = useT()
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
      toast.success(t(msg("Workspace deleted")))
    },
    onError: (error) => {
      console.error("Failed to delete knowledge graph:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}
