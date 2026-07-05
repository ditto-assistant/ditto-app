/**
 * App-session owner of the realtime chat socket (src/api/chatSocket.ts).
 *
 * Responsibilities:
 * - ONE ChatSocketClient per authenticated app session (created on login,
 *   closed on logout / uid swap). Reconnect/backoff/resume live inside the
 *   client (modeled on the LiveModeContext reconnect precedent) — this layer
 *   only wires lifecycle, topics, and cache invalidation. It also supplies the
 *   client's per-stream resume cursors (Wave 4): getResumeCursors reads the
 *   conversation store's in-flight (threadID, streamID, lastSeq) set so every
 *   (re)connect replays the tail of any live stream, and a cold load resumes from
 *   sessionStorage-seeded cursors. A server `resume.miss` (stream evicted) clears
 *   the live slot and rehydrates that thread's durable pair via REST.
 * - Keeps the topic set aligned with the app's focus: always the user's own
 *   topic AND the unified per-user stream fan-out ("userstream:<uid>", Wave 3 —
 *   every stream frame the user may see, across all threads/graphs), plus the
 *   ACTIVE thread's topic derived from the active graph's kg namespace owner +
 *   active thread id. The active-thread topic is redundant with userstream for
 *   stream frames (kept belt-and-suspenders; dupes are deduped by seq) but still
 *   carries this thread's queue/prompt.status frames.
 * - Bridges server events to solid-query via three tiers (mapping logic is pure
 *   in src/lib/chatSocketBridge.ts): (1) queue snapshots WRITE the per-agent
 *   ["chatQueue", agentID] cache, wrapped in chat-scroll capture/restore; (2)
 *   stream frames drive a per-thread PLAN — suppress echoes of this device's own
 *   in-flight turn, ingest EVERY other thread's frames into that thread's own
 *   per-session streaming buffer (routed by the frame's threadID, deduped by
 *   streamID+seq) so background threads stay caught up off screen while the
 *   active thread renders its buffer live, rehydrate a stream's feed on its
 *   terminal frame; (3) everything else falls back to INVALIDATION (the safe
 *   refresh primitive for the scroll-anchored feed), suppressed while this
 *   device has its own optimistic pending pair in flight.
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
import { toast } from "sonner-solid"
import {
  type ChatSocketClient,
  type ChatSocketEvent,
  type ChatSocketStatus,
  createChatSocketClient,
  isLocallyStreaming,
  parseThreadTopic,
  publishChatSocketConnected,
  userStreamTopic,
  userTopic,
} from "@/api/chatSocket"
import { streamFrameToStreamEvent } from "@/api/LLM"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useThreads } from "@/hooks/useThreads"
import {
  captureChatScrollState,
  restoreReaderScrollAfterLayout,
} from "@/lib/chat-scroll"
import {
  activeThreadChatTopic,
  agentIDForEvent,
  chatEventInvalidations,
  chatQueueKey,
  type ChatQueueState,
  dropQueueRowForFinishedStream,
  MAIN_SESSION_ID,
  planQueueMessage,
  planQueueSnapshot,
  planStreamEvent,
  type QueueSnapshotPatch,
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

  // Write a batch of per-agent queue patches, wrapped in the chat-scroll
  // capture/restore so a panel reflow never steals a mid-history reader's spot.
  function applyQueuePatches(patches: QueueSnapshotPatch[]) {
    const scrollSnapshot = captureChatScrollState()
    for (const patch of patches) {
      queryClient.setQueryData<ChatQueueState>(
        chatQueueKey(patch.agentID),
        (old) => patch.apply(old)
      )
    }
    restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 2 })
  }

  // Trailing-coalesced invalidation of the sessions LIST. A completing queued
  // turn bumps its thread's updatedAt (reorders the list), but a burst of
  // terminals — N queued turns finishing back-to-back — would otherwise fire one
  // sessions refetch per terminal (the refetch storm the user saw, which also
  // churned the app shell into a remount loop). Collapse a burst into a single
  // per-graph invalidation ~1.5s after the FIRST terminal so ordering still
  // refreshes without the flood. Keyed by kg_id (prefix-matches the query's
  // ["sessions", kgID, uid] key), NOT the broad ["sessions"] prefix.
  let sessionsInvalidateTimer: ReturnType<typeof setTimeout> | null = null
  const pendingSessionsKgIDs = new Set<string>()
  function scheduleSessionsInvalidation(kgID: string) {
    pendingSessionsKgIDs.add(kgID)
    if (sessionsInvalidateTimer !== null) return
    sessionsInvalidateTimer = setTimeout(() => {
      sessionsInvalidateTimer = null
      const kgIDs = [...pendingSessionsKgIDs]
      pendingSessionsKgIDs.clear()
      for (const kg of kgIDs) {
        queryClient.invalidateQueries({ queryKey: ["sessions", kg] })
      }
    }, 1500)
  }

  // Trailing-coalesced, SCROLL-ANCHORED refetch of finished remote turns' feeds.
  // A dequeued queued turn finishes with a rehydrate that refetches its durable
  // user+assistant pair into the feed. A burst of queued turns finishing
  // back-to-back would otherwise fire one full-conversation refetch PER terminal,
  // none scroll-anchored → the mid-history reader's spot jumps and rows reorder
  // until everything settles. Collect the affected sessions and refetch them in
  // ONE batch after the burst settles, wrapped in the SAME chat-scroll
  // capture/restore as applyQueuePatches so the reflow never steals a reader's
  // spot. Debounced SHORTER than the sessions-LIST coalesce (1.5s): this refetch
  // brings the just-finished reply's durable rows into view (the user is waiting
  // on it), whereas thread-list REORDERING can wait.
  const CONVERSATION_INVALIDATE_DEBOUNCE_MS = 250
  let conversationInvalidateTimer: ReturnType<typeof setTimeout> | null = null
  const pendingConversationSessionIDs = new Set<string>()
  function scheduleConversationInvalidation(sessionId: string) {
    pendingConversationSessionIDs.add(sessionId)
    if (conversationInvalidateTimer !== null) return
    conversationInvalidateTimer = setTimeout(() => {
      conversationInvalidateTimer = null
      const sessionIDs = [...pendingConversationSessionIDs]
      pendingConversationSessionIDs.clear()
      const scrollSnapshot = captureChatScrollState()
      for (const sid of sessionIDs) {
        conversation.invalidateConversation(sid)
      }
      restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 2 })
    }, CONVERSATION_INVALIDATE_DEBOUNCE_MS)
  }

  // Shared terminal bookkeeping for a finished stream (both the happy `finalize`
  // and the failed `rehydrate` paths run it). A dequeued queued turn completes
  // over the STREAM (stream.done/error), not a terminal `message` frame, so
  // nothing else drops its ["chatQueue"] row and it would linger — remove +
  // tombstone it by the finished turn's streamID/clientMessageID, wrapped in the
  // chat-scroll capture/restore (like applyQueuePatches) so the panel reflow
  // never steals a reader's spot. Then refresh thread-list ordering (a completed
  // stream bumps updatedAt), SCOPED to the active graph and COALESCED so a burst
  // of queued-turn terminals triggers at most one sessions refetch.
  function dropFinishedQueueRowAndRefreshList(
    event: ChatSocketEvent,
    sessionId: string
  ) {
    // agentID falls back to the resolved session id (agent chat keys the queue
    // by the agent/thread id).
    const agentID = agentIDForEvent(event) || sessionId
    if (agentID) {
      const scrollSnapshot = captureChatScrollState()
      queryClient.setQueryData<ChatQueueState>(chatQueueKey(agentID), (old) =>
        old ? dropQueueRowForFinishedStream(old, event) : old
      )
      restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 2 })
    }
    scheduleSessionsInvalidation(activeKgID())
  }

  // Surface a server `error` frame. Prefer the human-readable `error` string,
  // falling back to a payload message, then a generic line.
  function surfaceChatError(event: ChatSocketEvent) {
    const fromData =
      event.data && typeof event.data === "object" && !Array.isArray(event.data)
        ? (event.data as Record<string, unknown>).message
        : undefined
    const message =
      event.error ||
      (typeof fromData === "string" ? fromData : "") ||
      "Something went wrong with the chat connection."
    toast.error(message)
  }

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
    publishChatSocketConnected(false)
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

    const next = createChatSocketClient({
      userID: uid,
      // Wave 4: on every (re)connect the client re-sends its subscription set and
      // then a `resume` verb per in-flight stream cursor. The cursors come from
      // the conversation store's dedupe map (live in-flight streams), seeded on a
      // cold load from sessionStorage so a mid-stream refresh resumes too.
      getResumeCursors: () => conversation.inFlightStreamCursors(),
    })
    disposeStatus = next.onStatus((nextStatus) => {
      setStatus(nextStatus)
      // Mirror open/closed health to the module-level signal so background
      // pollers can back off while the socket delivers realtime updates.
      publishChatSocketConnected(nextStatus === "open")
    })
    disposeEvents = next.onEvent((event) => {
      // Socket callbacks run outside any reactive scope; these reads are
      // point-in-time snapshots, not subscriptions.

      // A turn the local composer is streaming itself (streamAppChatOverSocket)
      // owns its OWN render, error surfacing, and queue presentation — skip all
      // of its echoes here so it is handled by exactly one consumer (this
      // replaces the old session-keyed `isLocalSessionStreaming` suppress).
      if (isLocallyStreaming(event.clientMessageID)) return

      // 0. Error frames → surface the failure. Enqueue/update rejections for a
      // specific clientMessageID are also observed by the composer's own ack
      // listener (which rejects its pending promise); this toast covers the
      // rest and gives a visible signal even when nothing is awaiting.
      if (event.type === "error") {
        surfaceChatError(event)
        return
      }

      // 0b. resume.miss → the stream we asked to resume is unknown/evicted on the
      // server (its ring frames are gone). Drop any live slot we were rendering
      // for that thread and rehydrate the durable pair from REST — no crash, no
      // dangling half-stream. Mirrors the terminal-frame rehydrate path.
      if (event.type === "resume.miss") {
        const sessionId =
          event.threadID ||
          (event.topic ? parseThreadTopic(event.topic)?.threadID : "") ||
          MAIN_SESSION_ID
        conversation.clearRemoteStream(sessionId)
        conversation.invalidateConversation(sessionId)
        return
      }

      // 1. Queue writes → patch the per-agent ["chatQueue", agentID] cache that
      // the queued-messages panel + sidebar read. Cache writes are wrapped in
      // the chat-scroll capture/restore so a panel-driven reflow never steals a
      // mid-history reader's position.
      //  - queue.*.snapshot frames REPLACE the queue (authoritative) → return.
      //  - a live `message` frame UPSERTS/REMOVES a single row; a terminal one
      //    also finalizes the feed, so it must fall through to invalidation.
      const snapshotPatches = planQueueSnapshot(event)
      if (snapshotPatches) {
        applyQueuePatches(snapshotPatches)
        return
      }

      const messagePatches = planQueueMessage(event)
      if (messagePatches) {
        applyQueuePatches(messagePatches)
      }

      // 2. Stream frames → per-thread streaming store. Render EVERY non-locally
      // owned turn from WS via the shared applyStreamEvent dispatch (queued
      // dequeues, other devices); rehydrate the feed on the terminal frame.
      const streamPlan = planStreamEvent(event)
      if (streamPlan.kind === "apply") {
        // Pass the frame's ordering metadata so the store dedupes by (thread,
        // streamID) seq — the SAME stream frame is delivered on BOTH the
        // userstream fan-out and the active-thread topic (we keep both
        // subscriptions), and reconnect replay can resend it too.
        conversation.ingestRemoteStreamEvent(
          streamPlan.sessionId,
          streamFrameToStreamEvent(streamPlan.event),
          {
            streamID: streamPlan.event.streamID,
            seq: streamPlan.event.seq,
          }
        )
        return
      }
      if (streamPlan.kind === "finalize") {
        // HAPPY-path terminal (stream.done): finalize the streamed slot IN PLACE
        // keyed by the durable pair id — no clearRemoteStream (which would remove
        // the finished bubble) and no full-feed refetch on the happy path (which
        // would re-insert + reorder). The streamed content IS the durable
        // content; it just becomes a durable feed row keyed by pairID.
        const result = conversation.finalizeRemoteStream(
          streamPlan.sessionId,
          streamPlan.pairID
        )
        if (result === "miss") {
          // No live slot / no resolvable pair id → legacy rehydrate: clear the
          // slot and refetch the durable pair (coalesced + scroll-anchored).
          conversation.clearRemoteStream(streamPlan.sessionId)
          scheduleConversationInvalidation(streamPlan.sessionId)
        } else if (result === "finalized-partial") {
          // The assistant was finalized in place keyed by the pair id, but this
          // remote turn's USER input isn't local. Reconcile it with a NON-
          // destructive scoped refetch: the pairID row already exists, so the
          // server row merges IN PLACE (no remove→reappear, no reorder).
          scheduleConversationInvalidation(streamPlan.sessionId)
        }
        // result === "finalized": a self-authored whole pair — nothing to refetch.
        dropFinishedQueueRowAndRefreshList(event, streamPlan.sessionId)
        return
      }

      if (streamPlan.kind === "rehydrate") {
        // FAILED terminal (stream.error): clear any live slot we were rendering
        // for this session so the refetched durable rows replace the stream with
        // no ghost/dupe (no-op for a background session that never had a live
        // slot), then reconcile with a COALESCED, scroll-anchored refetch.
        conversation.clearRemoteStream(streamPlan.sessionId)
        scheduleConversationInvalidation(streamPlan.sessionId)
        dropFinishedQueueRowAndRefreshList(event, streamPlan.sessionId)
        return
      }

      // 3. Fallback: invalidation bridge for events without a dedicated reducer
      // (finalized `message`, prompt.status, sync.required).
      const queryKeys = chatEventInvalidations(event, {
        selfUid: uid,
        kgID: activeKgID(),
        sessionId: activeThreadId() ?? MAIN_SESSION_ID,
        hasActivePendingMessage: conversation.hasActivePendingMessage(),
      })
      for (const queryKey of queryKeys) {
        // The conversation FEED key is targeted to the one affected thread —
        // invalidate it immediately. The sessions LIST key is coalesced: a
        // queued-turn burst finalizes many messages back-to-back and each would
        // otherwise fire its own sessions refetch (the storm).
        if (Array.isArray(queryKey) && queryKey[0] === "sessions") {
          scheduleSessionsInvalidation(String(queryKey[1] ?? ""))
        } else {
          queryClient.invalidateQueries({ queryKey })
        }
      }
    })
    next.subscribe(userTopic(uid))
    // Wave 3: subscribe ONCE, for the whole session, to the unified per-user
    // stream fan-out. The server publishes every stream frame the user may see
    // (all their threads, across graphs/companies) here, so background threads
    // stay caught up even while off screen — the payoff being that sending to N
    // agents streams all N live in their own threads, and switching to any of
    // them shows it mid-stream from its already-filled buffer. Kept alongside
    // the per-user queue topic and the active-thread topic (below); duplicate
    // stream frames are deduped by (thread, streamID) seq in the store.
    next.subscribe(userStreamTopic(uid))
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
    const threadId = activeThreadId()
    // A background ["sessions"] refetch (see scheduleSessionsInvalidation) can
    // momentarily flip activeThreadId() to null before it resettles on the real
    // thread. Recomputing the topic then yields the "main" fallback topic
    // (activeThreadChatTopic maps null → MAIN_SESSION_ID) and CHURNS
    // currentThreadTopic thread:<t> → thread:main → thread:<t>. The first hop can
    // introduce a genuinely-new "main" topic mid-stream, whose subscribe frame
    // re-requests replay of the just-finished turn. Ignore a transient-null read
    // ONCE we already hold a thread topic — the very first effect run (mount,
    // currentThreadTopic still "") still establishes the default "main" topic, so
    // the main thread's queue/prompt.status frames flow; genuine switches to a
    // real thread (non-null id) keep working.
    if (threadId == null && currentThreadTopic) return
    const topic = activeThreadChatTopic(activeKgID(), uid, threadId)
    if (topic === currentThreadTopic) return
    if (currentThreadTopic) activeClient.unsubscribe(currentThreadTopic)
    currentThreadTopic = topic
    activeClient.subscribe(topic)
  })

  onCleanup(() => {
    currentUid = ""
    if (sessionsInvalidateTimer !== null) {
      clearTimeout(sessionsInvalidateTimer)
      sessionsInvalidateTimer = null
    }
    if (conversationInvalidateTimer !== null) {
      clearTimeout(conversationInvalidateTimer)
      conversationInvalidateTimer = null
    }
    teardownClient()
  })

  return (
    <ChatSocketContext.Provider value={{ status, client }}>
      {props.children}
    </ChatSocketContext.Provider>
  )
}
