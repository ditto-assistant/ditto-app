import { useQueryClient } from "@tanstack/solid-query"
import {
  Accessor,
  createContext,
  createSignal,
  JSX,
  useContext,
} from "solid-js"
import {
  CreateSessionParams,
  Session,
  SessionListSchema,
  UpdateSessionParams,
} from "@/api/sessions"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { BASE_URL } from "@/firebaseConfig"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useAuth } from "@/hooks/useAuth"

interface ThreadContextType {
  activeThreadId: Accessor<string | null>
  setActiveThreadId: (id: string | null) => void
  editingSession: Accessor<Session | null>
  setEditingSession: (session: Session | null) => void
  sessions: Accessor<Session[]>
  isPending: boolean
  isLoading: boolean
  isFetching: boolean
  createThread: (params: CreateSessionParams) => Promise<Session>
  updateThread: (
    sessionId: string,
    params: UpdateSessionParams
  ) => Promise<void>
  deleteThread: (sessionId: string) => Promise<void>
}

const ThreadContext = createContext<ThreadContextType>()

export function ThreadProvider(props: { children: JSX.Element }) {
  const [activeThreadId, setActiveThreadIdSignal] = createSignal<string | null>(
    null
  )
  const [editingSession, setEditingSession] = createSignal<Session | null>(null)
  const queryClient = useQueryClient()
  const { user } = useAuth()

  const sessionsQuery = useDittoQuery({
    queryKey: "sessions",
    url: (userId) => `/api/v3/users/${userId}/sessions?status=active&limit=50`,
    schema: SessionListSchema,
  })

  const setActiveThreadId = (id: string | null) => {
    setActiveThreadIdSignal(id)
    // Invalidate conversation cache so it reloads with new session filter
    const uid = user()?.uid
    if (uid) {
      queryClient.invalidateQueries({ queryKey: ["conversations", uid] })
    }
  }

  const createThread = async (
    params: CreateSessionParams
  ): Promise<Session> => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    const res = await fetchWithDittoHeaders(
      `${BASE_URL}/api/v3/users/${uid}/sessions`,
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
    await fetchWithDittoHeaders(
      `${BASE_URL}/api/v3/users/${uid}/sessions/${sessionId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      }
    )
    queryClient.invalidateQueries({ queryKey: ["sessions"] })
  }

  const deleteThread = async (sessionId: string): Promise<void> => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    await fetchWithDittoHeaders(
      `${BASE_URL}/api/v3/users/${uid}/sessions/${sessionId}`,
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
        sessions: () =>
          sessionsQuery.isPending ? [] : (sessionsQuery.data?.items ?? []),
        get isPending() {
          return sessionsQuery.isPending
        },
        get isLoading() {
          return sessionsQuery.isLoading
        },
        get isFetching() {
          return sessionsQuery.isFetching
        },
        createThread,
        updateThread,
        deleteThread,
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
