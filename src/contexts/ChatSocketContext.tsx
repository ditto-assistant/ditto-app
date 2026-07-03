/**
 * App-session owner of the realtime chat socket (src/api/chatSocket.ts).
 *
 * Responsibilities:
 * - ONE ChatSocketClient per authenticated app session (created on login,
 *   closed on logout / uid swap). Reconnect/backoff/resume live inside the
 *   client (modeled on the LiveModeContext reconnect precedent) — this layer
 *   only wires lifecycle, topics, and cache invalidation.
 * - Keeps the topic set aligned with the app's focus: always the user's own
 *   topic, plus the ACTIVE thread's topic derived from the active graph's
 *   kg namespace owner + active thread id.
 * - Bridges server events to solid-query INVALIDATIONS ONLY (no cache writes
 *   this wave — the chat scroll surface anchors on cached pages, so refetch
 *   is the safe refresh primitive). Mapping logic is pure and lives in
 *   src/lib/chatSocketBridge.ts; invalidation is suppressed while this device
 *   has its own optimistic pending pair in flight.
 *
 * In simulator builds createChatSocketClient returns the no-network stub, and
 * the ws-session endpoint is mocked in src/simulator/mockFetchDittoAPI.ts, so
 * mounting this provider in SimulatorEntry is inert.
 */

import { useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createContext,
  createEffect,
  createSignal,
  type JSX,
  onCleanup,
  useContext,
} from "solid-js"
import {
  type ChatSocketClient,
  type ChatSocketStatus,
  createChatSocketClient,
  userTopic,
} from "@/api/chatSocket"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useThreads } from "@/hooks/useThreads"
import {
  activeThreadChatTopic,
  chatEventInvalidations,
  MAIN_SESSION_ID,
} from "@/lib/chatSocketBridge"

interface ChatSocketContextValue {
  /** Live connection status (idle when signed out). */
  status: Accessor<ChatSocketStatus>
  /** The session's socket client, or null when signed out. */
  client: Accessor<ChatSocketClient | null>
}

const ChatSocketContext = createContext<ChatSocketContextValue | undefined>(
  undefined
)

export function useChatSocket(): ChatSocketContextValue {
  const context = useContext(ChatSocketContext)
  if (!context) {
    throw new Error("useChatSocket must be used within a ChatSocketProvider")
  }
  return context
}

interface ChatSocketProviderProps {
  children: JSX.Element
}

export function ChatSocketProvider(props: ChatSocketProviderProps) {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const activeKgID = useActiveGraphKgID()
  const { activeThreadId } = useThreads()
  const conversation = useConversationHistory()

  const [status, setStatus] = createSignal<ChatSocketStatus>("idle")
  const [client, setClient] = createSignal<ChatSocketClient | null>(null)

  // Lifecycle state lives OUTSIDE signals so the create/teardown effect does
  // not track its own writes (reading client() there would re-trigger it).
  let currentClient: ChatSocketClient | null = null
  let currentUid = ""
  let currentThreadTopic = ""
  let disposeStatus: (() => void) | null = null
  let disposeEvents: (() => void) | null = null

  function teardownClient() {
    disposeStatus?.()
    disposeStatus = null
    disposeEvents?.()
    disposeEvents = null
    currentThreadTopic = ""
    const closing = currentClient
    currentClient = null
    setClient(null)
    closing?.close()
    setStatus("idle")
  }

  // ONE socket per authed app session: create on sign-in, close on sign-out.
  // Keyed on the uid VALUE (not the user object identity) so auth-token
  // refreshes that re-emit the same user never churn the connection.
  createEffect(() => {
    const uid = auth.user()?.uid ?? ""
    if (uid === currentUid) return
    currentUid = uid
    teardownClient()
    if (!uid) return

    const next = createChatSocketClient({ userID: uid })
    disposeStatus = next.onStatus(setStatus)
    disposeEvents = next.onEvent((event) => {
      // Socket callbacks run outside any reactive scope; these reads are
      // point-in-time snapshots, not subscriptions.
      const queryKeys = chatEventInvalidations(event, {
        selfUid: uid,
        kgID: activeKgID(),
        sessionId: activeThreadId() ?? MAIN_SESSION_ID,
        hasActivePendingMessage: conversation.hasActivePendingMessage(),
      })
      for (const queryKey of queryKeys) {
        queryClient.invalidateQueries({ queryKey })
      }
    })
    next.subscribe(userTopic(uid))
    next.connect()
    currentClient = next
    setClient(next)
  })

  // Keep the active thread's topic subscribed. Topic derivation: the thread
  // namespace owner comes from the active graph's kg_id (app_<id>_<uid> /
  // user_memories_<uid> → owner uid, else self); thread id defaults to
  // "main". Re-subscribes on graph/thread switches; unsubscribe is local
  // bookkeeping in the client (no server frame), so churn here is cheap.
  createEffect(() => {
    const activeClient = client()
    const uid = auth.user()?.uid ?? ""
    if (!activeClient || !uid) return
    const topic = activeThreadChatTopic(activeKgID(), uid, activeThreadId())
    if (topic === currentThreadTopic) return
    if (currentThreadTopic) activeClient.unsubscribe(currentThreadTopic)
    currentThreadTopic = topic
    activeClient.subscribe(topic)
  })

  onCleanup(() => {
    currentUid = ""
    teardownClient()
  })

  return (
    <ChatSocketContext.Provider value={{ status, client }}>
      {props.children}
    </ChatSocketContext.Provider>
  )
}
