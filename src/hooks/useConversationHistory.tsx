import {
  InfiniteData,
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
import { createStore, produce } from "solid-js/store"
import { z } from "zod"
import { ContentV2 } from "@/api/getMemories"
import {
  applyStreamEvent,
  cancelPrompt,
  type PromptV2Content,
  type StreamEvent,
  type StreamEventCallbacks,
  ToolCallInfo,
} from "@/api/LLM"
import { Memory, MemorySchema } from "@/api/memories"
import { androidExplicitContentSafetyFromPayload } from "@/lib/androidModeration"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  captureChatScrollState,
  restoreChatScrollState,
  restoreReaderScrollAfterLayout,
} from "@/lib/chat-scroll"
import {
  finalizePendingPairOutput,
  insertPendingPair,
  mapPendingPairInput,
  removeMemoryFromAllPages,
  removePendingPairFromFirstPage,
  swapPendingPairId,
} from "@/lib/conversationCacheUpdates"
import {
  type MemoryUpdatedEventDetail,
  onMemoryUpdated,
} from "@/lib/memoryEvents"
import {
  clearPersistedStreamResume,
  readPersistedStreamResume,
  type StreamResumeMarker,
  writePersistedStreamResume,
} from "@/lib/streamResume"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "./useThreads"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"

// Zod schema for conversation list response
// Note: nextCursor uses omitempty in Go, so it's omitted when empty (no more pages)
export const ConversationResponseSchema = z.object({
  items: z.array(MemorySchema),
  nextCursor: z.string().optional().default(""),
})
type ConversationResponse = z.infer<typeof ConversationResponseSchema>

// Query key factory for consistent cache keys. The active-graph kgID is part of
// the key so switching workspaces re-keys and refetches the conversation feed
// scoped to that graph (and never shows another graph's cached feed). EVERY call
// site below must pass the same kgID, or setQueryData writes won't match the live
// query's reads.
const conversationKeys = {
  list: (uid: string, kgID: string, sessionId: string) =>
    ["conversations", uid, kgID, sessionId] as const,
} as const

// Data needed to restore user input when stopping a stream
interface RollbackData {
  messageText: string
  images: Array<string | File>
  documents: File[]
  audios: File[]
}

type InfiniteQueryResult = ReturnType<
  typeof useInfiniteQuery<ConversationResponse>
>

interface ToolCallProgressData {
  id?: string
  name?: string
  arguments?: string
}

// Per-session streaming slot. Mirrors the fields the previous single-session
// store held (minus rollbackData, which is now top-level — see streamingStore).
interface SessionStreamState {
  pendingMessageId: string | null // temp ID of message in cache
  pendingSessionId: string | null
  pendingInput: PromptV2Content[]
  output: ContentV2[]
  pendingModerationText: string
  approvedModerationText: string
  generatedImagePartial?: string
  /**
   * Durable pair id carried by this turn's `pair.created` frame. Captured for a
   * REMOTE slot (empty pendingInput) so its terminal frame can finalize the
   * streamed content IN PLACE — keyed by this id — instead of clearing the live
   * slot and refetching (the remove→reappear + reorder flicker).
   */
  pairID?: string
}

// Streaming assistant state - only the assistant response is streaming,
// the user message is already in the cache
export interface StreamingAssistant {
  pendingMessageId: string // temp ID of message in cache
  output: ContentV2[]
  pendingModerationText?: string
  generatedImagePartial?: string
  /** Live streaming args by tool call ID — signal-backed for guaranteed reactivity */
  streamingArgs: Accessor<Map<string, string>>
}

interface ConversationContextType {
  messages: Accessor<Memory[]>
  streamingAssistant: Accessor<StreamingAssistant | null>
  /**
   * True while THIS device has an optimistic pending pair in the ACTIVE
   * thread (streaming or awaiting finalize). External refresh triggers (chat
   * socket bridge, focus refetch) must stay suppressed while this is true —
   * a refetch would serve server data without the optimistic pair.
   */
  hasActivePendingMessage: Accessor<boolean>
  /** First load with no cached data, actively fetching */
  isLoading: Accessor<boolean>
  /** Currently fetching the next page of older messages */
  isFetchingNextPage: Accessor<boolean>
  /** Has more pages to load (cached or from server) */
  hasNextPage: Accessor<boolean>
  /** Has cached pages not yet revealed (progressive reveal) */
  hasUnrevealedPages: Accessor<boolean>
  fetchNextPage: () => void
  refetch: InfiniteQueryResult["refetch"]
  setRollbackData: (data: RollbackData | null) => void
  addOptimisticMessage: (
    input: PromptV2Content[],
    sessionId?: string | null
  ) => string
  updateOptimisticResponse: (responseChunk: string) => void
  addPendingModerationResponse: (responseChunk: string) => void
  approvePendingModerationResponse: (responseChunk: string) => void
  revealPendingModerationResponse: (responseText: string) => void
  flagOptimisticInputForAndroidModeration: (payload: unknown) => void
  finalizeOptimisticMessage: (finalizedPairId: string) => void
  rollbackOptimisticMessage: () => RollbackData | null
  setImagePartial: (toolCallId: string, index: number, b64: string) => void
  setImageCompleted: (
    toolCallId: string,
    url: string,
    title: string,
    metadata?: Record<string, unknown>
  ) => void
  addToolCalls: (toolCalls: ToolCallInfo[]) => void
  addToolCallProgress: (toolCallData: ToolCallProgressData) => void
  addToolCallCompleted: (id: string, name: string) => void
  addToolResult: (toolResult: { id: string; output: string }) => void
  addReasoningContent: (reasoningContent: string) => void
  setReasoningComplete: () => void
  addSeedMemories: (seedMemories: {
    memories: Array<{
      pairID: string
      parent?: string
      preview?: string
      timestamp?: string
      cosineSim?: number
      recencyScore?: number
      frequencyScore?: number
      compositeScore?: number
      reranked?: boolean
      crossEncoderScore?: number
      rankBefore?: number
      rankAfter?: number
    }>
    retrieval?: {
      w1Similarity: number
      w2Recency: number
      w3Frequency: number
      predictedIntent: string
      reranked?: boolean
    }
  }) => void
  cancelPrompt: () => Promise<boolean>
  /** True when the given resolved session id ("main") has an in-flight pair
   *  (local SSE OR remote WS stream). Drives "agent is streaming" UI. */
  isSessionStreaming: (sessionId: string) => boolean
  /**
   * Finalize a queued turn that streamed on a session the user is NOT viewing:
   * drop the optimistic slot and refetch that feed (no scroll anchor to keep).
   */
  completeOptimisticMessageWithoutPair: (sessionId: string) => void
  /**
   * Begin live rendering a REMOTE (socket-driven) stream on the given session:
   * reset that session's streaming slot and refetch the feed once so the
   * worker-persisted user row appears above the streaming assistant.
   */
  startRemoteStream: (sessionId: string) => void
  /**
   * Ingest one WS stream frame for a session that this device is NOT rendering
   * itself (a queued/dequeued turn, or another device's turn). Opens the slot on
   * stream.start and drives applyStreamEvent for every semantic render frame, so
   * remote turns render richly through the SAME dispatch as local ones.
   *
   * `frameMeta` carries the Wave 3 unified-stream ordering fields: `streamID`
   * (stable per turn) + `seq` (monotonic from 1). When present, frames are
   * deduped per (threadID, streamID) — any `seq <= lastSeq` already applied is
   * dropped — which makes it safe for the SAME frame to arrive on both the
   * userstream fan-out and the active-thread topic. Omitted (pre-Wave-3 /
   * tests) → no dedupe, frames apply in arrival order.
   */
  ingestRemoteStreamEvent: (
    sessionId: string,
    event: StreamEvent,
    frameMeta?: { streamID?: string; seq?: number }
  ) => void
  /** Drop a session's remote streaming slot (on its terminal frame). */
  clearRemoteStream: (sessionId: string) => void
  /**
   * Snapshot of every in-flight (threadID, streamID) with its highest applied
   * seq — the resume cursors (Wave 4). The ChatSocket bridge sends one `resume`
   * verb per cursor on each (re)connect; a cold load seeds these from
   * sessionStorage so a mid-stream refresh resumes instead of restarting. A
   * cursor is present only while its stream is in-flight (dropped on the terminal
   * frame via clearRemoteStream, and on account switch).
   */
  inFlightStreamCursors: () => StreamResumeMarker[]
  /**
   * Finalize a REMOTE (socket-driven) stream IN PLACE on its `stream.done`
   * frame: convert the live streaming slot into a DURABLE feed row keyed by the
   * server pair id — no clear-then-refetch gap, so the finished bubble never
   * disappears and keeps its position. `pairID` comes from the done frame; it
   * falls back to the id captured from this turn's `pair.created`. Returns:
   *  - "finalized"         — a self-authored pair (user input local) was written
   *    whole; the caller needs NO refetch.
   *  - "finalized-partial" — the streamed assistant was written in place keyed by
   *    the pair id, but this turn's user input isn't local; the caller reconciles
   *    it with a NON-destructive scoped refetch (merges the server row IN PLACE).
   *  - "miss"              — no live slot or no resolvable pair id; the caller
   *    falls back to clearRemoteStream + refetch (the legacy rehydrate).
   */
  finalizeRemoteStream: (
    sessionId: string,
    pairID?: string
  ) => "finalized" | "finalized-partial" | "miss"
  /** Refetch a single conversation feed by resolved session id. */
  invalidateConversation: (sessionId: string) => void
  /** Refetch every conversation feed (all users/graphs/sessions). */
  invalidateAllConversations: () => void
}

const isFinalImageResultContent = (content: string | undefined) =>
  !!content && !content.startsWith("data:")

const parseMetadataRecord = (value: string | undefined) => {
  if (!value) return {}
  try {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Plain-text tool outputs have no structured metadata.
  }
  return {}
}

const mergeImageResultMetadata = (
  existingOutput: string | undefined,
  title: string,
  metadata: Record<string, unknown> = {}
) => {
  const existing = parseMetadataRecord(existingOutput)
  const merged = { ...existing, ...metadata }
  merged.title = title || String(merged.title ?? "Image")
  return merged
}

const removeLeadingRunes = (text: string, runeCount: number) => {
  if (runeCount <= 0) return text
  return Array.from(text).slice(runeCount).join("")
}

const takeLeadingRunes = (text: string, runeCount: number) => {
  if (runeCount <= 0 || !text) return { taken: "", remaining: text }
  const runes = Array.from(text)
  return {
    taken: runes.slice(0, runeCount).join(""),
    remaining: runes.slice(runeCount).join(""),
  }
}

const textRuneCount = (text: string) => Array.from(text).length

const ANDROID_MODERATION_REVEAL_RUNES = 16
const ANDROID_MODERATION_REVEAL_INTERVAL_MS = 45

const appendTextOutput = (output: ContentV2[], text: string) => {
  if (!text) return

  if (output.length === 0) {
    output.push({ type: "text" as const, content: text })
    return
  }

  const lastItem = output[output.length - 1]
  if (lastItem?.type === "text") {
    lastItem.content += text
    return
  }

  output.push({ type: "text" as const, content: text })
}

const ConversationContext = createContext<ConversationContextType | null>(null)

export function ConversationProvider(props: { children: JSX.Element }) {
  const { user, accountScopedStateVersion } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const queryClient = useQueryClient()
  const { activeThreadId, touchSession } = useThreads()
  const getConversationSessionId = (sessionId?: string | null) =>
    sessionId ?? "main"
  const currentConversationSessionId = () => activeThreadId() ?? "main"
  const currentConversationScopeKey = () =>
    [
      accountScopedStateVersion(),
      user()?.uid ?? "",
      activeKgID(),
      currentConversationSessionId(),
    ].join(":")

  // Per-session streaming state - tracks only the streaming output; the user
  // message is already in the query cache. The store is a map keyed by the
  // RESOLVED session id ("main" for the default thread) so that N sessions can
  // hold an in-flight optimistic pair at once (background streams once the
  // switch-mid-stream nav lock is removed). With a single active session it
  // holds exactly one entry and behaves byte-identically to the previous
  // single-session store.
  const [streamingStore, setStreamingStore] = createStore<{
    bySession: Record<string, SessionStreamState>
    // rollbackData is NOT per-session: it is the local composer's restore
    // payload, set the moment Send is pressed (BEFORE any optimistic pair
    // exists) and only one local send is initiated at a time. Keeping it
    // top-level preserves that ordering.
    rollbackData: RollbackData | null
  }>({
    bySession: {},
    rollbackData: null,
  })

  // Per-turn frame dedupe cursor: threadID → (streamID → lastSeq applied). Wave
  // 3 fans every stream frame out on the userstream topic AND (belt-and-
  // suspenders) redelivers the active thread's frames on its thread topic, so a
  // frame can arrive twice; applying strictly-increasing seq per (thread,
  // streamID) drops the duplicate/replayed ones. Plain map (not a store): pure
  // bookkeeping, never rendered. Also the substrate for Wave 4 resume — the
  // lastSeq per (thread, streamID) is exactly the resume cursor. Entries are
  // dropped when a thread's stream clears, and on account switch.
  const lastSeqByThread = new Map<string, Map<string, number>>()

  // Wave 4 refresh resume: seed the dedupe/resume cursors from any markers a
  // prior page persisted to sessionStorage. This is a GUARDED read (see
  // streamResume.ts — every read is try/catch'd and shape-validated, dropping
  // silently on any version/shape mismatch) so a stale or poisoned blob can never
  // brick startup or resurrect a ghost stream. The seeded lastSeq is what we tell
  // the server to resume PAST — it re-sends Seq > lastSeq (or resume.miss, which
  // rehydrates), so we don't render token content from before the refresh; the
  // terminal frame pulls the durable pair. Entries clear on terminal/account swap.
  for (const marker of readPersistedStreamResume()) {
    let perStream = lastSeqByThread.get(marker.threadID)
    if (!perStream) {
      perStream = new Map()
      lastSeqByThread.set(marker.threadID, perStream)
    }
    perStream.set(marker.streamID, marker.lastSeq)
  }

  // Collect the current in-flight resume cursors from the dedupe map. One entry
  // per (threadID, streamID) that has applied at least one seq'd frame.
  const collectInFlightStreamCursors = (): StreamResumeMarker[] => {
    const cursors: StreamResumeMarker[] = []
    for (const [threadID, perStream] of lastSeqByThread) {
      for (const [streamID, lastSeq] of perStream) {
        if (lastSeq > 0) cursors.push({ threadID, streamID, lastSeq })
      }
    }
    return cursors
  }

  // Light-debounce the sessionStorage write: persistence rides on each admitted
  // frame, but we never want to serialize on every token synchronously. A single
  // trailing write ~500ms after activity captures the latest cursor. NEVER writes
  // token content — only { threadID -> { streamID, lastSeq } }.
  const STREAM_RESUME_PERSIST_MS = 500
  let persistResumeTimer: ReturnType<typeof setTimeout> | undefined
  const persistStreamResumeSoon = () => {
    if (persistResumeTimer) return
    persistResumeTimer = setTimeout(() => {
      persistResumeTimer = undefined
      writePersistedStreamResume(collectInFlightStreamCursors())
    }, STREAM_RESUME_PERSIST_MS)
  }
  const flushStreamResumePersist = () => {
    if (persistResumeTimer) {
      clearTimeout(persistResumeTimer)
      persistResumeTimer = undefined
    }
    writePersistedStreamResume(collectInFlightStreamCursors())
  }
  onCleanup(() => {
    if (persistResumeTimer) clearTimeout(persistResumeTimer)
  })

  // The session whose stream the single-argument mutators
  // (updateOptimisticResponse, addToolCall*, moderation, finalize, …) target.
  // The socket/SSE driver produces events for one active stream at a time under
  // the current nav lock; addOptimisticMessage points this at the session it
  // created. Background-session completion uses the explicit
  // completeOptimisticMessageWithoutPair(sessionId) path instead.
  const [activeStreamKey, setActiveStreamKey] = createSignal<string | null>(
    null
  )

  const activeStreamSlot = (): SessionStreamState | undefined => {
    const key = activeStreamKey()
    return key == null ? undefined : streamingStore.bySession[key]
  }

  // Guard + target the active session's slot for a produce mutation. No-ops when
  // no stream is active — parity with the old `if (!pendingMessageId) return`.
  const mutateActiveStream = (fn: (state: SessionStreamState) => void) => {
    const key = activeStreamKey()
    if (key == null) return
    setStreamingStore("bySession", key, produce(fn))
  }

  const clearSessionStream = (key: string) => {
    // MUST use produce + delete: assigning a fresh object to the "bySession"
    // path MERGES (Solid store setters never drop keys), leaving a stale slot
    // whose pendingMessageId keeps streamingAssistant alive and double-renders
    // the finalized turn. produce mutates the proxy in place and removes the key.
    setStreamingStore(
      "bySession",
      produce((bySession) => {
        delete bySession[key]
      })
    )
    if (activeStreamKey() === key) setActiveStreamKey(null)
  }

  /** True when the given resolved session id ("main") has an in-flight pair
   *  (LOCAL SSE turn OR a remote WS stream). Drives "agent is streaming" UI. */
  const isSessionStreaming = (sessionId: string) =>
    !!streamingStore.bySession[sessionId]?.pendingMessageId

  const hasActivePendingMessage = () =>
    isSessionStreaming(activeThreadId() ?? "main")

  // Signal-backed map for live streaming tool call args
  // Store proxy reactivity may not propagate through <For> + memo chains for deeply nested
  // property mutations, so we use a plain signal that's guaranteed to trigger re-renders.
  const [streamingArgs, setStreamingArgs] = createSignal<Map<string, string>>(
    new Map()
  )

  // Create accessor for consumers — reflects the ACTIVE THREAD's stream (the one
  // ChatFeed renders). Byte-identical for a single session (the one stream is in
  // the active thread); when a background session streams it is not shown here.
  const streamingAssistant = (): StreamingAssistant | null => {
    const slot = streamingStore.bySession[activeThreadId() ?? "main"]
    if (!slot?.pendingMessageId) return null
    return {
      pendingMessageId: slot.pendingMessageId,
      output: slot.output,
      pendingModerationText: slot.pendingModerationText,
      generatedImagePartial: slot.generatedImagePartial,
      streamingArgs,
    }
  }
  let refetchTimer: ReturnType<typeof setTimeout> | undefined
  let moderationRevealTimer: ReturnType<typeof setTimeout> | undefined
  let deferredFinalizePairId: string | undefined

  // Clean up any pending refetch timer on unmount
  onCleanup(() => {
    if (refetchTimer) clearTimeout(refetchTimer)
    if (moderationRevealTimer) clearTimeout(moderationRevealTimer)
  })

  const clearModerationRevealTimer = () => {
    if (moderationRevealTimer) {
      clearTimeout(moderationRevealTimer)
      moderationRevealTimer = undefined
    }
  }

  const resetModerationRevealState = () => {
    clearModerationRevealTimer()
    deferredFinalizePairId = undefined
  }

  const resetStreamingState = () => {
    setStreamingArgs(new Map())
    resetModerationRevealState()
    lastSeqByThread.clear()
    // Account switch / full reset: drop persisted resume markers too, so the new
    // account never resumes the previous one's streams.
    clearPersistedStreamResume()
    // Per-session refactor: clear every session's stream slot + the top-level
    // composer rollback. (The old single-session fields now live per-slot in
    // bySession, so a full reset just empties the map.)
    setStreamingStore({
      bySession: {},
      rollbackData: null,
    })
  }

  createEffect(
    on(
      () => `${accountScopedStateVersion()}:${user()?.uid ?? ""}`,
      () => {
        resetStreamingState()
      },
      { defer: true }
    )
  )

  const runModerationRevealTick = () => {
    moderationRevealTimer = undefined

    let shouldContinue = false
    mutateActiveStream((state) => {
      if (!state.pendingMessageId || !state.approvedModerationText) {
        state.approvedModerationText = ""
        return
      }

      const { taken, remaining } = takeLeadingRunes(
        state.approvedModerationText,
        ANDROID_MODERATION_REVEAL_RUNES
      )
      state.approvedModerationText = remaining
      state.pendingModerationText = removeLeadingRunes(
        state.pendingModerationText,
        textRuneCount(taken)
      )
      appendTextOutput(state.output, taken)
      shouldContinue = remaining.length > 0
    })

    if (shouldContinue) {
      scheduleModerationReveal()
      return
    }

    if (deferredFinalizePairId) {
      const finalizedPairId = deferredFinalizePairId
      deferredFinalizePairId = undefined
      finalizeOptimisticMessageNow(finalizedPairId)
    }
  }

  const scheduleModerationReveal = () => {
    if (moderationRevealTimer) return
    moderationRevealTimer = setTimeout(
      runModerationRevealTick,
      ANDROID_MODERATION_REVEAL_INTERVAL_MS
    )
  }

  // Don't destructure - keep as single object to maintain SolidJS store reactivity
  // Note: Token removed from queryKey to prevent query invalidation when Firebase refreshes token.
  // Token is still used in queryFn for authorization.
  const query = useInfiniteQuery<ConversationResponse>(() => ({
    queryKey: conversationKeys.list(
      user()?.uid ?? "",
      activeKgID(),
      currentConversationSessionId()
    ),
    queryFn: async ({ pageParam }) => {
      const uid = user()?.uid
      if (!uid) {
        throw new Error("No user ID found")
      }
      const params = new URLSearchParams({ limit: "5" })
      if (pageParam) {
        params.set("cursor", pageParam as string)
      }
      const sessionId = activeThreadId()
      if (sessionId) {
        params.set("session_id", sessionId)
      }
      // Scope the feed to the active graph ("" = main, sent as no param).
      if (activeKgID()) {
        params.set("kg", activeKgID())
      }
      return fetchDittoAPIOrThrow(
        () => `/api/v2/users/${uid}/conversations?${params}`,
        ConversationResponseSchema
      )
    },
    initialPageParam: "",
    getNextPageParam: (lastPage: ConversationResponse) =>
      lastPage.nextCursor || undefined,
    enabled: !!user()?.uid,
    staleTime: 5 * 60 * 1000, // 5 minutes - conversations don't update frequently
    maxPages: 10, // limits cache to ~50 conversations
    // Stale-while-revalidate: render the cached feed instantly (placeholderData),
    // then refetch in the background and let the ID-keyed <For> diff + re-render
    // only what changed. This fixes the stale-feed bug where a persisted cache
    // (IndexedDB) survived a reopen and we never refreshed — so the newest message
    // (saved after a stream error, or on another device) was missing until a hard
    // reload or a different device.
    placeholderData: (previousData) => previousData,
    // Respect staleTime on mount: re-opening a thread whose feed is still fresh
    // (< staleTime) serves the cache with NO network. `"always"` re-fired on every
    // query-KEY change — and the key includes the active thread's session_id + the
    // active graph's kg_id — so switching/opening threads hit the network every
    // time, which is the chat-thread caching regression. The "reopen shows stale
    // feed" fix is preserved by the once-per-app-open refresh in onMount below
    // (the provider mounts exactly once per app open) plus the existing stream-end
    // invalidation and window-focus refetch.
    refetchOnMount: true,
    // Refetch when the user returns to the tab/app, EXCEPT mid-stream: a refetch
    // while a message is in flight would replace the cache with server data that
    // doesn't yet include the optimistic/streaming pair and make it flicker out.
    refetchOnWindowFocus: () => (hasActivePendingMessage() ? false : "always"),
    // Leave reconnect off: an SSE stream close fires a browser reconnect event,
    // and we don't want that to trigger a feed refetch mid-conversation. Freshness
    // after a stream ends is handled explicitly by invalidating on stream end.
    refetchOnReconnect: false,
  }))

  // Once-per-app-open freshness: refresh ONLY the currently-active feed once, the
  // first time we have an authenticated uid (NOT on every thread switch). This
  // preserves the "reopen shows the newest message" fix while refetchOnMount:true
  // serves cache on subsequent in-session switches. It must be REACTIVE to uid,
  // not a fire-once onMount: on a cold relaunch the ConversationProvider mounts
  // before Firebase auth resolves (user() is null), so an onMount no-op would skip
  // the refresh entirely and the reopen-fresh fix would silently regress.
  let initialRefreshScopeKey: string | undefined
  createEffect(() => {
    const uid = user()?.uid
    const scopeKey = `${accountScopedStateVersion()}:${uid ?? ""}`
    if (!uid || initialRefreshScopeKey === scopeKey) return
    initialRefreshScopeKey = scopeKey
    void queryClient.invalidateQueries({
      queryKey: conversationKeys.list(
        uid,
        activeKgID(),
        currentConversationSessionId()
      ),
    })
  })

  // Progressive reveal: track how many pages to display (start with 1 = newest page only)
  const [visiblePageCount, setVisiblePageCount] = createSignal(1)

  // Reset page reveal when the account, graph, or thread changes.
  createEffect(
    on(currentConversationScopeKey, () => {
      setVisiblePageCount(1)
    })
  )

  // Access query.data inside createMemo, only including visible pages.
  const rawMessages = createMemo(() => {
    const pages =
      query.isLoading || query.isPending ? [] : (query.data?.pages ?? [])
    const visiblePages = pages.slice(0, visiblePageCount())
    return visiblePages.flatMap((page) => page.items)
  })

  const [stableMessagesScopeKey, setStableMessagesScopeKey] = createSignal(
    currentConversationScopeKey()
  )
  const [stableMessages, setStableMessages] = createSignal<Memory[]>([])

  createEffect(
    on(currentConversationScopeKey, (scopeKey) => {
      setStableMessagesScopeKey(scopeKey)
      setStableMessages([])
    })
  )

  createEffect(() => {
    if (query.isLoading || query.isPending) return
    if (
      !query.data &&
      stableMessagesScopeKey() === currentConversationScopeKey() &&
      stableMessages().length > 0
    ) {
      return
    }
    setStableMessagesScopeKey(currentConversationScopeKey())
    setStableMessages(rawMessages())
  })

  const messages = createMemo(() => {
    const currentSessionId = currentConversationSessionId()
    const currentScopeKey = currentConversationScopeKey()
    const isQueryPending = query.isLoading || query.isPending
    const items =
      isQueryPending &&
      stableMessagesScopeKey() === currentScopeKey &&
      stableMessages().length > 0
        ? stableMessages()
        : isQueryPending
          ? []
          : rawMessages()
    const slot = streamingStore.bySession[currentSessionId]
    const pendingId = slot?.pendingMessageId
    if (!pendingId) return items

    if (items.some((item) => item.id === pendingId)) return items

    return [
      {
        id: pendingId,
        input: slot.pendingInput,
        output: [],
        timestamp: new Date(),
        score: 0,
        vector_distance: 0,
        depth: 0,
      },
      ...items,
    ]
  })

  // Helper to check if there are more cached pages to reveal
  // Not a memo - computed fresh each call to ensure reactive tracking
  const checkHasUnrevealedPages = () => {
    if (query.isLoading || query.isPending) return false
    const totalPages = query.data?.pages.length ?? 0
    return visiblePageCount() < totalPages
  }

  // Smart "load more" that reveals cached pages first, then fetches from server
  const loadMore = () => {
    if (checkHasUnrevealedPages()) {
      // Revealing a cached older page prepends rows at the visual top, which
      // shoves the viewport down. Capture the reading anchor before the reveal
      // and restore it after the rows mount — same prepend preservation the
      // fetch path gets via useScrollPreservation.
      const snapshot = captureChatScrollState()
      setVisiblePageCount((prev) => prev + 1)
      requestAnimationFrame(() => {
        restoreChatScrollState(snapshot, { mode: "prepend" })
      })
      return
    }
    if (!query.hasNextPage) return

    // If every cached page is empty (user deleted all visible messages), the
    // stored cursors anchor on now-deleted records, so `fetchNextPage` would
    // reuse a stale cursor and return nothing. Reset the cache so the next
    // fetch starts from the initial cursor and pulls whatever the server
    // actually has left.
    const data = query.data
    const allEmpty =
      !!data &&
      data.pages.length > 0 &&
      data.pages.every((page) => page.items.length === 0)
    if (allEmpty) {
      setVisiblePageCount(1)
      void queryClient.resetQueries({
        queryKey: conversationKeys.list(
          user()?.uid ?? "",
          activeKgID(),
          activeThreadId() ?? "main"
        ),
      })
      return
    }

    // Fetch from server AND increment visiblePageCount so new page is shown
    // (slice handles visiblePageCount > pages.length gracefully)
    setVisiblePageCount((prev) => prev + 1)
    query.fetchNextPage()
  }

  // Listen for memory updates (deletions) — optimistically remove from cache
  // instead of invalidateQueries to prevent full refetch which replaces all
  // object references and causes For to recreate DOM, resetting scroll position
  createEffect(() => {
    const handleMemoryUpdate = (
      event: CustomEvent<MemoryUpdatedEventDetail>
    ) => {
      if (event.detail?.action !== "deleted") return

      const memoryId = event.detail.memoryId
      const uid = user()?.uid
      if (!memoryId || !uid) return

      queryClient.setQueryData(
        conversationKeys.list(uid, activeKgID(), activeThreadId() ?? "main"),
        (oldData: InfiniteData<ConversationResponse> | undefined) =>
          removeMemoryFromAllPages(oldData, memoryId)
      )
    }

    if (user()?.uid) {
      return onMemoryUpdated(handleMemoryUpdate)
    }
  })

  // Store rollback data IMMEDIATELY when send is pressed, before any async ops.
  // This enables rollback even if user stops during upload phase.
  const setRollbackData = (data: RollbackData | null) => {
    setStreamingStore("rollbackData", data)
  }

  // Add a new message to cache immediately (user message is stable, not optimistic)
  // Only the assistant response is streaming/optimistic
  // Note: rollbackData should already be set via setRollbackData() before calling this
  const addOptimisticMessage = (
    input: PromptV2Content[],
    sessionId: string | null = activeThreadId()
  ): string => {
    const timestamp = Date.now()
    const tempPairId = `pending-${timestamp}`
    const cacheSessionId = getConversationSessionId(sessionId)

    // Create the pending message with user input (stable) and empty output (streaming)
    const pendingMessage: Memory = {
      id: tempPairId,
      input: input,
      output: [], // Will be filled by streaming
      timestamp: new Date(timestamp),
      score: 0,
      vector_distance: 0,
      depth: 0,
    }

    // Optimistically bump thread's updatedAt so it sorts to top immediately
    if (sessionId) {
      touchSession(sessionId)
    }

    const queryKey = conversationKeys.list(
      user()?.uid ?? "",
      activeKgID(),
      cacheSessionId
    )
    const existingConversationCache =
      queryClient.getQueryData<InfiniteData<ConversationResponse>>(queryKey)
    const hasHydratedConversationCache =
      existingConversationCache !== undefined &&
      existingConversationCache.pages.length > 0

    void queryClient.cancelQueries({ queryKey })

    // Add to query cache immediately - user message is now stable DOM
    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        insertPendingPair(oldData, pendingMessage),
      // If this send creates the thread cache, keep it stale so activating the
      // thread still fetches existing history instead of showing only pending.
      hasHydratedConversationCache ? undefined : { updatedAt: 0 }
    )

    // Initialize streaming state for the assistant response in this session's
    // slot, and point the active-stream pointer at it. rollbackData is preserved
    // — it was already set via setRollbackData() and lives at the top level.
    setStreamingArgs(new Map())
    resetModerationRevealState()
    setStreamingStore("bySession", cacheSessionId, {
      pendingMessageId: tempPairId,
      pendingSessionId: sessionId,
      pendingInput: input,
      output: [],
      pendingModerationText: "",
      approvedModerationText: "",
      generatedImagePartial: undefined,
      pairID: undefined,
    })
    setActiveStreamKey(cacheSessionId)

    return tempPairId
  }

  // Roll back pending message and return user input data for restoration
  const rollbackOptimisticMessage = (): RollbackData | null => {
    resetModerationRevealState()
    const rollbackData = streamingStore.rollbackData
    const key = activeStreamKey()
    const slot = key == null ? undefined : streamingStore.bySession[key]
    const pendingId = slot?.pendingMessageId ?? null

    // Remove pending message from cache. Removing the pending pair shrinks the
    // feed, so preserve the reader's anchor across the layout change — exactly
    // as finalizeOptimisticMessage does — otherwise stopping/erroring a stream
    // steals a mid-history reader's position (standard: "handle interruptions
    // without stealing position").
    if (pendingId && key != null) {
      const scrollSnapshot = captureChatScrollState()
      queryClient.setQueryData(
        conversationKeys.list(user()?.uid ?? "", activeKgID(), key),
        (oldData: InfiniteData<ConversationResponse> | undefined) =>
          removePendingPairFromFirstPage(oldData, pendingId)
      )
      restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 2 })
    }

    // Clear streaming state
    if (key != null) clearSessionStream(key)
    setStreamingStore("rollbackData", null)

    return rollbackData
  }

  // Update the streaming response
  const updateOptimisticResponse = (responseChunk: string) => {
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return
      appendTextOutput(state.output, responseChunk)
    })
  }

  const addPendingModerationResponse = (responseChunk: string) => {
    if (!responseChunk) return
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return
      state.pendingModerationText += responseChunk
    })
  }

  const approvePendingModerationResponse = (responseChunk: string) => {
    if (!responseChunk) return
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return
      state.approvedModerationText += responseChunk
    })
    scheduleModerationReveal()
  }

  const revealPendingModerationResponse = (responseText: string) => {
    const finalizeAfterReveal = deferredFinalizePairId
    clearModerationRevealTimer()
    deferredFinalizePairId = undefined
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return
      state.pendingModerationText = ""
      state.approvedModerationText = ""
      const nonTextOutput = state.output.filter((item) => item.type !== "text")
      state.output.splice(
        0,
        state.output.length,
        {
          type: "text" as const,
          content: responseText,
        },
        ...nonTextOutput
      )
    })
    if (finalizeAfterReveal) {
      finalizeOptimisticMessageNow(finalizeAfterReveal)
    }
  }

  const flagOptimisticInputForAndroidModeration = (payload: unknown) => {
    const key = activeStreamKey()
    const slot = key == null ? undefined : streamingStore.bySession[key]
    const pendingId = slot?.pendingMessageId
    if (!pendingId || key == null) return

    const safety = androidExplicitContentSafetyFromPayload(payload)
    function withSafety<T extends { safety?: unknown }>(input: T[]): T[] {
      return input.map((part) => ({ ...part, safety: { ...safety } }))
    }

    mutateActiveStream((state) => {
      state.pendingInput = withSafety(state.pendingInput)
    })

    const scrollSnapshot = captureChatScrollState()
    queryClient.setQueryData(
      conversationKeys.list(user()?.uid ?? "", activeKgID(), key),
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        mapPendingPairInput(oldData, pendingId, (input) => withSafety(input))
    )
    restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 2 })
  }

  // Finalize the pending message by updating its ID and output in-place.
  // Keep this private so Android moderation can delay finalization until the
  // local approved-text reveal queue has drained.
  //
  // `sessionKey` targets which session's slot to finalize; it defaults to the
  // active-stream pointer (the local SSE/composer turn). The remote-stream
  // terminal (finalizeRemoteStream) passes an explicit session key so the SAME
  // in-place, two-phase, scroll-anchored finalize renders a socket-driven turn
  // without a clear-then-refetch gap.
  const finalizeOptimisticMessageNow = (
    finalizedPairId: string,
    sessionKey: string | null = activeStreamKey()
  ) => {
    const key = sessionKey
    const slot = key == null ? undefined : streamingStore.bySession[key]
    const pendingId = slot?.pendingMessageId ?? null
    // key is the resolved session id; fall back to "main" only for the warn path.
    const pendingSessionId = key ?? "main"
    const pendingInput = slot?.pendingInput ?? []
    const streamedOutput = slot?.output ?? []

    if (!pendingId) {
      // Rare edge case: no pending message to finalize
      // Fall back to refetching the latest page after a delay
      console.warn(
        "[finalizeOptimisticMessage] No pending message to finalize, scheduling refetch in 1s",
        { finalizedPairId, userId: user()?.uid }
      )
      refetchTimer = setTimeout(() => {
        query.refetch()
        refetchTimer = undefined
      }, 1000)
      return
    }

    // Capture scroll before DOM updates — finalize clears streaming state and
    // swaps message rows, which can clamp scrollTop to 0 while reading history.
    const scrollSnapshot = captureChatScrollState()

    // Phase 1: Update the pending message output but KEEP the temp ID.
    // Changing the ID here would cause <For each={messageIds()}> to destroy
    // and recreate the DOM node, which clamps scrollTop and causes a visible
    // jump to the top of the feed. By keeping the temp ID, the <For> sees
    // no change in its items — only the message data (output) updates.
    const queryKey = conversationKeys.list(
      user()?.uid ?? "",
      activeKgID(),
      pendingSessionId
    )

    const finalizedMessage: Memory = {
      id: pendingId,
      input: pendingInput,
      output: streamedOutput,
      timestamp: new Date(),
      score: 0,
      vector_distance: 0,
      depth: 0,
    }

    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) =>
        finalizePendingPairOutput(oldData, pendingId, finalizedMessage)
    )

    // Phase 2: Deferred ID swap — update the temp ID to the real pair ID
    // after the DOM has settled. This causes a <For> row swap, but since
    // the content is already rendered, the height doesn't change and
    // scrollTop is stable.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        queryClient.setQueryData(
          queryKey,
          (oldData: InfiniteData<ConversationResponse> | undefined) =>
            swapPendingPairId(oldData, pendingId, finalizedPairId)
        )
        restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 1 })
      })
    })

    // Clear streaming state immediately - user message DOM is stable,
    // only the assistant message DOM updates (no destruction/recreation).
    // rollbackData is top-level and reset alongside the session slot.
    clearSessionStream(pendingSessionId)
    setStreamingStore("rollbackData", null)

    restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 2 })
  }

  const finalizeOptimisticMessage = (finalizedPairId: string) => {
    if (activeStreamSlot()?.approvedModerationText) {
      deferredFinalizePairId = finalizedPairId
      scheduleModerationReveal()
      return
    }

    finalizeOptimisticMessageNow(finalizedPairId)
  }

  // Image generation progressive updates (partial frames)
  const setImagePartial = (toolCallId: string, _index: number, b64: string) => {
    if (!b64) return
    const dataUrl = `data:image/png;base64,${b64}`

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      // Primary: match by tool_call_id
      if (toolCallId) {
        for (let i = output.length - 1; i >= 0; i--) {
          if (
            output[i].type === "tool_result_image" &&
            output[i].toolCallResponse?.id === toolCallId
          ) {
            if (isFinalImageResultContent(output[i].content)) {
              state.generatedImagePartial = undefined
              return
            }
            output[i].content = dataUrl
            state.generatedImagePartial = undefined
            return
          }
        }
      }

      // Fallback: most recent (handles race where partial arrives before block created)
      for (let i = output.length - 1; i >= 0; i--) {
        if (output[i].type === "tool_result_image") {
          if (isFinalImageResultContent(output[i].content)) continue
          output[i].content = dataUrl
          state.generatedImagePartial = undefined
          return
        }
      }

      // Create new block if none exists yet
      const toolResultImageContent: ContentV2 = {
        type: "tool_result_image",
        content: dataUrl,
        toolCallResponse: {
          id: toolCallId || "",
          output: JSON.stringify({ title: "Image" }),
        },
      }
      output.push(toolResultImageContent)
      state.generatedImagePartial = undefined
    })
  }

  const setImageCompleted = (
    toolCallId: string,
    url: string,
    title: string,
    metadata: Record<string, unknown> = {}
  ) => {
    if (!url || !toolCallId) return

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      // Find and update the tool_result_image block with final image
      for (let i = output.length - 1; i >= 0; i--) {
        if (
          output[i].type === "tool_result_image" &&
          output[i].toolCallResponse?.id === toolCallId
        ) {
          const mergedMetadata = mergeImageResultMetadata(
            output[i].toolCallResponse?.output,
            title,
            metadata
          )
          output[i].content = url // Presigned URL (will be replaced with downloadURL on save)
          output[i].toolCallResponse = {
            id: toolCallId,
            output: JSON.stringify(mergedMetadata),
          }
          state.generatedImagePartial = undefined
          return
        }
      }

      // If not found, create new tool_result_image block
      const mergedMetadata = mergeImageResultMetadata(
        undefined,
        title,
        metadata
      )
      const toolResultImageContent: ContentV2 = {
        type: "tool_result_image",
        content: url,
        toolCallResponse: {
          id: toolCallId,
          output: JSON.stringify(mergedMetadata),
        },
      }
      output.push(toolResultImageContent)
      state.generatedImagePartial = undefined
    })
  }

  const addToolCalls = (toolCalls: ToolCallInfo[]) => {
    if (!toolCalls || toolCalls.length === 0) return

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      for (const toolCall of toolCalls) {
        const existingIndex = output.findIndex(
          (item) =>
            item.type === "tool_call" && item.toolCall?.id === toolCall.id
        )

        if (existingIndex >= 0 && output[existingIndex].toolCall) {
          // Update existing streaming tool call with final parsed args
          output[existingIndex].toolCall!.args = toolCall.args
        } else {
          // Create new tool call block if it doesn't exist (fallback)
          const toolCallContent: ContentV2 = {
            type: "tool_call",
            content: "",
            toolCall: {
              id: toolCall.id,
              name: toolCall.name,
              args: toolCall.args,
            },
          }
          output.push(toolCallContent)
        }
      }
    })
  }

  const addToolCallProgress = (toolCallData: ToolCallProgressData) => {
    if (!toolCallData) return
    const key = activeStreamKey()
    if (key == null) return
    const slot = streamingStore.bySession[key]
    if (!slot?.pendingMessageId) return

    const output = slot.output

    // Find existing block by ID, or fall back to the most recent tool_call block
    let existingIndex = -1
    let existingId = ""
    if (toolCallData.id) {
      existingIndex = output.findIndex(
        (c) => c.type === "tool_call" && c.toolCall?.id === toolCallData.id
      )
      if (existingIndex >= 0) existingId = toolCallData.id
    }
    if (existingIndex < 0 && !toolCallData.id) {
      // No ID — append to the most recent tool_call block
      for (let i = output.length - 1; i >= 0; i--) {
        if (output[i]?.type === "tool_call") {
          existingIndex = i
          existingId = output[i].toolCall?.id || ""
          break
        }
      }
    }

    if (existingIndex >= 0) {
      // Append arguments delta to the signal-backed streaming args map
      const prev = streamingArgs()
      const currentArgs = prev.get(existingId) || ""
      const newArgs = toolCallData.arguments || ""

      // Skip if this delta was already appended (duplicate event protection)
      if (newArgs && currentArgs.endsWith(newArgs)) return

      const updated = currentArgs + newArgs
      const next = new Map(prev)
      next.set(existingId, updated)
      setStreamingArgs(next)

      // Also update store for persistence (used after streaming completes)
      setStreamingStore(
        "bySession",
        key,
        "output",
        existingIndex,
        "toolCall",
        "rawArguments",
        updated
      )
    } else if (toolCallData.id) {
      // First event for this tool call — create new block
      // Seed the streaming args signal
      const initialArgs = toolCallData.arguments || ""
      if (initialArgs) {
        const next = new Map(streamingArgs())
        next.set(toolCallData.id!, initialArgs)
        setStreamingArgs(next)
      }
      setStreamingStore(
        "bySession",
        key,
        produce((state) => {
          state.output.push({
            type: "tool_call" as const,
            content: "",
            toolCall: {
              id: toolCallData.id!,
              name: toolCallData.name || "",
              args: "",
              rawArguments: initialArgs,
            },
          })
        })
      )
    }
  }

  const addToolCallCompleted = (id: string, name: string) => {
    if (!id) return

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      // Find the tool call with matching ID and mark it as completed
      let toolCallIndex = -1
      let toolCallArgs: Record<string, unknown> = {}

      for (let i = 0; i < output.length; i++) {
        if (output[i].type === "tool_call" && output[i].toolCall?.id === id) {
          toolCallIndex = i
          const toolCall = output[i].toolCall
          if (toolCall?.rawArguments) {
            try {
              toolCallArgs = JSON.parse(toolCall.rawArguments) as Record<
                string,
                unknown
              >
            } catch {
              // Keep rawArguments if parsing fails
            }
          } else if (toolCall?.args) {
            try {
              toolCallArgs = JSON.parse(toolCall.args) as Record<
                string,
                unknown
              >
            } catch {
              // Keep default empty args if stored args are malformed.
            }
          }
          break
        }
      }

      // For create_image tool, create tool_result_image block immediately so partial images can go inside
      if (name === "create_image" && toolCallIndex >= 0) {
        const title = (toolCallArgs.title ||
          toolCallArgs.prompt ||
          "Image") as string
        const existingImageResult = output.find(
          (item) =>
            item.type === "tool_result_image" &&
            item.toolCallResponse?.id === id
        )
        if (existingImageResult) {
          existingImageResult.toolCallResponse = {
            id,
            output: JSON.stringify(
              mergeImageResultMetadata(
                existingImageResult.toolCallResponse?.output,
                title
              )
            ),
          }
        } else {
          const metadata = { title }
          const toolResultImageContent: ContentV2 = {
            type: "tool_result_image",
            content: "", // Finalized by image.completed or artifact.present.
            toolCallResponse: {
              id: id,
              output: JSON.stringify(metadata),
            },
          }
          output.push(toolResultImageContent)
        }

        // Auto-collapse the tool call now that result is created
        const toolCall = output[toolCallIndex]?.toolCall
        if (toolCall) {
          if (!toolCall.args && toolCall.rawArguments) {
            toolCall.args = toolCall.rawArguments
          }
          toolCall.rawArguments = undefined
        }
      }
    })
  }

  const addReasoningContent = (reasoningContent: string) => {
    if (!reasoningContent) return

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output
      const lastIndex = output.length - 1

      if (lastIndex >= 0 && output[lastIndex]?.type === "reasoning") {
        // Append to existing reasoning block
        output[lastIndex].content += reasoningContent
        output[lastIndex].isStreaming = true
      } else {
        // Create new reasoning block
        const reasoningContentEntry: ContentV2 = {
          type: "reasoning",
          content: reasoningContent,
          isStreaming: true,
        }
        output.push(reasoningContentEntry)
      }
    })
  }

  const setReasoningComplete = () => {
    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      // Find the last reasoning block and mark it as complete
      for (let i = output.length - 1; i >= 0; i--) {
        if (output[i].type === "reasoning") {
          output[i].isStreaming = false
          break
        }
      }
    })
  }

  const addSeedMemories = (seedMemories: {
    memories: Array<{
      pairID: string
      parent?: string
      preview?: string
      timestamp?: string
      cosineSim?: number
      recencyScore?: number
      frequencyScore?: number
      compositeScore?: number
      reranked?: boolean
      crossEncoderScore?: number
      rankBefore?: number
      rankAfter?: number
    }>
    retrieval?: {
      w1Similarity: number
      w2Recency: number
      w3Frequency: number
      predictedIntent: string
      reranked?: boolean
    }
  }) => {
    if (!seedMemories?.memories || seedMemories.memories.length === 0) return

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      // Create seed memories content part
      const seedMemoriesContent: ContentV2 = {
        type: "seed_memories",
        content: JSON.stringify(seedMemories),
      }

      // Insert seed memories at the beginning of output (before reasoning/content)
      output.unshift(seedMemoriesContent)
    })
  }

  const addToolResult = (toolResult: { id: string; output: string }) => {
    if (!toolResult || !toolResult.id) return

    mutateActiveStream((state) => {
      if (!state.pendingMessageId) return

      const output = state.output

      // Check if this is a tool_result_image (already created)
      const isImageResult = output.some(
        (part) =>
          part.type === "tool_result_image" &&
          part.toolCallResponse?.id === toolResult.id
      )

      if (isImageResult) {
        for (let i = output.length - 1; i >= 0; i--) {
          if (
            output[i].type === "tool_result_image" &&
            output[i].toolCallResponse?.id === toolResult.id
          ) {
            output[i].toolCallResponse = {
              id: toolResult.id,
              output: toolResult.output,
            }
            break
          }
        }
      } else {
        // Create regular tool_result block
        const toolResultContent: ContentV2 = {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: toolResult.id,
            output: toolResult.output,
          },
        }
        output.push(toolResultContent)
      }

      // Auto-collapse the corresponding tool call
      for (let i = 0; i < output.length; i++) {
        const outputItem = output[i]
        if (
          outputItem?.type === "tool_call" &&
          outputItem.toolCall?.id === toolResult.id
        ) {
          // Mark tool call as collapsed by removing rawArguments (signals completion)
          if (outputItem.toolCall) {
            if (!outputItem.toolCall.args && outputItem.toolCall.rawArguments) {
              outputItem.toolCall.args = outputItem.toolCall.rawArguments
            }
            outputItem.toolCall.rawArguments = undefined
          }
          break
        }
      }
    })
  }

  // Refetch a single conversation feed (by resolved session id, "main" for the
  // default thread) in the active graph. Used to rehydrate a durable pair after
  // a background stream completes without a local optimistic finalize.
  const invalidateConversation = (sessionId: string) =>
    queryClient.invalidateQueries({
      queryKey: conversationKeys.list(
        user()?.uid ?? "",
        activeKgID(),
        getConversationSessionId(sessionId)
      ),
    })

  // Refetch every conversation feed (all users/graphs/sessions). Prefix-matches
  // conversationKeys.list. Used on broad resync signals.
  const invalidateAllConversations = () =>
    queryClient.invalidateQueries({ queryKey: ["conversations"] })

  // Finalize a queued turn that streamed on a session the user is NOT currently
  // viewing. There is no local scroll anchor to preserve on a background feed, so
  // drop the optimistic slot and let the REST feed rehydrate the durable pair on
  // its next fetch. (The active-thread path uses finalizeOptimisticMessage, which
  // keeps the scroll anchor via the two-phase temp-id → pair-id swap.)
  const completeOptimisticMessageWithoutPair = (sessionId: string) => {
    const key = getConversationSessionId(sessionId)
    const slot = streamingStore.bySession[key]
    if (!slot?.pendingMessageId) return
    clearSessionStream(key)
    invalidateConversation(key)
  }

  // ---------------------------------------------------------------------------
  // Remote stream ingestion (queued/background-dequeued turns)
  // ---------------------------------------------------------------------------
  // A dequeued queued message runs on the backend worker with NO local SSE on
  // this device, so its stream frames arrive over the chat socket. For the
  // thread the user is VIEWING we render those tokens live by driving that
  // session's slot directly (never the active-stream pointer, which is only for
  // local SSE turns). The slot carries an EMPTY pendingInput: the user's message
  // is the worker-persisted durable server row, pulled into the feed by a
  // one-time refetch on start, and MessageRow renders the streaming assistant
  // BENEATH it (a slot with empty input renders no user bubble → no duplicate).

  // Begin (or reset) a remote streaming slot for a session. `userInput` is the
  // turn's user text, carried on the backend's stream.start frame (option 2 —
  // the WS-driven user message): when present the slot renders the user bubble
  // FROM the stream, so a queued / other-device turn shows its prompt live and
  // finalizeRemoteStream writes the WHOLE pair in place (isOwnPair, no refetch).
  // Empty (`""`/omitted — a pre-Wave-3 backend, or the lazy delta-open path with
  // no stream.start) preserves the legacy behavior: no user bubble, terminal
  // refetch fills the durable row.
  const startRemoteStream = (sessionId: string, userInput?: string) => {
    const key = getConversationSessionId(sessionId)
    // Reset the shared tool-args signal so no stale local-turn args leak into
    // this slot's render (remote text streams carry no tool-call args).
    setStreamingArgs(new Map())
    setStreamingStore("bySession", key, {
      pendingMessageId: `remote-${Date.now()}`,
      pendingSessionId: sessionId,
      pendingInput: userInput ? [{ type: "text", content: userInput }] : [],
      output: [],
      pendingModerationText: "",
      approvedModerationText: "",
      generatedImagePartial: undefined,
      pairID: undefined,
    })
    // NO mid-stream invalidateConversation here. A full-feed refetch WHILE this
    // slot streams live tokens is exactly what reorders the feed (the durable
    // rows race the streamed slot until the turn settles). The worker-persisted
    // durable user+assistant pair is reconciled by the SCOPED, scroll-anchored
    // refetch on the turn's terminal frame (ChatSocketContext's rehydrate path),
    // so nothing needs a whole-conversation refetch at start-of-turn.
  }

  // Render callbacks for a REMOTE (socket-driven) turn. Bound to this store's
  // mutators, which target the active-stream pointer — ingestRemoteStreamEvent
  // points that pointer at the frame's session for the duration of each apply.
  // A remote slot carries EMPTY pendingInput (its user row is the durable server
  // row), so pair.created does NOT finalize it in place — the terminal frame
  // rehydrates instead. Live artifact auto-viewing is intentionally omitted for
  // remote turns; the artifact appears when the durable pair is rehydrated.
  const remoteStreamCallbacks: StreamEventCallbacks = {
    textCallback: updateOptimisticResponse,
    pendingTextCallback: addPendingModerationResponse,
    approvedTextCallback: approvePendingModerationResponse,
    revealTextCallback: revealPendingModerationResponse,
    inputModerationCallback: flagOptimisticInputForAndroidModeration,
    onPairID: (pairID) => {
      const key = activeStreamKey()
      const slot = key == null ? undefined : streamingStore.bySession[key]
      if (!slot) return
      if (slot.pendingInput.length > 0) {
        // A self-authored optimistic pair mid-dispatch (empty for genuine remote
        // turns): finalize in place as the local path does.
        finalizeOptimisticMessage(pairID)
        return
      }
      // Remote turn (empty input): stash the durable pair id so this session's
      // terminal frame can finalize the streamed slot IN PLACE keyed by it,
      // instead of clearing the slot and refetching.
      if (key != null && pairID) {
        setStreamingStore("bySession", key, "pairID", pairID)
      }
    },
    onImagePartial: setImagePartial,
    onImageCompleted: setImageCompleted,
    onToolCalls: addToolCalls,
    onToolCallProgress: (toolCallData) => {
      if (toolCallData?.type === "image_preview") {
        const tcId = String(toolCallData.id || "")
        const index = Number(toolCallData.index ?? 0)
        const b64 = String(toolCallData.b64 || "")
        if (!Number.isNaN(index) && b64) setImagePartial(tcId, index, b64)
      } else {
        addToolCallProgress(toolCallData)
      }
    },
    onToolCallCompleted: addToolCallCompleted,
    onToolResult: addToolResult,
    onReasoningContent: addReasoningContent,
    onReasoningComplete: setReasoningComplete,
    onSeedMemories: addSeedMemories,
  }

  // Drop already-applied frames for a (thread, streamID). Returns true when the
  // frame is new and should be applied (and records it as the new lastSeq).
  // Frames without ordering metadata (streamID/seq) always apply — pre-Wave-3
  // backends and tests rely on plain arrival order.
  const admitFrameSeq = (
    key: string,
    streamID: string | undefined,
    seq: number | undefined
  ): boolean => {
    if (!streamID || !seq) return true
    let perStream = lastSeqByThread.get(key)
    if (!perStream) {
      perStream = new Map()
      lastSeqByThread.set(key, perStream)
    }
    const lastSeq = perStream.get(streamID) ?? 0
    if (seq <= lastSeq) return false // duplicate / already applied (dedupe)
    perStream.set(streamID, seq)
    // The advanced cursor is now a resume point — persist it (debounced) so a
    // refresh mid-stream can resume from here instead of restarting the turn.
    persistStreamResumeSoon()
    return true
  }

  // Ingest one WS stream frame for a session this device is NOT rendering itself.
  // stream.start opens the slot; every semantic frame is dispatched through the
  // SHARED applyStreamEvent, with the active-stream pointer aimed at this session
  // for the call (restored after) so the store mutators write the right slot.
  const ingestRemoteStreamEvent = (
    sessionId: string,
    event: StreamEvent,
    frameMeta?: { streamID?: string; seq?: number }
  ) => {
    const key = getConversationSessionId(sessionId)
    // Dedupe by (thread, streamID) seq before doing ANY work — the same frame
    // (incl. stream.start) is fanned out on both the userstream and the active-
    // thread topic, so this drops the second copy and any reconnect-replayed one.
    if (!admitFrameSeq(key, frameMeta?.streamID, frameMeta?.seq)) return
    if (event.type === "stream.start") {
      if (!streamingStore.bySession[key]?.pendingMessageId) {
        // The backend carries the turn's user text on stream.start (mapped to
        // event.data by streamFrameToStreamEvent) → seed the slot's user bubble.
        const userInput = typeof event.data === "string" ? event.data : ""
        startRemoteStream(sessionId, userInput)
      }
      return
    }
    // Some backends stream deltas without a preceding stream.start — open a slot
    // lazily so the first content frame still renders.
    if (!streamingStore.bySession[key]?.pendingMessageId) {
      startRemoteStream(sessionId)
    }
    const prevActive = activeStreamKey()
    setActiveStreamKey(key)
    try {
      applyStreamEvent(event, remoteStreamCallbacks)
    } finally {
      setActiveStreamKey(prevActive)
    }
  }

  // Drop a session's remote streaming slot on its terminal frame. The caller
  // also refetches the feed (invalidateConversation), so the finalized durable
  // pair replaces the live slot with no lingering ghost assistant. No-op when
  // the session had no live slot (background completion).
  const clearRemoteStream = (sessionId: string) => {
    const key = getConversationSessionId(sessionId)
    // Drop this thread's dedupe cursors — the turn is over, and the next turn
    // arrives under a fresh streamID (so it would start clean regardless; this
    // just bounds memory as threads churn over a long session).
    lastSeqByThread.delete(key)
    // The turn is done: drop its persisted resume marker so a later refresh does
    // not try to resume a finished (and possibly evicted) stream.
    flushStreamResumePersist()
    clearSessionStream(key)
  }

  // Finalize a REMOTE stream IN PLACE on its terminal frame (see the interface
  // doc). Reuses finalizeOptimisticMessageNow — the SAME two-phase, scroll-
  // anchored, keep-temp-id-then-swap-to-pairID primitive the local turn uses —
  // targeted at the frame's session instead of the active-stream pointer. The
  // durable row occupies the streaming slot's position, so nothing is cleared
  // first and the finished bubble never blinks out. Returns the reconcile
  // instruction for the caller (self-authored → no refetch; remote → a NON-
  // destructive scoped refetch to fill in the user input; miss → legacy
  // rehydrate).
  const finalizeRemoteStream = (
    sessionId: string,
    pairIDFromFrame?: string
  ): "finalized" | "finalized-partial" | "miss" => {
    const key = getConversationSessionId(sessionId)
    const slot = streamingStore.bySession[key]
    if (!slot?.pendingMessageId) return "miss"
    // Prefer the done frame's pair id; fall back to the one captured from this
    // turn's pair.created. Without either we can't key a durable row → rehydrate.
    const finalizedPairId = pairIDFromFrame || slot.pairID || ""
    if (!finalizedPairId) return "miss"
    // Whole pair present locally → finalize in place, no refetch. True for a
    // self-authored optimistic pair AND (option 2) for a remote/queued turn whose
    // user text arrived on stream.start and was seeded into the slot. Only the
    // legacy empty-input path (pre-Wave-3 backend / lazy delta-open with no
    // stream.start) still needs the terminal refetch to fill the user row.
    const isOwnPair = slot.pendingInput.length > 0
    // finalizeOptimisticMessageNow clears the slot but not the seq bookkeeping.
    lastSeqByThread.delete(key)
    finalizeOptimisticMessageNow(finalizedPairId, key)
    return isOwnPair ? "finalized" : "finalized-partial"
  }

  // Use accessor functions for query properties to maintain SolidJS reactivity.
  // Getters lose reactivity when destructured; accessors are safe in all contexts.
  const value = {
    messages,
    streamingAssistant,
    hasActivePendingMessage,
    isLoading: () => query.isLoading && !hasActivePendingMessage(),
    isFetchingNextPage: () => query.isFetchingNextPage,
    hasNextPage: () => {
      // Has unrevealed cached pages OR has more on server
      if (query.isLoading || query.isPending) return false
      const totalPages = query.data?.pages.length ?? 0
      return visiblePageCount() < totalPages || query.hasNextPage
    },
    hasUnrevealedPages: () => {
      // More cached pages than currently visible
      if (query.isLoading || query.isPending) return false
      const totalPages = query.data?.pages.length ?? 0
      return visiblePageCount() < totalPages
    },
    fetchNextPage: loadMore,
    refetch: query.refetch,
    setRollbackData,
    addOptimisticMessage,
    updateOptimisticResponse,
    addPendingModerationResponse,
    approvePendingModerationResponse,
    revealPendingModerationResponse,
    flagOptimisticInputForAndroidModeration,
    finalizeOptimisticMessage,
    rollbackOptimisticMessage,
    setImagePartial,
    setImageCompleted,
    addToolCalls,
    addToolCallProgress,
    addToolCallCompleted,
    addToolResult,
    addReasoningContent,
    setReasoningComplete,
    addSeedMemories,
    cancelPrompt,
    isSessionStreaming,
    completeOptimisticMessageWithoutPair,
    startRemoteStream,
    ingestRemoteStreamEvent,
    clearRemoteStream,
    inFlightStreamCursors: collectInFlightStreamCursors,
    finalizeRemoteStream,
    invalidateConversation,
    invalidateAllConversations,
  }

  return (
    <ConversationContext.Provider value={value}>
      {props.children}
    </ConversationContext.Provider>
  )
}

export function useConversationHistory() {
  const context = useContext(ConversationContext)
  if (!context) {
    throw new Error(
      "useConversationHistory must be used within a ConversationProvider"
    )
  }
  return context
}
