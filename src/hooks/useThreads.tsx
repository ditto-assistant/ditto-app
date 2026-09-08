import {
  type InfiniteData,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import {
  Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  JSX,
  on,
  onCleanup,
  useContext,
} from "solid-js"
import { z } from "zod"
import {
  CreateSessionParams,
  Session,
  SessionListSchema,
  UpdateSessionParams,
} from "@/api/sessions"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { registerGraphScopedStateReset } from "@/hooks/activeGraphParam"
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"

type SessionList = z.infer<typeof SessionListSchema>
const SESSION_PAGE_SIZE = 50

interface ThreadContextType {
  activeThreadId: Accessor<string | null>
  setActiveThreadId: (
    id: string | null,
    options?: { invalidateConversations?: boolean }
  ) => void
  editingSession: Accessor<Session | null>
  setEditingSession: (session: Session | null) => void
  sessions: Accessor<Session[]>
  /** Query has no data yet (disabled or first load) */
  isPending: Accessor<boolean>
  /** First load with no cached data, actively fetching */
  isLoading: Accessor<boolean>
  /** Any fetch in progress (initial or background refetch) */
  isFetching: Accessor<boolean>
  /** Fetching additional thread pages */
  isFetchingNextPage: Accessor<boolean>
  /** Sessions fetch failed (after retries) with no data */
  isError: Accessor<boolean>
  /** Retry the sessions fetch after an error */
  refetchThreads: () => Promise<unknown>
  /** More thread pages are available */
  hasNextPage: Accessor<boolean>
  fetchNextPage: () => Promise<unknown>
  createThread: (params: CreateSessionParams) => Promise<Session>
  updateThread: (
    sessionId: string,
    params: UpdateSessionParams
  ) => Promise<void>
  deleteThread: (sessionId: string) => Promise<void>
  /** Optimistically bump a session's updatedAt to now (e.g. on message send) */
  touchSession: (sessionId: string) => void
}

const ThreadContext = createContext<ThreadContextType>()

export function ThreadProvider(props: { children: JSX.Element }) {
  const [activeThreadId, setActiveThreadIdSignal] = createSignal<string | null>(
    null
  )
  const [editingSession, setEditingSession] = createSignal<Session | null>(null)
  const queryClient = useQueryClient()
  const { user, accountScopedStateVersion } = useAuth()
  const activeKgID = useActiveGraphKgID()

  const sessionEndpoint = (uid: string, sessionId?: string) => {
    const suffix = sessionId ? `/${encodeURIComponent(sessionId)}` : ""
    const url = `${getAPIBaseURL()}/api/v3/users/${uid}/sessions${suffix}`
    const kgID = activeKgID()
    if (kgID === undefined) {
      throw new Error("Workspace scope is not resolved")
    }
    if (!kgID) return url
    return `${url}?${new URLSearchParams({ kg: kgID })}`
  }

  createEffect(
    on(
      accountScopedStateVersion,
      () => {
        setActiveThreadIdSignal(null)
        setEditingSession(null)
      },
      { defer: true }
    )
  )

  const sessionsQuery = useInfiniteQuery<SessionList, Error>(() => ({
    // FUNCTION form so the active-graph kg_id is TRACKED reactively — a plain array
    // would freeze the value at mount and the list would never swap on switch.
    queryKey: ["sessions", activeKgID(), user()?.uid],
    queryFn: async ({ pageParam = "" }) => {
      const uid = user()?.uid
      if (!uid) throw new Error("Not authenticated")
      const params = new URLSearchParams({
        status: "active",
        limit: String(SESSION_PAGE_SIZE),
      })
      if (pageParam) params.set("cursor", pageParam as string)
      const kgID = activeKgID()
      if (kgID === undefined) throw new Error("Workspace scope is not resolved")
      if (kgID) params.set("kg", kgID)
      return fetchDittoAPIOrThrow(
        () => `/api/v3/users/${uid}/sessions?${params}`,
        SessionListSchema
      )
    },
    initialPageParam: "",
    getNextPageParam: (lastPage) => lastPage.nextCursor || undefined,
    enabled: !!user()?.uid && activeKgID() !== undefined,
    staleTime: 5 * 60 * 1000, // 5 min — show cached threads while refetching
    gcTime: 30 * 60 * 1000, // 30 min — keep threads in cache for offline use
  }))

  createEffect(() => {
    if (
      sessionsQuery.isPending ||
      sessionsQuery.isFetchingNextPage ||
      !sessionsQuery.hasNextPage
    ) {
      return
    }
    void sessionsQuery.fetchNextPage()
  })

  const setActiveThreadId = (
    id: string | null,
    options: { invalidateConversations?: boolean } = {}
  ) => {
    setActiveThreadIdSignal(id)
    // Opening a real thread abandons any not-yet-created agent thread the user
    // started from a write icon; nothing was persisted, so nothing to clean up.
    if (id !== null) clearPendingAgentThread()
    // Switching threads is now invalidation-FREE by default: the conversations
    // query is keyed by [conversations, uid, kgID, sessionId], so changing the
    // active thread re-keys to that thread's own cache entry on its own —
    // refetchOnMount:true then serves the cache when fresh or refetches when
    // stale. The old unconditional invalidateQueries(["conversations", uid])
    // forced a refetch of the just-re-keyed query on EVERY switch (the duplicate
    // in-flight request / lost caching). Callers that genuinely need a forced
    // refresh can opt in with invalidateConversations:true; that's scoped to the
    // newly-active key so it never nukes sibling threads' caches.
    if (options.invalidateConversations !== true) return
    const uid = user()?.uid
    if (uid) {
      queryClient.invalidateQueries({
        queryKey: ["conversations", uid, activeKgID(), id ?? "main"],
      })
    }
  }

  onCleanup(
    registerGraphScopedStateReset(() => {
      setActiveThreadIdSignal(null)
      setEditingSession(null)
      clearPendingAgentThread()
    })
  )

  const createThread = async (
    params: CreateSessionParams
  ): Promise<Session> => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    const res = await fetchWithDittoHeaders(sessionEndpoint(uid), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: params.title || "",
        thoughtTrainItems: params.thoughtTrainItems || [],
        allowedTools: params.allowedTools || [],
      }),
    })
    if (!res.ok) throw new Error("Failed to create thread")
    const data: unknown = await res.json()
    queryClient.invalidateQueries({ queryKey: ["sessions"] })
    return data as Session
  }

  const updateThread = async (
    sessionId: string,
    params: UpdateSessionParams
  ): Promise<void> => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    const res = await fetchWithDittoHeaders(sessionEndpoint(uid, sessionId), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    })
    if (!res.ok) throw new Error("Failed to update thread")
    queryClient.invalidateQueries({ queryKey: ["sessions"] })
  }

  const touchSession = (sessionId: string) => {
    const uid = user()?.uid
    if (!uid) return
    // Must match the live cache key EXACTLY (setQueryData has no prefix match):
    // ["sessions", <activeGraph>, <uid>] — the kgID segment was added with the
    // active-graph switcher.
    queryClient.setQueryData<InfiniteData<SessionList>>(
      ["sessions", activeKgID(), uid],
      (old) => {
        if (!old) return old
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            items: page.items.map((s) =>
              s.id === sessionId
                ? { ...s, updatedAt: new Date().toISOString() }
                : s
            ),
          })),
        }
      }
    )
  }

  // `sessions()` is consumed by always-mounted chrome such as TopBar. Do not
  // read the Solid Query resource there: a successful read registers the
  // app-root Suspense boundary, then a later sessions reset can remount the
  // whole Settings shell. `dataUpdatedAt` keeps this cache projection reactive
  // without touching the resource accessor. The cache's normal query lifecycle
  // owns retention, and the exact uid + graph key prevents scope bleed.
  const sortedSessions = createMemo(() => {
    const uid = user()?.uid
    const kgID = activeKgID()
    void sessionsQuery.dataUpdatedAt

    if (!uid || kgID === undefined) return []

    const cached = queryClient.getQueryData<InfiniteData<SessionList>>([
      "sessions",
      kgID,
      uid,
    ])
    if (!cached) return []

    const seen = new Set<string>()
    const sessions: Session[] = []
    for (const page of cached.pages) {
      for (const session of page.items) {
        if (seen.has(session.id)) continue
        seen.add(session.id)
        sessions.push(session)
      }
    }
    sessions.sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    )
    return sessions
  })

  const deleteThread = async (sessionId: string): Promise<void> => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    await fetchWithDittoHeaders(sessionEndpoint(uid, sessionId), {
      method: "DELETE",
    })
    if (activeThreadId() === sessionId) {
      setActiveThreadIdSignal(null) // back to main thread
    }
    queryClient.invalidateQueries({ queryKey: ["sessions"] })
    // Drop only the deleted thread's feed; every other thread's cache is still
    // valid and refetching all of them made the next few switches cold.
    queryClient.removeQueries({
      queryKey: ["conversations", uid, activeKgID(), sessionId],
    })
  }

  return (
    <ThreadContext.Provider
      value={{
        activeThreadId,
        setActiveThreadId,
        editingSession,
        setEditingSession,
        sessions: sortedSessions,
        isPending: () => sessionsQuery.isPending,
        isLoading: () => sessionsQuery.isLoading,
        isFetching: () => sessionsQuery.isFetching,
        isFetchingNextPage: () => sessionsQuery.isFetchingNextPage,
        isError: () => sessionsQuery.isError,
        refetchThreads: () => sessionsQuery.refetch(),
        hasNextPage: () => !!sessionsQuery.hasNextPage,
        fetchNextPage: () => sessionsQuery.fetchNextPage(),
        createThread,
        updateThread,
        deleteThread,
        touchSession,
      }}
    >
      {props.children}
    </ThreadContext.Provider>
  )
}

export function useThreads() {
  const ctx = useContext(ThreadContext)
  if (!ctx) throw new Error("useThreads must be used within ThreadProvider")
  return ctx
}
