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
  dedupeAgents,
} from "@/api/chatSidebar"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Agents per directory page. The first page stays small: it is what the pane
 * and the contacts list wait on before showing anything, and the contacts
 * list pages the rest only on request. Continuation pages ask for the
 * backend's cap, 100 (`sidebarAgentLimit` in backend
 * pkg/api/v3/chat_sidebar.go; larger values are clamped to it), because the
 * agent pane reads the whole directory one round trip after another.
 */
export const AGENT_DIRECTORY_FIRST_PAGE = 50
export const AGENT_DIRECTORY_NEXT_PAGE = 100

/** Agent identities page independently of the activity of their chats. */
export function useChatAgentDirectory(
  enabled: Accessor<boolean>,
  search: Accessor<string>
) {
  const { user } = useAuth()
  const kgID = useActiveGraphKgID()
  const client = useQueryClient()
  const [queryText, setQueryText] = createSignal("")
  createEffect(
    () => search().trim().slice(0, 128),
    (next) => {
      if (!next) {
        setQueryText("")
        return
      }
      const timer = setTimeout(() => setQueryText(next), 250)
      return () => clearTimeout(timer)
    }
  )
  const queryKey = () =>
    [
      "sessions",
      kgID() ?? "",
      user()?.uid ?? "",
      "agent-directory",
      queryText(),
    ] as const
  const query = useInfiniteQuery(() => ({
    queryKey: queryKey(),
    enabled: enabled() && !!user()?.uid && kgID() !== undefined,
    queryFn: async ({ pageParam, queryKey: key }) => {
      const uid = key[2]
      const kg = key[1]
      if (!uid || kg === undefined)
        throw new Error("Agent scope is not resolved")
      return fetchDittoAPIOrThrow(
        () =>
          chatSidebarListUrl(uid, {
            kgID: kg,
            view: "agents",
            agentLimit: pageParam
              ? AGENT_DIRECTORY_NEXT_PAGE
              : AGENT_DIRECTORY_FIRST_PAGE,
            agentCursor: pageParam || undefined,
            q: key[4] || undefined,
          }),
        ChatSidebarListSchema
      )
    },
    initialPageParam: "",
    getNextPageParam: (page) => page.agentNextCursor || undefined,
    staleTime: 60_000,
    retry: false,
  }))
  const [revision, setRevision] = createSignal(0, {
    // Bumped from query-cache events, which query-core can emit while a
    // query compute builds its cache entry, i.e. inside an owned scope.
    ownedWrite: true,
  })
  onCleanup(
    client.getQueryCache().subscribe((event) =>
      untrack(() => {
        if (event.type !== "updated" && event.type !== "removed") return
        if (JSON.stringify(event.query.queryKey) === JSON.stringify(queryKey()))
          setRevision((value) => value + 1)
      })
    )
  )
  let retained:
    | { scope: string; data: InfiniteData<ChatSidebarList> }
    | undefined
  const agents = createMemo(() => {
    revision()
    const key = queryKey()
    const scope = JSON.stringify(key)
    if (retained?.scope !== scope || kgID() === undefined || !user()?.uid)
      retained = undefined
    const data = client.getQueryData<InfiniteData<ChatSidebarList>>(key)
    if (data) retained = { scope, data }
    // A reset clears the cache before Solid Query's pending flag changes.
    // Keep same-scope settled rows through that transient; never retain an
    // authoritative empty response or leak rows across users/spaces/searches.
    const visible =
      data ??
      (client.getQueryState(key)?.status === "pending"
        ? retained?.data
        : undefined)
    return dedupeAgents(visible?.pages.flatMap((page) => page.agents) ?? [])
  })
  return {
    agents,
    isPending: () => query.isPending,
    isError: () => query.isError,
    isFetching: () => query.isFetching,
    hasNextPage: () => !!query.hasNextPage,
    fetchNextPage: () => query.fetchNextPage(),
    refetch: () => query.refetch(),
  }
}
