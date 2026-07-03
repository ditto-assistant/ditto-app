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
import { cancelPrompt, type PromptV2Content, ToolCallInfo } from "@/api/LLM"
import { Memory, MemorySchema } from "@/api/memories"
import { androidExplicitContentSafetyFromPayload } from "@/lib/androidModeration"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  captureChatScrollState,
  restoreChatScrollState,
  restoreReaderScrollAfterLayout,
} from "@/lib/chat-scroll"
import {
  type MemoryUpdatedEventDetail,
  onMemoryUpdated,
} from "@/lib/memoryEvents"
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

  // Streaming assistant store - tracks only the streaming output,
  // the user message is already in the query cache
  const [streamingStore, setStreamingStore] = createStore<{
    pendingMessageId: string | null // temp ID of message in cache
    pendingSessionId: string | null
    pendingInput: PromptV2Content[]
    output: ContentV2[]
    pendingModerationText: string
    approvedModerationText: string
    generatedImagePartial?: string
    rollbackData: RollbackData | null
  }>({
    pendingMessageId: null,
    pendingSessionId: null,
    pendingInput: [],
    output: [],
    pendingModerationText: "",
    approvedModerationText: "",
    rollbackData: null,
  })

  const hasActivePendingMessage = () => {
    if (!streamingStore.pendingMessageId) return false
    return (
      getConversationSessionId(streamingStore.pendingSessionId) ===
      (activeThreadId() ?? "main")
    )
  }

  // Signal-backed map for live streaming tool call args
  // Store proxy reactivity may not propagate through <For> + memo chains for deeply nested
  // property mutations, so we use a plain signal that's guaranteed to trigger re-renders.
  const [streamingArgs, setStreamingArgs] = createSignal<Map<string, string>>(
    new Map()
  )

  // Create accessor for consumers
  const streamingAssistant = (): StreamingAssistant | null => {
    if (!streamingStore.pendingMessageId) return null
    return {
      pendingMessageId: streamingStore.pendingMessageId,
      output: streamingStore.output,
      pendingModerationText: streamingStore.pendingModerationText,
      generatedImagePartial: streamingStore.generatedImagePartial,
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
    setStreamingStore({
      pendingMessageId: null,
      pendingSessionId: null,
      pendingInput: [],
      output: [],
      pendingModerationText: "",
      approvedModerationText: "",
      generatedImagePartial: undefined,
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
    setStreamingStore(
      produce((state) => {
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
    )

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
    const pendingId = streamingStore.pendingMessageId
    if (!pendingId) return items

    const pendingSessionId = getConversationSessionId(
      streamingStore.pendingSessionId
    )
    if (pendingSessionId !== currentSessionId) return items
    if (items.some((item) => item.id === pendingId)) return items

    return [
      {
        id: pendingId,
        input: streamingStore.pendingInput,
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
        (oldData: InfiniteData<ConversationResponse> | undefined) => {
          if (!oldData) return oldData

          return {
            ...oldData,
            pages: oldData.pages.map((page) => ({
              ...page,
              items: page.items.filter((item) => item.id !== memoryId),
            })),
          }
        }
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
      (oldData: InfiniteData<ConversationResponse> | undefined) => {
        if (!oldData) {
          // Create first page with pending message
          return {
            pages: [{ items: [pendingMessage], nextCursor: "" }],
            pageParams: [""],
          }
        }

        if (oldData.pages.length === 0) {
          return {
            ...oldData,
            pages: [{ items: [pendingMessage], nextCursor: "" }],
          }
        }

        // Add to first page (most recent)
        return {
          ...oldData,
          pages: [
            {
              ...oldData.pages[0],
              items: [pendingMessage, ...oldData.pages[0].items],
            },
            ...oldData.pages.slice(1),
          ],
        }
      },
      // If this send creates the thread cache, keep it stale so activating the
      // thread still fetches existing history instead of showing only pending.
      hasHydratedConversationCache ? undefined : { updatedAt: 0 }
    )

    // Initialize streaming state for the assistant response
    // Note: rollbackData is preserved - it was already set via setRollbackData()
    setStreamingArgs(new Map())
    resetModerationRevealState()
    setStreamingStore(
      produce((state) => {
        state.pendingMessageId = tempPairId
        state.pendingSessionId = sessionId
        state.pendingInput = input
        state.output = []
        state.pendingModerationText = ""
        state.approvedModerationText = ""
        state.generatedImagePartial = undefined
        // Don't touch rollbackData - it's already set
      })
    )

    return tempPairId
  }

  // Roll back pending message and return user input data for restoration
  const rollbackOptimisticMessage = (): RollbackData | null => {
    resetModerationRevealState()
    const rollbackData = streamingStore.rollbackData
    const pendingId = streamingStore.pendingMessageId
    const pendingSessionId = getConversationSessionId(
      streamingStore.pendingSessionId
    )

    // Remove pending message from cache. Removing the pending pair shrinks the
    // feed, so preserve the reader's anchor across the layout change — exactly
    // as finalizeOptimisticMessage does — otherwise stopping/erroring a stream
    // steals a mid-history reader's position (standard: "handle interruptions
    // without stealing position").
    if (pendingId) {
      const scrollSnapshot = captureChatScrollState()
      queryClient.setQueryData(
        conversationKeys.list(
          user()?.uid ?? "",
          activeKgID(),
          pendingSessionId
        ),
        (oldData: InfiniteData<ConversationResponse> | undefined) => {
          if (!oldData) return oldData

          return {
            ...oldData,
            pages: oldData.pages.map((page, idx) => {
              if (idx === 0) {
                // Remove pending message from first page
                return {
                  ...page,
                  items: page.items.filter((item) => item.id !== pendingId),
                }
              }
              return page
            }),
          }
        }
      )
      restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 2 })
    }

    // Clear streaming state
    setStreamingStore({
      pendingMessageId: null,
      pendingSessionId: null,
      pendingInput: [],
      output: [],
      pendingModerationText: "",
      approvedModerationText: "",
      generatedImagePartial: undefined,
      rollbackData: null,
    })

    return rollbackData
  }

  // Update the streaming response
  const updateOptimisticResponse = (responseChunk: string) => {
    setStreamingStore(
      produce((state) => {
        if (!state.pendingMessageId) return
        appendTextOutput(state.output, responseChunk)
      })
    )
  }

  const addPendingModerationResponse = (responseChunk: string) => {
    if (!responseChunk) return
    setStreamingStore(
      produce((state) => {
        if (!state.pendingMessageId) return
        state.pendingModerationText += responseChunk
      })
    )
  }

  const approvePendingModerationResponse = (responseChunk: string) => {
    if (!responseChunk) return
    setStreamingStore(
      produce((state) => {
        if (!state.pendingMessageId) return
        state.approvedModerationText += responseChunk
      })
    )
    scheduleModerationReveal()
  }

  const revealPendingModerationResponse = (responseText: string) => {
    const finalizeAfterReveal = deferredFinalizePairId
    clearModerationRevealTimer()
    deferredFinalizePairId = undefined
    setStreamingStore(
      produce((state) => {
        if (!state.pendingMessageId) return
        state.pendingModerationText = ""
        state.approvedModerationText = ""
        const nonTextOutput = state.output.filter(
          (item) => item.type !== "text"
        )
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
    )
    if (finalizeAfterReveal) {
      finalizeOptimisticMessageNow(finalizeAfterReveal)
    }
  }

  const flagOptimisticInputForAndroidModeration = (payload: unknown) => {
    const pendingId = streamingStore.pendingMessageId
    if (!pendingId) return

    const safety = androidExplicitContentSafetyFromPayload(payload)
    const pendingSessionId = getConversationSessionId(
      streamingStore.pendingSessionId
    )
    function withSafety<T extends { safety?: unknown }>(input: T[]): T[] {
      return input.map((part) => ({ ...part, safety: { ...safety } }))
    }

    setStreamingStore(
      produce((state) => {
        state.pendingInput = withSafety(state.pendingInput)
      })
    )

    const scrollSnapshot = captureChatScrollState()
    queryClient.setQueryData(
      conversationKeys.list(user()?.uid ?? "", activeKgID(), pendingSessionId),
      (oldData: InfiniteData<ConversationResponse> | undefined) => {
        if (!oldData) return oldData
        return {
          ...oldData,
          pages: oldData.pages.map((page, idx) => {
            if (idx !== 0) return page
            return {
              ...page,
              items: page.items.map((item) =>
                item.id === pendingId
                  ? { ...item, input: withSafety(item.input ?? []) }
                  : item
              ),
            }
          }),
        }
      }
    )
    restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 2 })
  }

  // Finalize the pending message by updating its ID and output in-place.
  // Keep this private so Android moderation can delay finalization until the
  // local approved-text reveal queue has drained.
  const finalizeOptimisticMessageNow = (finalizedPairId: string) => {
    const pendingId = streamingStore.pendingMessageId
    const pendingSessionId = getConversationSessionId(
      streamingStore.pendingSessionId
    )
    const pendingInput = streamingStore.pendingInput
    const streamedOutput = streamingStore.output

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

    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) => {
        const finalizedMessage: Memory = {
          id: pendingId,
          input: pendingInput,
          output: streamedOutput,
          timestamp: new Date(),
          score: 0,
          vector_distance: 0,
          depth: 0,
        }

        if (!oldData) {
          return {
            pages: [{ items: [finalizedMessage], nextCursor: "" }],
            pageParams: [""],
          }
        }

        let foundPending = false

        const nextData = {
          ...oldData,
          pages: oldData.pages.map((page, idx) => {
            if (idx === 0) {
              // Update output in-place, keep temp ID for DOM stability
              return {
                ...page,
                items: page.items.map((item) => {
                  if (item.id === pendingId) {
                    foundPending = true
                    return {
                      ...item,
                      output: streamedOutput,
                    }
                  }
                  return item
                }),
              }
            }
            return page
          }),
        }

        if (foundPending) return nextData

        return {
          ...nextData,
          pages: [
            {
              ...nextData.pages[0],
              items: [finalizedMessage, ...(nextData.pages[0]?.items ?? [])],
            },
            ...nextData.pages.slice(1),
          ],
        }
      }
    )

    // Phase 2: Deferred ID swap — update the temp ID to the real pair ID
    // after the DOM has settled. This causes a <For> row swap, but since
    // the content is already rendered, the height doesn't change and
    // scrollTop is stable.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        queryClient.setQueryData(
          queryKey,
          (oldData: InfiniteData<ConversationResponse> | undefined) => {
            if (!oldData) return oldData
            return {
              ...oldData,
              pages: oldData.pages.map((page, idx) => {
                if (idx === 0) {
                  return {
                    ...page,
                    items: page.items.map((item) =>
                      item.id === pendingId
                        ? { ...item, id: finalizedPairId }
                        : item
                    ),
                  }
                }
                return page
              }),
            }
          }
        )
        restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 1 })
      })
    })

    // Clear streaming state immediately - user message DOM is stable,
    // only the assistant message DOM updates (no destruction/recreation)
    setStreamingStore({
      pendingMessageId: null,
      pendingSessionId: null,
      pendingInput: [],
      output: [],
      pendingModerationText: "",
      approvedModerationText: "",
      generatedImagePartial: undefined,
      rollbackData: null,
    })

    restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 2 })
  }

  const finalizeOptimisticMessage = (finalizedPairId: string) => {
    if (streamingStore.approvedModerationText) {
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

    setStreamingStore(
      produce((state) => {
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
    )
  }

  const setImageCompleted = (
    toolCallId: string,
    url: string,
    title: string,
    metadata: Record<string, unknown> = {}
  ) => {
    if (!url || !toolCallId) return

    setStreamingStore(
      produce((state) => {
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
    )
  }

  const addToolCalls = (toolCalls: ToolCallInfo[]) => {
    if (!toolCalls || toolCalls.length === 0) return

    setStreamingStore(
      produce((state) => {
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
    )
  }

  const addToolCallProgress = (toolCallData: ToolCallProgressData) => {
    if (!toolCallData) return
    if (!streamingStore.pendingMessageId) return

    const output = streamingStore.output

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

    setStreamingStore(
      produce((state) => {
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
    )
  }

  const addReasoningContent = (reasoningContent: string) => {
    if (!reasoningContent) return

    setStreamingStore(
      produce((state) => {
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
    )
  }

  const setReasoningComplete = () => {
    setStreamingStore(
      produce((state) => {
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
    )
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

    setStreamingStore(
      produce((state) => {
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
    )
  }

  const addToolResult = (toolResult: { id: string; output: string }) => {
    if (!toolResult || !toolResult.id) return

    setStreamingStore(
      produce((state) => {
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
              if (
                !outputItem.toolCall.args &&
                outputItem.toolCall.rawArguments
              ) {
                outputItem.toolCall.args = outputItem.toolCall.rawArguments
              }
              outputItem.toolCall.rawArguments = undefined
            }
            break
          }
        }
      })
    )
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
