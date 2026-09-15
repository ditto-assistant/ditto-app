import { useQuery } from "@tanstack/solid-query"
import { type Accessor, createEffect, createMemo, createSignal } from "solid-js"

import { ChatAgentThreadsResponseSchema } from "@/api/chatAgents"
import { isSearchCardSession, type Session } from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const V2_AGENT_THREADS_LIMIT = 200

/** Server rows win duplicate ids, including removal of now-archived rows. */
export function mergeV2AgentSessions(
  server: readonly Session[],
  fallback: readonly Session[]
): Session[] {
  const rows = new Map(fallback.map((session) => [session.id, session]))
  for (const session of server) rows.set(session.id, session)
  return [...rows.values()]
    .filter(
      (session) =>
        session.status !== "archived" &&
        session.status !== "deleted" &&
        !isSearchCardSession(session)
    )
    .sort(
      (left, right) =>
        (Date.parse(right.lastActivityAt || right.updatedAt) || 0) -
        (Date.parse(left.lastActivityAt || left.updatedAt) || 0)
    )
}

/**
 * A V2 agent's active threads, independent of the root sidebar's loaded pages.
 * The endpoint has a 200-row cap and no cursor, so search is local to these
 * rows plus already-loaded fallback sessions; it must not promise all results.
 */
export function useV2AgentScopedThreads(options: {
  agentId: Accessor<string>
  search: Accessor<string>
  /** Actual sessions already loaded for this agent in the current workspace. */
  fallbackSessions?: Accessor<readonly Session[]>
  enabled?: Accessor<boolean>
}) {
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const agentId = () => options.agentId().trim()
  const enabled = () =>
    (options.enabled?.() ?? true) &&
    !!user()?.uid &&
    activeKgID() !== undefined &&
    agentId().length > 0

  // Keep uid in the sessions-prefix position used by graph invalidation. The
  // shared useChatAgentThreads/useDittoQuery cache contracts remain unchanged.
  const query = useQuery(() => {
    const principal = user()
    const kgID = activeKgID()
    const id = agentId()
    const url = `/api/v5/chat-agents/${encodeURIComponent(id)}/threads?status=active`
    return {
      queryKey: [
        "sessions",
        kgID ?? "",
        principal?.uid ?? "",
        "agent-scoped",
        id,
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        if (!principal) throw new Error("Not authenticated")
        if (kgID === undefined)
          throw new Error("Workspace scope is not resolved")
        if (!id) throw new Error("Agent is not selected")
        return fetchDittoAPIOrThrow(url, ChatAgentThreadsResponseSchema, {
          user: principal,
          signal,
        })
      },
      enabled: enabled(),
      staleTime: 30 * 1000,
      gcTime: 5 * 60 * 1000,
      retry: false,
    }
  })

  const scopeKey = () => JSON.stringify([activeKgID(), user()?.uid, agentId()])
  const [snapshot, setSnapshot] = createSignal<{
    scope: string
    rows: Session[]
  }>({
    scope: "",
    rows: [],
  })
  // Solid Query's resource can briefly refetch after its status becomes
  // success. Reading it during render would enroll the entire sidebar in
  // Suspense and detach focused chrome. Effect reads do not enroll Suspense;
  // scope-tagging prevents a previous account/graph/agent snapshot leaking.
  createEffect(() => {
    const scope = scopeKey()
    const rows = !enabled() || query.isPending ? [] : (query.data?.items ?? [])
    setSnapshot({ scope, rows })
  })
  const serverSessions = createMemo(() =>
    !enabled() || query.isPending || snapshot().scope !== scopeKey()
      ? []
      : snapshot().rows
  )

  const sessions = createMemo(() => {
    if (!enabled()) return []
    const fallback = (options.fallbackSessions?.() ?? []).filter(
      (session) => !session.agentId || session.agentId === agentId()
    )
    const rows = mergeV2AgentSessions(serverSessions(), fallback)
    const search = options.search().trim().toLocaleLowerCase()
    return search
      ? rows.filter((session) =>
          session.title.toLocaleLowerCase().includes(search)
        )
      : rows
  })

  return {
    sessions,
    isPending: () => query.isPending,
    isFetching: () => query.isFetching,
    isError: () => query.isError,
    isCapped: () => serverSessions().length >= V2_AGENT_THREADS_LIMIT,
    refetch: () => query.refetch(),
  }
}
