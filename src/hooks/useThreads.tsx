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
  onMount,
  useContext,
} from "solid-js"
import { z } from "zod"
import {
  chatSocketCapabilities,
  chatSocketConnected,
  CONNECTOR_MESSAGE_EVENTS_CAPABILITY,
} from "@/api/chatSocket"
import {
  ConnectorThreadReadStatesSchema,
  markConnectorThreadRead,
} from "@/api/connectors"
import {
  CreateSessionParams,
  isSearchCardSession,
  Session,
  SessionListSchema,
  SessionSchema,
  UpdateSessionParams,
} from "@/api/sessions"
import { clearChatSurfaceReturn } from "@/lib/chat-scroll"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { registerGraphScopedStateReset } from "@/hooks/activeGraphParam"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  initialThreadReadState,
  isSessionUnread,
  loadThreadReadState,
  markSessionRead,
  persistThreadReadState,
  repairBulkReadFrontiers,
  type ThreadReadState,
} from "@/lib/threadReadState"
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"

type SessionList = z.infer<typeof SessionListSchema>
type ConnectorThreadReadStates = z.infer<typeof ConnectorThreadReadStatesSchema>
const SESSION_PAGE_SIZE = 50
export const CONNECTOR_SESSIONS_RECOVERY_POLL_MS = 60_000

export const connectorSessionsRecoveryInterval = (
  socketConnected: boolean,
  connectorEventsSupported: boolean
): number | false =>
  socketConnected && connectorEventsSupported
    ? false
    : CONNECTOR_SESSIONS_RECOVERY_POLL_MS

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
  /** Whether message activity landed after this device last viewed the chat. */
  isThreadUnread: (session: Session) => boolean
  /** Mark the thread's current message-activity frontier as viewed. */
  markThreadRead: (sessionId: string, readThrough?: string) => void
  /** Number of active sessions with unseen message activity. */
  unreadCount: Accessor<number>
  /** Connector threads: when the conversation itself last moved. */
  threadActivityAt: (sessionID: string) => string | undefined
}

const ThreadContext = createContext<ThreadContextType>()

export function ThreadProvider(props: { children: JSX.Element }) {
  const [activeThreadId, setActiveThreadIdSignal] = createSignal<string | null>(
    null
  )
  const [editingSession, setEditingSession] = createSignal<Session | null>(null)
  const [threadReadState, setThreadReadState] =
    createSignal<ThreadReadState | null>(null)
  const [connectorReadOverrides, setConnectorReadOverrides] = createSignal<
    Set<string>
  >(new Set<string>())
  const [pageIsActive, setPageIsActive] = createSignal(
    typeof document === "undefined" ||
      (document.visibilityState !== "hidden" && document.hasFocus())
  )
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
        setConnectorReadOverrides(new Set<string>())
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
    // A compatible socket delivers both message-row and durable-thread-shell
    // events. Until that capability is negotiated, retain a slow sessions
    // sweep so either frontend-first rollout or a degraded socket still reveals
    // brand-new connector conversations without a manual reload.
    refetchInterval: connectorSessionsRecoveryInterval(
      chatSocketConnected(),
      chatSocketCapabilities().includes(CONNECTOR_MESSAGE_EVENTS_CAPABILITY)
    ),
    staleTime: 5 * 60 * 1000, // 5 min — show cached threads while refetching
    gcTime: 30 * 60 * 1000, // 30 min — keep threads in cache for offline use
  }))

  const connectorReadStatesQuery = useDittoQuery({
    queryKey: "connector-thread-read-states",
    url: (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connector-thread-read-states`,
    schema: ConnectorThreadReadStatesSchema,
    fallback: { threads: [] } as ConnectorThreadReadStates,
    staleTime: 5_000,
    refetchInterval: CONNECTOR_SESSIONS_RECOVERY_POLL_MS,
  })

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
    // Selecting a chat is an explicit "take me to the newest message", so it
    // drops any remembered leave-and-return position — including a re-select of
    // the thread that is already active. See chat-scroll.ts.
    clearChatSurfaceReturn()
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
        ...(params.metadata ? { metadata: params.metadata } : {}),
        ...(params.clientRequestID
          ? { clientRequestID: params.clientRequestID }
          : {}),
        allowedTools: params.allowedTools || [],
      }),
    })
    if (!res.ok) throw new Error("Failed to create thread")
    const data: unknown = await res.json()
    queryClient.invalidateQueries({ queryKey: ["sessions"] })
    const session = SessionSchema.parse(data)
    markThreadRead(session.id, session.updatedAt)
    return session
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
    markThreadRead(sessionId, new Date().toISOString())
    queryClient.invalidateQueries({ queryKey: ["sessions"] })
  }

  const touchSession = (sessionId: string) => {
    const uid = user()?.uid
    if (!uid) return
    const touchedAt = new Date().toISOString()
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
              s.id === sessionId ? { ...s, updatedAt: touchedAt } : s
            ),
          })),
        }
      }
    )
    // A local send is already read. The later assistant response advances the
    // session again and can still become unread after the user leaves.
    markThreadRead(sessionId, touchedAt)
  }

  // `sessions()` is consumed by always-mounted chrome such as TopBar. Do not
  // read the Solid Query resource there: a successful read registers the
  // app-root Suspense boundary, then a later sessions reset can remount the
  // whole Settings shell. Subscribe to cache mutations instead: timestamps can
  // collide when two updates land in the same millisecond. The exact uid +
  // graph key keeps unrelated accounts and graphs out of this projection.
  const [sessionsCacheVersion, setSessionsCacheVersion] = createSignal(0)
  const unsubscribeSessionsCache = queryClient
    .getQueryCache()
    .subscribe((event) => {
      if (event.type !== "updated" && event.type !== "removed") return
      const key = event.query.queryKey
      if (
        key.length === 3 &&
        key[0] === "sessions" &&
        key[1] === activeKgID() &&
        key[2] === user()?.uid
      ) {
        setSessionsCacheVersion((version) => version + 1)
      }
    })
  onCleanup(unsubscribeSessionsCache)
  let settledSessionScope = ""
  let settledSessions: Session[] = []
  const sortedSessions = createMemo(() => {
    const uid = user()?.uid
    const kgID = activeKgID()
    void sessionsCacheVersion()
    const scope = JSON.stringify([uid, kgID, accountScopedStateVersion()])
    if (scope !== settledSessionScope) {
      settledSessionScope = scope
      settledSessions = []
    }
    if (!uid || kgID === undefined) return []

    const cached = queryClient.getQueryData<InfiniteData<SessionList>>([
      "sessions",
      kgID,
      uid,
    ])
    if (!cached) {
      // Query reset clears data before Solid Query publishes its pending flag.
      // Keep this scope's settled rows until the replacement result arrives.
      const state = queryClient.getQueryState(["sessions", kgID, uid])
      if (state?.status === "pending") return settledSessions
      settledSessions = []
      return settledSessions
    }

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
    settledSessions = sessions
    return sessions
  })

  let loadedReadScope = ""
  createEffect(() => {
    const uid = user()?.uid ?? ""
    const kgID = activeKgID()
    if (!uid || kgID === undefined) {
      loadedReadScope = ""
      setThreadReadState(null)
      return
    }
    const scope = `${uid}\x00${kgID}`
    if (scope !== loadedReadScope) {
      loadedReadScope = scope
      setThreadReadState(loadThreadReadState(uid, kgID))
    }
    // A cold persisted query can be pending without loading. Wait for actual
    // data before baselining or every historical chat would flash unread.
    if (
      sessionsQuery.isPending ||
      sessionsQuery.isFetchingNextPage ||
      sessionsQuery.hasNextPage
    ) {
      return
    }
    const current = threadReadState()
    if (current === null) {
      const initial = initialThreadReadState(sortedSessions())
      setThreadReadState(initial)
      persistThreadReadState(uid, kgID, initial)
      return
    }
    const repaired = repairBulkReadFrontiers(current, sortedSessions())
    if (repaired === current) return
    setThreadReadState(repaired)
    persistThreadReadState(uid, kgID, repaired)
  })

  const markThreadRead = (sessionId: string, readThrough?: string): void => {
    const uid = user()?.uid ?? ""
    const kgID = activeKgID()
    if (!uid || kgID === undefined) return
    const session = sortedSessions().find((item) => item.id === sessionId)
    if (session?.metadata?.provider) {
      if (connectorReadOverrides().has(sessionId)) return
      if (
        connectorReadStatesQuery.isSuccess &&
        (connectorReadStatesQuery.data?.threads.find(
          (item) => item.sessionId === sessionId
        )?.unreadCount ?? 0) === 0
      ) {
        return
      }
      setConnectorReadOverrides((current) => {
        if (current.has(sessionId)) return current
        const next = new Set(current)
        next.add(sessionId)
        return next
      })
      void markConnectorThreadRead(sessionId).then((result) => {
        if (!result.err) {
          queryClient.setQueryData<ConnectorThreadReadStates>(
            ["connector-thread-read-states", uid],
            (current) =>
              current
                ? {
                    threads: current.threads.map((item) =>
                      item.sessionId === sessionId
                        ? { ...item, unreadCount: 0 }
                        : item
                    ),
                  }
                : current
          )
        }
        setConnectorReadOverrides((current) => {
          const next = new Set(current)
          next.delete(sessionId)
          return next
        })
        void queryClient.invalidateQueries({
          queryKey: ["connector-thread-read-states"],
        })
      })
      return
    }
    const state = threadReadState()
    if (!state) return
    const frontier =
      readThrough || session?.updatedAt || new Date().toISOString()
    const next = markSessionRead(state, sessionId, frontier)
    if (next === state) return
    setThreadReadState(next)
    persistThreadReadState(uid, kgID, next)
  }

  const isThreadUnread = (session: Session): boolean => {
    if (!session.metadata?.provider) {
      return isSessionUnread(threadReadState(), session)
    }
    if (connectorReadOverrides().has(session.id)) return false
    if (!connectorReadStatesQuery.isSuccess) return false
    return (
      (connectorReadStatesQuery.data?.threads.find(
        (state) => state.sessionId === session.id
      )?.unreadCount ?? 0) > 0
    )
  }

  /**
   * When a connector conversation last MOVED — newest message, edit, or
   * reaction change — as reported by the backend.
   *
   * Deliberately not session.updatedAt: that is the thread ROW's timestamp,
   * which raw-buffer counting, compaction and shell upserts all touch, so it
   * ran hours ahead of anything a person did and made every chat in the
   * sidebar claim it was active today. Undefined when the backend has not
   * reported one (older backend, or a thread with no stored messages), so
   * callers keep their existing fallback.
   */
  const threadActivityAt = (sessionID: string): string | undefined => {
    if (!connectorReadStatesQuery.isSuccess) return undefined
    const state = connectorReadStatesQuery.data?.threads.find(
      (thread) => thread.sessionId === sessionID
    )
    return state?.lastActivityAt || undefined
  }

  const unreadCount = (): number =>
    sortedSessions().filter(
      (session) => !isSearchCardSession(session) && isThreadUnread(session)
    ).length

  onMount(() => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return
    }
    const updatePageActivity = (): void => {
      setPageIsActive(
        document.visibilityState !== "hidden" && document.hasFocus()
      )
    }
    updatePageActivity()
    window.addEventListener("focus", updatePageActivity)
    window.addEventListener("blur", updatePageActivity)
    document.addEventListener("visibilitychange", updatePageActivity)
    onCleanup(() => {
      window.removeEventListener("focus", updatePageActivity)
      window.removeEventListener("blur", updatePageActivity)
      document.removeEventListener("visibilitychange", updatePageActivity)
    })
  })

  // Activity that arrives while this conversation is actually visible is
  // already read. A hidden or unfocused tab deliberately keeps it unread.
  createEffect(() => {
    if (!pageIsActive() || mainSurface() !== "chat") return
    const sessionID = activeThreadId() ?? "main"
    const session = sortedSessions().find((item) => item.id === sessionID)
    if (session) markThreadRead(sessionID, session.updatedAt)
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
        isThreadUnread,
        threadActivityAt,
        markThreadRead,
        unreadCount,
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
