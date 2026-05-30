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
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  captureChatScrollState,
  restoreReaderScrollAfterLayout,
} from "@/lib/chat-scroll"
import {
  type MemoryUpdatedEventDetail,
  onMemoryUpdated,
} from "@/lib/memoryEvents"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "./useThreads"

// Zod schema for conversation list response
// Note: nextCursor uses omitempty in Go, so it's omitted when empty (no more pages)
export const ConversationResponseSchema = z.object({
  items: z.array(MemorySchema),
  nextCursor: z.string().optional().default(""),
})
type ConversationResponse = z.infer<typeof ConversationResponseSchema>

// Query key factory for consistent cache keys
const conversationKeys = {
  list: (uid: string, sessionId: string) =>
    ["conversations", uid, sessionId] as const,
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

interface StreamingEntry {
  pendingMessageId: string | null
  pendingSessionId: string | null
  pendingInput: PromptV2Content[]
  output: ContentV2[]
  generatedImagePartial?: string
  rollbackData: RollbackData | null
}

// Streaming assistant state - only the assistant response is streaming,
// the user message is already in the cache
export interface StreamingAssistant {
  pendingMessageId: string // temp ID of message in cache
  output: ContentV2[]
  generatedImagePartial?: string
  /** Live streaming args by tool call ID — signal-backed for guaranteed reactivity */
  streamingArgs: Accessor<Map<string, string>>
}

interface ConversationContextType {
  messages: Accessor<Memory[]>
  streamingAssistant: Accessor<StreamingAssistant | null>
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
  setRollbackData: (
    data: RollbackData | null,
    sessionId?: string | null
  ) => void
  addOptimisticMessage: (
    input: PromptV2Content[],
    sessionId?: string | null
  ) => string
  updateOptimisticResponse: (
    responseChunk: string,
    sessionId?: string | null
  ) => void
  finalizeOptimisticMessage: (
    finalizedPairId: string,
    sessionId?: string | null
  ) => void
  completeOptimisticMessageWithoutPair: (sessionId?: string | null) => boolean
  invalidateConversation: (sessionId?: string | null) => void
  invalidateAllConversations: () => void
  rollbackOptimisticMessage: (sessionId?: string | null) => RollbackData | null
  setImagePartial: (
    toolCallId: string,
    index: number,
    b64: string,
    sessionId?: string | null
  ) => void
  setImageCompleted: (
    toolCallId: string,
    url: string,
    title: string,
    metadata?: Record<string, unknown>,
    sessionId?: string | null
  ) => void
  addToolCalls: (toolCalls: ToolCallInfo[], sessionId?: string | null) => void
  addToolCallProgress: (
    toolCallData: ToolCallProgressData,
    sessionId?: string | null
  ) => void
  addToolCallCompleted: (
    id: string,
    name: string,
    sessionId?: string | null
  ) => void
  addToolResult: (
    toolResult: { id: string; output: string },
    sessionId?: string | null
  ) => void
  addReasoningContent: (
    reasoningContent: string,
    sessionId?: string | null
  ) => void
  setReasoningComplete: (sessionId?: string | null) => void
  addSeedMemories: (
    seedMemories: {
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
    },
    sessionId?: string | null
  ) => void
  isSessionStreaming: (sessionId?: string | null) => boolean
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

const ConversationContext = createContext<ConversationContextType | null>(null)
const emptyStreamingArgs = new Map<string, string>()
let optimisticMessageCounter = 0

export function ConversationProvider(props: { children: JSX.Element }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { activeThreadId, touchSession } = useThreads()
  const getConversationSessionId = (sessionId?: string | null) =>
    sessionId ?? "main"
  const currentConversationSessionId = () => activeThreadId() ?? "main"

  const emptyStreamingEntry = (sessionId?: string | null): StreamingEntry => ({
    pendingMessageId: null,
    pendingSessionId: sessionId ?? null,
    pendingInput: [],
    output: [],
    rollbackData: null,
  })

  // Streaming assistant store - keyed by session so two agents can stream from
  // this device without overwriting each other's optimistic response.
  const [streamingStore, setStreamingStore] = createStore<{
    bySession: Record<string, StreamingEntry>
  }>({ bySession: {} })

  const streamingEntryFor = (sessionId?: string | null) =>
    streamingStore.bySession[getConversationSessionId(sessionId)]

  const activeStreamingEntry = () =>
    streamingStore.bySession[currentConversationSessionId()]

  const isSessionStreaming = (sessionId: string | null = activeThreadId()) =>
    !!streamingStore.bySession[getConversationSessionId(sessionId)]
      ?.pendingMessageId

  const hasActivePendingMessage = () => {
    return !!activeStreamingEntry()?.pendingMessageId
  }

  // Signal-backed map for live streaming tool call args
  // Store proxy reactivity may not propagate through <For> + memo chains for deeply nested
  // property mutations, so we use a plain signal that's guaranteed to trigger re-renders.
  const [streamingArgsBySession, setStreamingArgsBySession] = createSignal<
    Record<string, Map<string, string>>
  >({})
  const streamingArgsForSession = (sessionId: string) => () =>
    streamingArgsBySession()[sessionId] ?? emptyStreamingArgs
  const setStreamingArgsForSession = (
    sessionId: string,
    args: Map<string, string>
  ) => {
    setStreamingArgsBySession((prev) => ({ ...prev, [sessionId]: args }))
  }
  const clearStreamingArgsForSession = (sessionId: string) => {
    setStreamingArgsBySession((prev) => {
      const next = { ...prev }
      delete next[sessionId]
      return next
    })
  }
  const updateStreamingEntry = (
    sessionId: string | null | undefined,
    updater: (entry: StreamingEntry) => void
  ) => {
    const key = getConversationSessionId(sessionId)
    if (!streamingStore.bySession[key]?.pendingMessageId) return false
    setStreamingStore("bySession", key, produce(updater))
    return true
  }

  // Create accessor for consumers
  const streamingAssistant = (): StreamingAssistant | null => {
    const sessionId = currentConversationSessionId()
    const entry = streamingStore.bySession[sessionId]
    if (!entry?.pendingMessageId) return null
    return {
      pendingMessageId: entry.pendingMessageId,
      output: entry.output,
      generatedImagePartial: entry.generatedImagePartial,
      streamingArgs: streamingArgsForSession(sessionId),
    }
  }
  let refetchTimer: ReturnType<typeof setTimeout> | undefined

  // Clean up any pending refetch timer on unmount
  onCleanup(() => {
    if (refetchTimer) clearTimeout(refetchTimer)
  })

  // Don't destructure - keep as single object to maintain SolidJS store reactivity
  // Note: Token removed from queryKey to prevent query invalidation when Firebase refreshes token.
  // Token is still used in queryFn for authorization.
  const query = useInfiniteQuery<ConversationResponse>(() => ({
    queryKey: conversationKeys.list(
      user()?.uid ?? "",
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
    // Performance: Show cached data immediately without blocking on refetch
    placeholderData: (previousData) => previousData,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    // Prevent refetch when SSE stream closes (browser fires reconnect event)
    refetchOnReconnect: false,
  }))

  // Progressive reveal: track how many pages to display (start with 1 = newest page only)
  const [visiblePageCount, setVisiblePageCount] = createSignal(1)

  // Reset visiblePageCount when user changes
  createEffect(
    on(
      () => user()?.uid,
      () => {
        setVisiblePageCount(1)
      }
    )
  )

  // Access query.data inside createMemo, only including visible pages.
  const rawMessages = createMemo(() => {
    const pages =
      query.isLoading || query.isPending ? [] : (query.data?.pages ?? [])
    const visiblePages = pages.slice(0, visiblePageCount())
    return visiblePages.flatMap((page) => page.items)
  })

  const [stableMessagesSessionId, setStableMessagesSessionId] = createSignal(
    currentConversationSessionId()
  )
  const [stableMessages, setStableMessages] = createSignal<Memory[]>([])

  createEffect(
    on(currentConversationSessionId, (sessionId) => {
      setStableMessagesSessionId(sessionId)
      setStableMessages([])
    })
  )

  createEffect(() => {
    if (query.isLoading || query.isPending) return
    if (
      !query.data &&
      stableMessagesSessionId() === currentConversationSessionId() &&
      stableMessages().length > 0
    ) {
      return
    }
    setStableMessagesSessionId(currentConversationSessionId())
    setStableMessages(rawMessages())
  })

  const messages = createMemo(() => {
    const currentSessionId = currentConversationSessionId()
    const isQueryPending = query.isLoading || query.isPending
    const items =
      isQueryPending &&
      stableMessagesSessionId() === currentSessionId &&
      stableMessages().length > 0
        ? stableMessages()
        : isQueryPending
          ? []
          : rawMessages()
    const streamEntry = streamingStore.bySession[currentSessionId]
    const pendingId = streamEntry?.pendingMessageId
    if (!pendingId) return items

    if (items.some((item) => item.id === pendingId)) return items

    return [
      {
        id: pendingId,
        input: streamEntry.pendingInput,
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
      // Reveal one more cached page
      setVisiblePageCount((prev) => prev + 1)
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

  const invalidateConversation = (
    sessionId: string | null = activeThreadId()
  ) => {
    const uid = user()?.uid
    if (!uid) return
    queryClient.invalidateQueries({
      queryKey: conversationKeys.list(uid, getConversationSessionId(sessionId)),
    })
  }

  const invalidateAllConversations = () => {
    const uid = user()?.uid
    if (!uid) return
    queryClient.invalidateQueries({ queryKey: ["conversations", uid] })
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
        conversationKeys.list(uid, activeThreadId() ?? "main"),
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
  const setRollbackData = (
    data: RollbackData | null,
    sessionId: string | null = activeThreadId()
  ) => {
    const cacheSessionId = getConversationSessionId(sessionId)
    const currentEntry =
      streamingEntryFor(sessionId) ?? emptyStreamingEntry(sessionId)
    setStreamingStore("bySession", cacheSessionId, {
      ...currentEntry,
      rollbackData: data,
    })
  }

  // Add a new message to cache immediately (user message is stable, not optimistic)
  // Only the assistant response is streaming/optimistic
  // Note: rollbackData should already be set via setRollbackData() before calling this
  const addOptimisticMessage = (
    input: PromptV2Content[],
    sessionId: string | null = activeThreadId()
  ): string => {
    const timestamp = Date.now()
    const tempPairId = `pending-${timestamp}-${++optimisticMessageCounter}`
    const cacheSessionId = getConversationSessionId(sessionId)
    const rollbackData =
      streamingStore.bySession[cacheSessionId]?.rollbackData ?? null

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

    const queryKey = conversationKeys.list(user()?.uid ?? "", cacheSessionId)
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

    // Initialize streaming state for the assistant response.
    setStreamingArgsForSession(cacheSessionId, new Map())
    setStreamingStore("bySession", cacheSessionId, {
      pendingMessageId: tempPairId,
      pendingSessionId: sessionId,
      pendingInput: input,
      output: [],
      generatedImagePartial: undefined,
      rollbackData,
    })

    return tempPairId
  }

  // Roll back pending message and return user input data for restoration
  const rollbackOptimisticMessage = (
    sessionId: string | null = activeThreadId()
  ): RollbackData | null => {
    const cacheSessionId = getConversationSessionId(sessionId)
    const entry = streamingStore.bySession[cacheSessionId]
    const rollbackData = entry?.rollbackData ?? null
    const pendingId = entry?.pendingMessageId

    // Remove pending message from cache
    if (pendingId) {
      queryClient.setQueryData(
        conversationKeys.list(user()?.uid ?? "", cacheSessionId),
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
    }

    // Clear streaming state
    setStreamingStore("bySession", cacheSessionId, emptyStreamingEntry(null))
    clearStreamingArgsForSession(cacheSessionId)

    return rollbackData
  }

  // Update the streaming response
  const updateOptimisticResponse = (
    responseChunk: string,
    sessionId: string | null = activeThreadId()
  ) => {
    updateStreamingEntry(sessionId, (state) => {
      const output = state.output

      // If no output yet, create first text content
      if (output.length === 0) {
        output.push({ type: "text" as const, content: responseChunk })
        return
      }

      const lastItem = output[output.length - 1]

      // If last item is text, append to it
      if (lastItem?.type === "text") {
        lastItem.content += responseChunk
        return
      }

      // If last item is not text (e.g., tool call), append new text content
      output.push({ type: "text" as const, content: responseChunk })
    })
  }

  // Finalize the pending message by updating its ID and output in-place
  const finalizeOptimisticMessage = (
    finalizedPairId: string,
    sessionId: string | null = activeThreadId()
  ) => {
    const cacheSessionId = getConversationSessionId(sessionId)
    const entry = streamingStore.bySession[cacheSessionId]
    const pendingId = entry?.pendingMessageId
    const pendingInput = entry?.pendingInput ?? []
    const streamedOutput = entry?.output ?? []

    if (!pendingId) {
      // Rare edge case: no pending message to finalize
      // Fall back to refetching the latest page after a delay
      console.warn(
        "[finalizeOptimisticMessage] No pending message to finalize, scheduling refetch in 1s",
        { finalizedPairId, userId: user()?.uid }
      )
      refetchTimer = setTimeout(() => {
        queryClient.invalidateQueries({
          queryKey: conversationKeys.list(user()?.uid ?? "", cacheSessionId),
        })
        refetchTimer = undefined
      }, 1000)
      return
    }

    // Capture scroll before DOM updates — finalize clears streaming state and
    // swaps message rows, which can clamp scrollTop to 0 while reading history.
    const shouldPreserveScroll =
      cacheSessionId === currentConversationSessionId()
    const scrollSnapshot = shouldPreserveScroll
      ? captureChatScrollState()
      : null

    // Phase 1: Update the pending message output but KEEP the temp ID.
    // Changing the ID here would cause <For each={messageIds()}> to destroy
    // and recreate the DOM node, which clamps scrollTop and causes a visible
    // jump to the top of the feed. By keeping the temp ID, the <For> sees
    // no change in its items — only the message data (output) updates.
    const queryKey = conversationKeys.list(user()?.uid ?? "", cacheSessionId)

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
        if (scrollSnapshot) {
          restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 1 })
        }
      })
    })

    // Clear streaming state immediately - user message DOM is stable,
    // only the assistant message DOM updates (no destruction/recreation)
    setStreamingStore("bySession", cacheSessionId, emptyStreamingEntry(null))
    clearStreamingArgsForSession(cacheSessionId)

    if (scrollSnapshot) {
      restoreReaderScrollAfterLayout(scrollSnapshot, { frames: 2 })
    }
  }

  const completeOptimisticMessageWithoutPair = (
    sessionId: string | null = activeThreadId()
  ) => {
    const cacheSessionId = getConversationSessionId(sessionId)
    const entry = streamingStore.bySession[cacheSessionId]
    const pendingId = entry?.pendingMessageId
    if (!pendingId) return false

    const pendingInput = entry?.pendingInput ?? []
    const streamedOutput = entry?.output ?? []
    const queryKey = conversationKeys.list(user()?.uid ?? "", cacheSessionId)
    queryClient.setQueryData(
      queryKey,
      (oldData: InfiniteData<ConversationResponse> | undefined) => {
        const completedMessage: Memory = {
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
            pages: [{ items: [completedMessage], nextCursor: "" }],
            pageParams: [""],
          }
        }
        let foundPending = false
        const nextData = {
          ...oldData,
          pages: oldData.pages.map((page, idx) => {
            if (idx !== 0) return page
            return {
              ...page,
              items: page.items.map((item) => {
                if (item.id !== pendingId) return item
                foundPending = true
                return { ...item, output: streamedOutput }
              }),
            }
          }),
        }
        if (foundPending) return nextData
        return {
          ...nextData,
          pages: [
            {
              ...nextData.pages[0],
              items: [completedMessage, ...(nextData.pages[0]?.items ?? [])],
            },
            ...nextData.pages.slice(1),
          ],
        }
      }
    )
    setStreamingStore("bySession", cacheSessionId, emptyStreamingEntry(null))
    clearStreamingArgsForSession(cacheSessionId)
    if (refetchTimer) clearTimeout(refetchTimer)
    refetchTimer = setTimeout(() => {
      invalidateConversation(cacheSessionId)
      refetchTimer = undefined
    }, 250)
    return true
  }

  // Image generation progressive updates (partial frames)
  const setImagePartial = (
    toolCallId: string,
    _index: number,
    b64: string,
    sessionId: string | null = activeThreadId()
  ) => {
    if (!b64) return
    const dataUrl = `data:image/png;base64,${b64}`

    updateStreamingEntry(sessionId, (state) => {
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
    metadata: Record<string, unknown> = {},
    sessionId: string | null = activeThreadId()
  ) => {
    if (!url || !toolCallId) return

    updateStreamingEntry(sessionId, (state) => {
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

  const addToolCalls = (
    toolCalls: ToolCallInfo[],
    sessionId: string | null = activeThreadId()
  ) => {
    if (!toolCalls || toolCalls.length === 0) return

    updateStreamingEntry(sessionId, (state) => {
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

  const addToolCallProgress = (
    toolCallData: ToolCallProgressData,
    sessionId: string | null = activeThreadId()
  ) => {
    if (!toolCallData) return
    const cacheSessionId = getConversationSessionId(sessionId)
    const entry = streamingStore.bySession[cacheSessionId]
    if (!entry?.pendingMessageId) return

    const output = entry.output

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
      const prev =
        streamingArgsBySession()[cacheSessionId] ?? emptyStreamingArgs
      const currentArgs = prev.get(existingId) || ""
      const newArgs = toolCallData.arguments || ""

      // Skip if this delta was already appended (duplicate event protection)
      if (newArgs && currentArgs.endsWith(newArgs)) return

      const updated = currentArgs + newArgs
      const next = new Map(prev)
      next.set(existingId, updated)
      setStreamingArgsForSession(cacheSessionId, next)

      // Also update store for persistence (used after streaming completes)
      setStreamingStore(
        "bySession",
        cacheSessionId,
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
        const next = new Map(
          streamingArgsBySession()[cacheSessionId] ?? emptyStreamingArgs
        )
        next.set(toolCallData.id!, initialArgs)
        setStreamingArgsForSession(cacheSessionId, next)
      }
      updateStreamingEntry(sessionId, (state) => {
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
    }
  }

  const addToolCallCompleted = (
    id: string,
    name: string,
    sessionId: string | null = activeThreadId()
  ) => {
    if (!id) return

    updateStreamingEntry(sessionId, (state) => {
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

  const addReasoningContent = (
    reasoningContent: string,
    sessionId: string | null = activeThreadId()
  ) => {
    if (!reasoningContent) return

    updateStreamingEntry(sessionId, (state) => {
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

  const setReasoningComplete = (
    sessionId: string | null = activeThreadId()
  ) => {
    updateStreamingEntry(sessionId, (state) => {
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

  const addSeedMemories = (
    seedMemories: {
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
    },
    sessionId: string | null = activeThreadId()
  ) => {
    if (!seedMemories?.memories || seedMemories.memories.length === 0) return

    updateStreamingEntry(sessionId, (state) => {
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

  const addToolResult = (
    toolResult: { id: string; output: string },
    sessionId: string | null = activeThreadId()
  ) => {
    if (!toolResult || !toolResult.id) return

    updateStreamingEntry(sessionId, (state) => {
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

  // Use accessor functions for query properties to maintain SolidJS reactivity.
  // Getters lose reactivity when destructured; accessors are safe in all contexts.
  const value = {
    messages,
    streamingAssistant,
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
    finalizeOptimisticMessage,
    completeOptimisticMessageWithoutPair,
    invalidateConversation,
    invalidateAllConversations,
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
    isSessionStreaming,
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
