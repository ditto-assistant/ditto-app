import {
  type InfiniteData,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js"

import {
  type ChatSidebarList,
  ChatSidebarListSchema,
  chatSidebarListUrl,
  dedupeSessions,
} from "@/api/chatSidebar"
import type { Session } from "@/api/sessions"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"

/**
 * One chat app's own recents lane.
 *
 * A per-app screen is not a filter over the rows the sidebar happens to have
 * loaded: that can only ever show conversations from the first page or two, so
 * an old contact in a busy account is simply invisible. This asks the server
 * for that provider's threads, with its own cursor, and asks the server to
 * search them too — which is what reaches a contact that was never loaded.
 *
 * Scoping is the SERVER's job. `provider` goes to the bounded sidebar endpoint
 * which applies it inside the SQL lane, under the caller's own user and graph
 * scope; the client never filters another app's rows out of a shared response.
 *
 * A Router is addressed by `router` rather than `provider`, because Routers
 * are separated per endpoint rather than lumped under one provider row.
 */
export const APP_SCOPED_PAGE_SIZE = 30
type ScopedCursor = { recent: string | null; pinned: string | null }

export interface AppScopedThreads {
  sessions: Accessor<Session[]>
  isPending: Accessor<boolean>
  isFetching: Accessor<boolean>
  isError: Accessor<boolean>
  hasNextPage: Accessor<boolean>
  fetchNextPage: () => Promise<unknown>
  /** True while the debounced query still differs from what the user typed. */
  isSearchPending: Accessor<boolean>
  refetch: () => Promise<unknown>
}

export function useAppScopedThreads(options: {
  /** Connector provider ("telegram", "slack", …). Empty disables the lane. */
  provider: Accessor<string>
  /** Router endpoint identity; set INSTEAD of provider for a Router screen. */
  router?: Accessor<string>
  /** An agent's own chats, including its main/default chat. */
  agentId?: Accessor<string>
  /** Thread status lane ("active" by default, or "archived"). */
  status?: Accessor<"active" | "archived">
  /** Raw search box text; debounced here. */
  search: Accessor<string>
  enabled?: Accessor<boolean>
}): AppScopedThreads {
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const client = useQueryClient()
  const [debounced, setDebounced] = createSignal("")
  let timer: ReturnType<typeof setTimeout> | undefined

  createEffect(
    () => options.search().trim().slice(0, 128),
    (next) => {
      clearTimeout(timer)
      if (!next) {
        setDebounced("")
        return
      }
      timer = setTimeout(() => setDebounced(next), 250)
    }
  )
  onCleanup(() => clearTimeout(timer))

  const provider = () => options.provider().trim()
  const router = () => options.router?.().trim() ?? ""
  const agentId = () => options.agentId?.().trim() ?? ""
  const status = (): "active" | "archived" => options.status?.() ?? "active"
  const scoped = () => !!(provider() || router() || agentId())
  const enabled = () =>
    (options.enabled?.() ?? true) &&
    !!user()?.uid &&
    activeKgID() !== undefined &&
    scoped()

  // The key carries the scope AND the query, so switching app or typing
  // starts a distinct lane instead of appending to the previous one. The
  // "sessions" prefix keeps it inside the existing graph-scoped invalidation.
  const queryKey = () => {
    const scope = agentId()
      ? `agent:${agentId()}`
      : router()
        ? `router:${router()}`
        : `provider:${provider()}`
    const queryText = debounced().toLowerCase()
    return status() === "archived"
      ? ([
          "sessions",
          activeKgID() ?? "",
          user()?.uid ?? "",
          "app-scoped",
          scope,
          queryText,
          "archived",
        ] as const)
      : ([
          "sessions",
          activeKgID() ?? "",
          user()?.uid ?? "",
          "app-scoped",
          scope,
          queryText,
        ] as const)
  }

  let observedKey = ""
  const query = useInfiniteQuery(() => {
    const key = queryKey()
    observedKey = JSON.stringify(key)
    return {
      queryKey: key,
      queryFn: async ({ pageParam, queryKey: key }) => {
        const uid = key[2]
        if (!uid) throw new Error("Not authenticated")
        const kgID = key[1]
        if (kgID === undefined)
          throw new Error("Workspace scope is not resolved")
        const cursor = pageParam as ScopedCursor
        const scope = key[4]
        const laneStatus: "active" | "archived" =
          key[6] === "archived" ? "archived" : "active"
        const page = await fetchDittoAPIOrThrow(
          () =>
            chatSidebarListUrl(uid, {
              kgID,
              status: laneStatus,
              provider: scope.startsWith("router:")
                ? "router"
                : scope.startsWith("provider:")
                  ? scope.slice(9)
                  : undefined,
              router: scope.startsWith("router:") ? scope.slice(7) : undefined,
              agentId: scope.startsWith("agent:") ? scope.slice(6) : undefined,
              q: key[5] || undefined,
              limit: APP_SCOPED_PAGE_SIZE,
              pinnedLimit: laneStatus === "archived" ? 1 : APP_SCOPED_PAGE_SIZE,
              cursor: cursor.recent || undefined,
              pinnedCursor: cursor.pinned || undefined,
            }),
          ChatSidebarListSchema,
          { expectedUserID: uid }
        )
        // The endpoint returns two independent lanes. Once either is exhausted,
        // ignore its default first page while continuing the other cursor.
        return {
          ...page,
          items: cursor.recent === null ? [] : page.items,
          nextCursor: cursor.recent === null ? "" : page.nextCursor,
          pinned:
            cursor.pinned === null
              ? { ...page.pinned, items: [], nextCursor: "" }
              : page.pinned,
        }
      },
      initialPageParam: { recent: "", pinned: "" } as ScopedCursor,
      getNextPageParam: (page): ScopedCursor | undefined =>
        page.nextCursor || page.pinned.nextCursor
          ? {
              recent: page.nextCursor || null,
              pinned: page.pinned.nextCursor || null,
            }
          : undefined,
      enabled: enabled(),
      staleTime: 30 * 1000,
      gcTime: 5 * 60 * 1000,
      retry: false,
    }
  })

  const [revision, setRevision] = createSignal(0, {
    // Bumped from query-cache events, which query-core can emit while a
    // query compute builds its cache entry, i.e. inside an owned scope.
    ownedWrite: true,
  })
  onCleanup(
    client.getQueryCache().subscribe((event) =>
      untrack(() => {
        if (event.type !== "updated" && event.type !== "removed") return
        // Query-cache notifications can fire synchronously while another
        // observer is detaching. The owning Show may already be false; never
        // re-enter its props/accessors from this external subscription.
        if (JSON.stringify(event.query.queryKey) === observedKey)
          setRevision((value) => value + 1)
      })
    )
  )
  let retained:
    | { scope: string; data: InfiniteData<ChatSidebarList> }
    | undefined
  const sessions = createMemo(() => {
    revision()
    const key = queryKey()
    const scope = JSON.stringify(key)
    if (retained?.scope !== scope || activeKgID() === undefined || !user()?.uid)
      retained = undefined
    const data = client.getQueryData<InfiniteData<ChatSidebarList>>(key)
    if (data) retained = { scope, data }
    const visible =
      data ??
      (client.getQueryState(key)?.status === "pending"
        ? retained?.data
        : undefined)
    return dedupeSessions(
      visible?.pages.flatMap((page) => [...page.pinned.items, ...page.items]) ??
        []
    )
  })

  return {
    sessions,
    isPending: () => query.isPending,
    isFetching: () => query.isFetching,
    isError: () => query.isError,
    hasNextPage: () => !!query.hasNextPage,
    // The history sentinel also calls this for Retry. A failed refresh needs
    // the loaded pages again, even when there is no continuation cursor.
    fetchNextPage: () =>
      query.isError && !query.isFetchNextPageError
        ? query.refetch()
        : query.fetchNextPage(),
    refetch: () => query.refetch(),
    isSearchPending: () => options.search().trim() !== debounced(),
  }
}
