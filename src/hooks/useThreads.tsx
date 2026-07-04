import { useQueryClient } from "@tanstack/solid-query"
import {
  Accessor,
  createContext,
  createEffect,
  createSignal,
  JSX,
  on,
  useContext,
} from "solid-js"
import { z } from "zod"
import {
  CreateSessionParams,
  Session,
  SessionListSchema,
  UpdateSessionParams,
} from "@/api/sessions"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"

type SessionList = z.infer<typeof SessionListSchema>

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

  const sessionsQuery = useDittoQuery({
    // FUNCTION form so the active-graph kg_id is TRACKED reactively — a plain array
    // would freeze the value at mount and the list would never swap on switch.
    queryKey: () => ["sessions", activeKgID()],
    url: (userId) =>
      `/api/v3/users/${userId}/sessions?status=active&limit=50` +
      (activeKgID() ? `&kg=${encodeURIComponent(activeKgID())}` : ""),
    schema: SessionListSchema,
    staleTime: 5 * 60 * 1000, // 5 min — show cached threads while refetching
    gcTime: 30 * 60 * 1000, // 30 min — keep threads in cache for offline use
  })

  const setActiveThreadId = (
    id: string | null,
    options: { invalidateConversations?: boolean } = {}
  ) => {
    setActiveThreadIdSignal(id)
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

  const createThread = async (
    params: CreateSessionParams
  ): Promise<Session> => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    const res = await fetchWithDittoHeaders(
      `${getAPIBaseURL()}/api/v3/users/${uid}/sessions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: params.title || "",
          thoughtTrainItems: params.thoughtTrainItems || [],
        }),
      }
    )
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
    const res = await fetchWithDittoHeaders(
      `${getAPIBaseURL()}/api/v3/users/${uid}/sessions/${sessionId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      }
    )
    if (!res.ok) throw new Error("Failed to update thread")
    queryClient.invalidateQueries({ queryKey: ["sessions"] })
  }

  const touchSession = (sessionId: string) => {
    const uid = user()?.uid
    if (!uid) return
    // Must match the live cache key EXACTLY (setQueryData has no prefix match):
    // ["sessions", <activeGraph>, <uid>] — the kgID segment was added with the
    // active-graph switcher.
    queryClient.setQueryData<SessionList>(
      ["sessions", activeKgID(), uid],
      (old) => {
        if (!old) return old
        return {
          ...old,
          items: old.items.map((s) =>
            s.id === sessionId
              ? { ...s, updatedAt: new Date().toISOString() }
              : s
          ),
        }
      }
    )
  }

  const deleteThread = async (sessionId: string): Promise<void> => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    await fetchWithDittoHeaders(
      `${getAPIBaseURL()}/api/v3/users/${uid}/sessions/${sessionId}`,
      {
        method: "DELETE",
      }
    )
    if (activeThreadId() === sessionId) {
      setActiveThreadIdSignal(null) // back to main thread
    }
    queryClient.invalidateQueries({ queryKey: ["sessions"] })
    queryClient.invalidateQueries({ queryKey: ["conversations", uid] })
  }

  return (
    <ThreadContext.Provider
      value={{
        activeThreadId,
        setActiveThreadId,
        editingSession,
        setEditingSession,
        sessions: () => {
          if (sessionsQuery.isPending) return []
          const items = sessionsQuery.data?.items ?? []
          // Keep pinned agents first, then sort by updated activity.
          return [...items].sort(
            (a, b) =>
              Number(b.pinned) - Number(a.pinned) ||
              new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
          )
        },
        isPending: () => sessionsQuery.isPending,
        isLoading: () => sessionsQuery.isLoading,
        isFetching: () => sessionsQuery.isFetching,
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
