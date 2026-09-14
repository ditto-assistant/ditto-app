import { type InfiniteData, useInfiniteQuery } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js"

import {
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

export interface AppScopedThreads {
  sessions: Accessor<Session[]>
  isPending: Accessor<boolean>
  isFetching: Accessor<boolean>
  isError: Accessor<boolean>
  hasNextPage: Accessor<boolean>
  fetchNextPage: () => Promise<unknown>
  /** True while the debounced query still differs from what the user typed. */
  isSearchPending: Accessor<boolean>
}

export function useAppScopedThreads(options: {
  /** Connector provider ("telegram", "slack", …). Empty disables the lane. */
  provider: Accessor<string>
  /** Router endpoint identity; set INSTEAD of provider for a Router screen. */
  router?: Accessor<string>
  /** Raw search box text; debounced here. */
  search: Accessor<string>
  enabled?: Accessor<boolean>
}): AppScopedThreads {
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const [debounced, setDebounced] = createSignal("")
  let timer: ReturnType<typeof setTimeout> | undefined

  createEffect(() => {
    const next = options.search().trim().slice(0, 128)
    clearTimeout(timer)
    if (!next) {
      setDebounced("")
      return
    }
    timer = setTimeout(() => setDebounced(next), 250)
  })
  onCleanup(() => clearTimeout(timer))

  const provider = () => options.provider().trim()
  const router = () => options.router?.().trim() ?? ""
  const scoped = () => provider().length > 0 || router().length > 0
  const enabled = () =>
    (options.enabled?.() ?? true) &&
    !!user()?.uid &&
    activeKgID() !== undefined &&
    scoped()

  // The key carries the scope AND the query, so switching app or typing
  // starts a distinct lane instead of appending to the previous one. The
  // "sessions" prefix keeps it inside the existing graph-scoped invalidation.
  const queryKey = () =>
    [
      "sessions",
      activeKgID() ?? "",
      user()?.uid ?? "",
      "app-scoped",
      router() ? `router:${router()}` : `provider:${provider()}`,
      debounced().toLowerCase(),
    ] as const

  const query = useInfiniteQuery(() => ({
    queryKey: queryKey(),
    queryFn: async ({ pageParam }) => {
      const uid = user()?.uid
      if (!uid) throw new Error("Not authenticated")
      const kgID = activeKgID()
      if (kgID === undefined) throw new Error("Workspace scope is not resolved")
      return fetchDittoAPIOrThrow(
        () =>
          chatSidebarListUrl(uid, {
            kgID,
            provider: router() ? "router" : provider(),
            router: router() || undefined,
            q: debounced() || undefined,
            limit: APP_SCOPED_PAGE_SIZE,
            // The pinned lane is the directory's concern, not one app screen's:
            // ask for the smallest page the API allows rather than a second
            // list nobody renders here.
            pinnedLimit: 1,
            cursor: (pageParam as string) || undefined,
          }),
        ChatSidebarListSchema
      )
    },
    initialPageParam: "",
    getNextPageParam: (lastPage) => lastPage.nextCursor || undefined,
    enabled: enabled(),
    staleTime: 30 * 1000,
    gcTime: 5 * 60 * 1000,
    retry: false,
  }))

  const sessions = createMemo(() => {
    // Track plain store props, read `.data` UNTRACKED. A tracked `.data` read
    // registers this scope with the nearest <Suspense>, which then swaps the
    // subtree for its fallback on every observer emission — the documented
    // detach that costs scroll and focus (AGENTS.md, "Gate hooks above the
    // shell must UNTRACK their .data reads"). `dataUpdatedAt` keeps the
    // reactivity that untracking would otherwise drop.
    void query.dataUpdatedAt
    if (!query.isSuccess) return []
    const data = untrack(
      () => query.data as InfiniteData<{ items: Session[] }> | undefined
    )
    return dedupeSessions(data?.pages.flatMap((page) => page.items) ?? [])
  })

  return {
    sessions,
    isPending: () => query.isPending,
    isFetching: () => query.isFetching,
    isError: () => query.isError,
    hasNextPage: () => !!query.hasNextPage,
    fetchNextPage: () => query.fetchNextPage(),
    isSearchPending: () => options.search().trim() !== debounced(),
  }
}
