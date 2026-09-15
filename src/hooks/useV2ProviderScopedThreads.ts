import { useInfiniteQuery } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js"
import {
  type ChatSidebarList,
  ChatSidebarListSchema,
  chatSidebarListUrl,
  dedupeSessions,
} from "@/api/chatSidebar"
import { isSearchCardSession, type Session } from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const PAGE_SIZE = 30

interface ScopedPageParam {
  cursor?: string
  pinnedCursor?: string
  recentDone?: boolean
  pinnedDone?: boolean
}

/** V2 contact details own both lanes; a pinned chat need not be in recents. */
export function useV2ProviderScopedThreads(options: {
  provider: Accessor<string>
  router?: Accessor<string>
  search: Accessor<string>
  fallbackSessions?: Accessor<readonly Session[]>
  enabled?: Accessor<boolean>
}) {
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const [debounced, setDebounced] = createSignal("")
  let timer: ReturnType<typeof setTimeout> | undefined
  const search = () => options.search().trim().slice(0, 128)
  createEffect(() => {
    const next = search()
    clearTimeout(timer)
    if (!next) setDebounced("")
    else timer = setTimeout(() => setDebounced(next), 250)
  })
  onCleanup(() => clearTimeout(timer))

  const provider = () => options.provider().trim()
  const router = () => options.router?.().trim() ?? ""
  const enabled = () =>
    (options.enabled?.() ?? true) &&
    !!user()?.uid &&
    activeKgID() !== undefined &&
    !!(provider() || router())
  const isSearchPending = () => search() !== debounced()
  const query = useInfiniteQuery(() => {
    const principal = user()
    const kgID = activeKgID()
    const providerScope = provider()
    const routerScope = router()
    const queryText = debounced()
    return {
      queryKey: [
        "sessions",
        kgID ?? "",
        principal?.uid ?? "",
        "v2-provider-scoped",
        routerScope ? `router:${routerScope}` : `provider:${providerScope}`,
        queryText.toLowerCase(),
      ],
      queryFn: async ({ pageParam, signal }) => {
        if (!principal) throw new Error("Not authenticated")
        if (kgID === undefined)
          throw new Error("Workspace scope is not resolved")
        return fetchDittoAPIOrThrow(
          chatSidebarListUrl(principal.uid, {
            kgID,
            provider: routerScope ? "router" : providerScope,
            router: routerScope || undefined,
            q: queryText || undefined,
            // A finished lane cannot be omitted from this endpoint. Request
            // one row and dedupe it while the other lane continues paging.
            limit: pageParam.recentDone ? 1 : PAGE_SIZE,
            pinnedLimit: pageParam.pinnedDone ? 1 : PAGE_SIZE,
            cursor: pageParam.recentDone ? undefined : pageParam.cursor,
            pinnedCursor: pageParam.pinnedDone
              ? undefined
              : pageParam.pinnedCursor,
          }),
          ChatSidebarListSchema,
          { user: principal, signal }
        )
      },
      initialPageParam: {} as ScopedPageParam,
      getNextPageParam: (
        lastPage,
        _pages,
        previous
      ): ScopedPageParam | undefined => {
        const recentDone = previous.recentDone || !lastPage.nextCursor
        const pinnedDone = previous.pinnedDone || !lastPage.pinned.nextCursor
        if (recentDone && pinnedDone) return undefined
        return {
          recentDone,
          pinnedDone,
          cursor: recentDone ? undefined : lastPage.nextCursor,
          pinnedCursor: pinnedDone ? undefined : lastPage.pinned.nextCursor,
        }
      },
      enabled: enabled(),
      staleTime: 30 * 1000,
      gcTime: 5 * 60 * 1000,
      retry: false,
    }
  })

  const scopeKey = () =>
    JSON.stringify([
      activeKgID(),
      user()?.uid,
      provider(),
      router(),
      debounced().toLowerCase(),
    ])
  const [snapshot, setSnapshot] = createSignal<{
    scope: string
    pages: ChatSidebarList[]
  }>({
    scope: "",
    pages: [],
  })
  // Query status and its resource can settle in separate updates. Keep the
  // resource read outside render tracking so no page transition or background
  // response temporarily detaches sidebar focus/scroll chrome via Suspense.
  createEffect(() => {
    const scope = scopeKey()
    const pages = !enabled() || query.isPending ? [] : (query.data?.pages ?? [])
    setSnapshot({ scope, pages })
  })

  const sessions = createMemo(() => {
    if (!enabled()) return []
    const needle = search().toLowerCase()
    const fallback = (options.fallbackSessions?.() ?? []).filter(
      (session) => !needle || session.title.toLowerCase().includes(needle)
    )
    // Scope validation also closes the render-before-effect gap on re-key.
    // Cached pages remain readable after a failed background refresh.
    const pages =
      query.isPending || isSearchPending() || snapshot().scope !== scopeKey()
        ? []
        : snapshot().pages
    return dedupeSessions([
      ...pages.flatMap((page) => [...page.pinned.items, ...page.items]),
      ...fallback,
    ])
      .filter(
        (session) =>
          session.status !== "archived" &&
          session.status !== "deleted" &&
          !isSearchCardSession(session)
      )
      .sort(
        (left, right) =>
          (Date.parse(right.lastActivityAt || right.updatedAt) || 0) -
            (Date.parse(left.lastActivityAt || left.updatedAt) || 0) ||
          left.id.localeCompare(right.id)
      )
  })

  return {
    sessions,
    isPending: () => enabled() && (query.isPending || isSearchPending()),
    isFetching: () => enabled() && query.isFetching,
    isError: () => enabled() && query.isError,
    hasNextPage: () => enabled() && !isSearchPending() && !!query.hasNextPage,
    fetchNextPage: () => query.fetchNextPage(),
    isSearchPending,
  }
}
