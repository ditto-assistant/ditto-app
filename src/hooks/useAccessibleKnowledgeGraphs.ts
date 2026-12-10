import { latestQueryData, queryData } from "@/lib/queryData"
import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  useContext,
} from "solid-js"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "@/lib/toast"
import {
  type AccessibleKnowledgeGraph,
  AccessibleKnowledgeGraphSchema,
  AccessibleKnowledgeGraphsResponseSchema,
  deleteAccessibleKnowledgeGraph,
} from "@/api/accessibleKnowledgeGraphs"
import { activeGraphAlias, graphAliasMatches } from "@/hooks/activeGraphParam"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { getErrorMessage } from "@/types/errors"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { useQueryCacheRevision } from "@/lib/untrackedQueryData"

export const ACCESSIBLE_GRAPH_ACCESS_REFRESH_MS = 15 * 1000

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

// The knowledge graphs the user can browse in the Memories tab: their main KG
// plus every app KG an app has provisioned for them. This response is
// authoritative for access, so do not replace failures with guessed owner data.
// Consumers guard pending reads; TanStack retains the last successful data when
// a background refetch fails.
/** How long one access answer serves a burst of components mounting. */
export const ACCESS_REMOUNT_FRESH_MS = 10_000

function createAccessibleKnowledgeGraphsQuery() {
  return useDittoQuery({
    queryKey: "accessibleKnowledgeGraphs",
    url: "/api/v5/knowledge-graphs",
    schema: AccessibleKnowledgeGraphsResponseSchema,
    // Authorization is a live safety boundary. A direct navigation/remount
    // after another account changes this user's role must not reuse a fresh
    // viewer/editor snapshot for up to a minute.
    staleTime: 0,
    // Every chat message, markdown block and artifact link reads the active
    // graph, so "always" refetched once per message mounted while a reply
    // streamed. A burst of mounts shares an answer this fresh; navigating
    // after an access change (seconds later) still refetches.
    refetchOnMount: (query) =>
      Date.now() - query.state.dataUpdatedAt > ACCESS_REMOUNT_FRESH_MS,
    refetchOnWindowFocus: true,
    // Access changes happen in another user's browser, so local query
    // invalidation cannot observe them. Poll while any external/company graph
    // is visible, including currently-writable grants that may be downgraded.
    refetchInterval: accessibleGraphAccessRefetchInterval,
  })
}

/** A feed can share one live query observer across its many message parts. */
export const AccessibleKnowledgeGraphsContext = createContext<ReturnType<
  typeof createAccessibleKnowledgeGraphsQuery
> | null>(null)

export function useAccessibleKnowledgeGraphs() {
  return (
    useContext(AccessibleKnowledgeGraphsContext) ??
    createAccessibleKnowledgeGraphsQuery()
  )
}

/**
 * The access list as the query cache holds it, never as `.data` serves it.
 *
 * solid-query v6 serves `.data` from a projection that waits on any refetch in
 * flight, and the access list refetches all the time: every 15 s while a
 * company graph is visible, and on every mount once it is older than
 * ACCESS_REMOUNT_FRESH_MS, which is what a space switch does. A reader of
 * `.data` (or `queryData`) inside a switch held the whole switch until that
 * refetch answered (DITTO-2802 for the active graph, DITTO-3065 for the
 * header switcher). The cache keeps the last answer through a refetch and the
 * revision re-reads it when a new one lands. The backend enforces access.
 */
export function useCachedAccessibleKnowledgeGraphs(): Accessor<
  AccessibleKnowledgeGraph[]
> {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  // useDittoQuery appends the uid to "accessibleKnowledgeGraphs".
  const key = () => ["accessibleKnowledgeGraphs", user()?.uid]
  const revision = useQueryCacheRevision(key)
  return () => {
    revision()
    return (
      queryClient.getQueryData<{
        knowledgeGraphs: AccessibleKnowledgeGraph[]
      }>(key())?.knowledgeGraphs ?? []
    )
  }
}

interface ResolvedAliasAnswer {
  scope: string
  status: "pending" | "success" | "error"
  data?: AccessibleKnowledgeGraph
}

// Resolves an old/redirected graph path through the API. Every
// useActiveGraphState consumer calls this, and almost always it is disabled
// (the alias is main or already in the accessible list). It is deliberately
// not a useQuery: a disabled solid-query v6 observer keeps a data projection
// that never settles, and a Loading boundary that mounts one (FilePreview
// under the Files surface) can stay on its fallback forever once anything
// else under it goes pending. Signals carry the answer instead, and the
// shared query cache still dedupes concurrent lookups.
export function useResolvedAccessibleKnowledgeGraphAlias(
  alias: Accessor<string>,
  enabled: Accessor<boolean>
) {
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()
  const [answer, setAnswer] = createSignal<ResolvedAliasAnswer>()
  const request = createMemo(() => {
    const user = authUser()
    if (!user?.uid || !enabled()) return undefined
    const requested = alias()
    return {
      user,
      alias: requested,
      scope: JSON.stringify([requested, user.uid]),
    }
  })
  createEffect(request, (current) => {
    if (!current) return
    let stale = false
    setAnswer({ scope: current.scope, status: "pending" })
    queryClient
      .fetchQuery({
        queryKey: [
          "accessibleKnowledgeGraphAlias",
          current.alias,
          current.user.uid,
        ],
        queryFn: () =>
          fetchDittoAPIOrThrow(
            `/api/v5/knowledge-graphs/resolve?alias=${encodeURIComponent(current.alias)}`,
            AccessibleKnowledgeGraphSchema,
            { cache: "no-store", user: current.user }
          ),
        retry: false,
      })
      .then(
        (data) => {
          if (!stale)
            setAnswer({ scope: current.scope, status: "success", data })
        },
        () => {
          if (!stale) setAnswer({ scope: current.scope, status: "error" })
        }
      )
    return () => {
      stale = true
    }
  })
  // An answer for another alias/user never describes the current request.
  const current = () => {
    const scope = request()?.scope
    const value = answer()
    return scope && value?.scope === scope ? value : undefined
  }
  return {
    get isPending() {
      return current()?.status !== "success" && current()?.status !== "error"
    },
    get isSuccess() {
      return current()?.status === "success"
    },
    isRefetchError: false,
    get data() {
      return current()?.data
    },
  }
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

/**
 * The picker entry whose storage KG ID equals a `?graph=` value. CLI 3.6.1
 * printed Router session links as `?graph=<kgID>` (DITTO-2346); the storage id
 * is never an alias, so a match only canonicalizes the URL to the entry's real
 * alias. Only graphs already in the caller's authorized list can match.
 */
export function findKnowledgeGraphByStorageKgID(
  list: readonly AccessibleKnowledgeGraph[],
  value: string
): AccessibleKnowledgeGraph | undefined {
  if (!value || value === "main") return undefined
  return list.find((g) => g.kgID === value && g.alias && g.alias !== value)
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
//
// Every chat row's actions call this, and the query polls every 15 s (and
// refetches on mount after ACCESS_REMOUNT_FRESH_MS). Reading `queryData` here
// waited on any in-flight refetch and held ChatFeed's `<Loading>` boundary
// across a space switch until `/api/v5/knowledge-graphs` answered. Serve the
// committed list with `latestQueryData` while a refetch is in flight; cold
// loads still fail closed via `kgQuery.isPending`, and settled updates still
// re-evaluate immediately.
export function useSelectedKgWritable() {
  const kgQuery = useAccessibleKnowledgeGraphs()
  return createMemo(() => {
    const alias = activeGraphAlias()
    if (kgQuery.isPending) return false

    return (
      findKnowledgeGraphByAlias(
        latestQueryData(kgQuery)?.knowledgeGraphs ?? [],
        alias
      )?.canWrite ?? false
    )
  })
}

// The kg_id of the currently-selected graph, resolved from the accessible-graph
// list alone: "" for Personal Main, undefined while the list is pending or the
// alias is unknown. Cheaper than useActiveGraphState (no redirect query), so
// always-mounted shell pieces can key requests on it without adding pending
// queries to the app-wide Suspense boundary.
export function useSelectedKgID(): Accessor<string | undefined> {
  const kgQuery = useAccessibleKnowledgeGraphs()
  return createMemo(() => {
    const alias = activeGraphAlias()
    if (!alias || alias === "main") return ""
    if (kgQuery.isPending) return undefined
    return findKnowledgeGraphByAlias(
      latestQueryData(kgQuery)?.knowledgeGraphs ?? [],
      alias
    )?.kgID
  })
}

// Permanently delete the caller's own app graph (purges its memories + grants;
// the app and other users' graphs are untouched). On success the graph drops out
// of the accessible-graphs list, so the Memories selector stops offering it.
export function useDeleteAccessibleKnowledgeGraph() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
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
