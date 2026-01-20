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
  type MemoryUpdatedEventDetail,
  onMemoryUpdated,
} from "@/lib/memoryEvents"
import { useAuth } from "./useAuth"

// Zod schema for conversation list response
export const ConversationResponseSchema = z.object({
  items: z.array(MemorySchema),
  nextCursor: z.string(),
})
type ConversationResponse = z.infer<typeof ConversationResponseSchema>

// Query key factory for consistent cache keys
const conversationKeys = {
  list: (uid: string) => ["conversations", uid] as const,
} as const

export interface OptimisticMemory extends Memory {
  isOptimistic?: boolean
  // Progressive image generation support
  generatedImagePartial?: string
}

// Data needed to restore user input when stopping a stream
export interface RollbackData {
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

interface ConversationContextType {
  messages: Accessor<Memory[]>
  optimisticMessage: Accessor<OptimisticMemory | null>
  isLoading: InfiniteQueryResult["isLoading"]
  isFetchingNextPage: InfiniteQueryResult["isFetchingNextPage"]
  hasNextPage: boolean
  hasUnrevealedPages: boolean
  fetchNextPage: () => void
  refetch: InfiniteQueryResult["refetch"]
  addOptimisticMessage: (
    input: PromptV2Content[],
    rollbackData?: RollbackData
  ) => string
  updateOptimisticResponse: (responseChunk: string) => void
  finalizeOptimisticMessage: (finalizedPairId: string) => void
  rollbackOptimisticMessage: () => RollbackData | null
  setImagePartial: (index: number, b64: string) => void
  setImageCompleted: (toolCallId: string, url: string, title: string) => void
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
    }>
  }) => void
  cancelPrompt: () => Promise<boolean>
}

const ConversationContext = createContext<ConversationContextType | null>(null)

export function ConversationProvider(props: { children: JSX.Element }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // Wrap nullable value in an object for store compatibility
  const [optimisticStore, setOptimisticStore] = createStore<{
    current: OptimisticMemory | null
    rollbackData: RollbackData | null
  }>({ current: null, rollbackData: null })

  // Create accessor for backward compatibility with consumers
  const optimisticMessage = () => optimisticStore.current
  let refetchTimer: ReturnType<typeof setTimeout> | undefined

  // Clean up any pending refetch timer on unmount
  onCleanup(() => {
    if (refetchTimer) clearTimeout(refetchTimer)
  })

  // Don't destructure - keep as single object to maintain SolidJS store reactivity
  // Note: Token removed from queryKey to prevent query invalidation when Firebase refreshes token.
  // Token is still used in queryFn for authorization.
  const query = useInfiniteQuery<ConversationResponse>(() => ({
    queryKey: conversationKeys.list(user()?.uid ?? ""),
    queryFn: async ({ pageParam }) => {
      const uid = user()?.uid
      if (!uid) {
        throw new Error("No user ID found")
      }
      const params = new URLSearchParams({ limit: "5" })
      if (pageParam) {
        params.set("cursor", pageParam as string)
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

  // Access query.data inside createMemo, only including visible pages
  const messages = createMemo(() => {
    const pages = query.data?.pages ?? []
    const visiblePages = pages.slice(0, visiblePageCount())
    return visiblePages.flatMap((page) => page.items)
  })

  // Helper to check if there are more cached pages to reveal
  // Not a memo - computed fresh each call to ensure reactive tracking
  const checkHasUnrevealedPages = () => {
    const totalPages = query.data?.pages.length ?? 0
    return visiblePageCount() < totalPages
  }

  // Smart "load more" that reveals cached pages first, then fetches from server
  const loadMore = () => {
    if (checkHasUnrevealedPages()) {
      // Reveal one more cached page
      setVisiblePageCount((prev) => prev + 1)
    } else if (query.hasNextPage) {
      // Fetch from server AND increment visiblePageCount so new page is shown
      // (slice handles visiblePageCount > pages.length gracefully)
      setVisiblePageCount((prev) => prev + 1)
      query.fetchNextPage()
    }
  }

  // Listen for memory updates (deletions) and invalidate conversation query
  createEffect(() => {
    const handleMemoryUpdate = (
      event: CustomEvent<MemoryUpdatedEventDetail>
    ) => {
      // Only invalidate on deletions - new messages are already in cache via finalizeOptimisticMessage
      if (event.detail?.action === "deleted") {
        queryClient.invalidateQueries({
          queryKey: conversationKeys.list(user()?.uid ?? ""),
        })
      }
    }

    if (user()?.uid) {
      return onMemoryUpdated(handleMemoryUpdate)
    }
  })

  // Add a new optimistic message pair (user prompt + empty assistant response)
  const addOptimisticMessage = (
    input: PromptV2Content[],
    rollbackData?: RollbackData
  ): string => {
    const timestamp = Date.now()
    const tempPairId = `optimistic-${timestamp}`

    const newOptimisticMessage: OptimisticMemory = {
      id: tempPairId,
      // New v2 structure only
      input: input,
      output: [],
      timestamp: new Date(timestamp),
      isOptimistic: true,
      score: 0,
      vector_distance: 0,
      depth: 0,
    }

    setOptimisticStore({
      current: newOptimisticMessage,
      rollbackData: rollbackData ?? null,
    })
    return tempPairId
  }

  // Roll back optimistic message and return user input data for restoration
  const rollbackOptimisticMessage = (): RollbackData | null => {
    const rollbackData = optimisticStore.rollbackData
    setOptimisticStore({ current: null, rollbackData: null })
    return rollbackData
  }

  // Update the streaming response of an optimistic message
  const updateOptimisticResponse = (responseChunk: string) => {
    setOptimisticStore(
      produce((state) => {
        if (!state.current) return

        const output = state.current.output || []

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
    )
  }

  // Finalize an optimistic message by setting its final response
  const finalizeOptimisticMessage = (finalizedPairId: string) => {
    const prev = optimisticStore.current

    if (!prev) {
      // Rare edge case: no optimistic message to finalize
      // Fall back to refetching the latest page after a delay
      console.warn(
        "[finalizeOptimisticMessage] No optimistic message to finalize, scheduling refetch in 1s",
        { finalizedPairId, userId: user()?.uid }
      )
      refetchTimer = setTimeout(() => {
        query.refetch()
        refetchTimer = undefined
      }, 1000)
      return
    }

    // Convert optimistic message to final Memory format
    const finalizedMessage: Memory = {
      id: finalizedPairId, // Use the finalized pairId instead of optimistic ID
      input: prev.input,
      output: prev.output,
      timestamp: prev.timestamp,
      score: prev.score,
      vector_distance: prev.vector_distance,
      depth: prev.depth,
    }

    // Update the cached data directly without refetching
    queryClient.setQueryData(
      conversationKeys.list(user()?.uid ?? ""),
      (oldData: InfiniteData<ConversationResponse> | undefined) => {
        if (!oldData) return oldData

        // Add the finalized message to the first page (most recent)
        if (oldData.pages.length === 0) {
          // If no pages exist, create the first page
          return {
            ...oldData,
            pages: [{ items: [finalizedMessage], nextCursor: "" }],
          }
        }

        // Check if the finalized message already exists in the first page (React Strict Mode)
        const messageExists = oldData.pages[0].items.some(
          (item) => item.id === finalizedPairId
        )
        if (messageExists) {
          // Message already exists, return old data without modification
          return oldData
        }

        // Create new pages array with only the first page modified
        const newPages = [
          {
            ...oldData.pages[0],
            items: [finalizedMessage, ...oldData.pages[0].items],
          },
          ...oldData.pages.slice(1), // Keep other pages as-is (shallow copy is fine)
        ]

        return { ...oldData, pages: newPages }
      }
    )

    // Clear the optimistic message after a microtask to ensure the query update
    // has propagated first, preventing the brief intermediate state where neither
    // optimistic nor server message is rendered (which causes layout shift)
    queueMicrotask(() => {
      setOptimisticStore({ current: null, rollbackData: null })
    })
  }

  // Image generation progressive updates (partial frames)
  const setImagePartial = (_index: number, b64: string) => {
    if (!b64) return
    const dataUrl = `data:image/png;base64,${b64}`

    setOptimisticStore(
      produce((state) => {
        if (!state.current) return

        const output = state.current.output || []

        // Find and update the most recent tool_result_image block
        for (let i = output.length - 1; i >= 0; i--) {
          if (output[i].type === "tool_result_image") {
            output[i].content = dataUrl
            state.current.generatedImagePartial = undefined
            return
          }
        }

        // If no tool_result_image block exists yet, create one
        // This can happen if image.partial arrives before tool.call.completed
        const toolResultImageContent: ContentV2 = {
          type: "tool_result_image",
          content: dataUrl,
          toolCallResponse: {
            id: "", // Will be set when tool call completes
            output: JSON.stringify({ title: "Image" }),
          },
        }

        output.push(toolResultImageContent)
        state.current.generatedImagePartial = undefined
      })
    )
  }

  const setImageCompleted = (
    toolCallId: string,
    url: string,
    title: string
  ) => {
    if (!url || !toolCallId) return

    setOptimisticStore(
      produce((state) => {
        if (!state.current) return

        const output = state.current.output || []

        // Find and update the tool_result_image block with final image
        for (let i = output.length - 1; i >= 0; i--) {
          if (
            output[i].type === "tool_result_image" &&
            output[i].toolCallResponse?.id === toolCallId
          ) {
            const metadata = { title }
            output[i].content = url // Presigned URL (will be replaced with downloadURL on save)
            output[i].toolCallResponse = {
              id: toolCallId,
              output: JSON.stringify(metadata),
            }
            state.current.generatedImagePartial = undefined
            return
          }
        }

        // If not found, create new tool_result_image block
        const metadata = { title }
        const toolResultImageContent: ContentV2 = {
          type: "tool_result_image",
          content: url,
          toolCallResponse: {
            id: toolCallId,
            output: JSON.stringify(metadata),
          },
        }
        output.push(toolResultImageContent)
        state.current.generatedImagePartial = undefined
      })
    )
  }

  const addToolCalls = (toolCalls: ToolCallInfo[]) => {
    if (!toolCalls || toolCalls.length === 0) return

    setOptimisticStore(
      produce((state) => {
        if (!state.current) return

        const output = state.current.output || []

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

    setOptimisticStore(
      produce((state) => {
        if (!state.current) return

        const output = state.current.output || []

        // Strategy: First event has ID+name → create block
        // Subsequent events have no ID → append to most recent block
        if (toolCallData.id) {
          // First event with ID - check if already exists to prevent duplicates in Strict Mode
          const exists = output.some(
            (c) => c.type === "tool_call" && c.toolCall?.id === toolCallData.id
          )
          if (exists) return

          // Create new tool call block
          const toolCallContentEntry: ContentV2 = {
            type: "tool_call",
            content: "",
            toolCall: {
              id: toolCallData.id,
              name: toolCallData.name || "",
              args: {},
              rawArguments: toolCallData.arguments || "",
            },
          }
          output.push(toolCallContentEntry)
        } else {
          // No ID - append arguments to the most recent tool call
          const lastIndex = output.length - 1
          if (lastIndex >= 0 && output[lastIndex]?.type === "tool_call") {
            const currentArgs = output[lastIndex].toolCall?.rawArguments || ""
            const newArgs = toolCallData.arguments || ""

            // Check if this delta was already appended (Strict Mode protection)
            if (currentArgs.endsWith(newArgs)) return

            if (output[lastIndex].toolCall) {
              output[lastIndex].toolCall!.rawArguments = currentArgs + newArgs
            }
          }
        }
      })
    )
  }

  const addToolCallCompleted = (id: string, name: string) => {
    if (!id) return

    setOptimisticStore(
      produce((state) => {
        if (!state.current) return

        const output = state.current.output || []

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
                toolCall.args = toolCallArgs
              } catch {
                // Keep rawArguments if parsing fails
              }
            } else if (toolCall?.args) {
              toolCallArgs = toolCall.args
            }
            break
          }
        }

        // For create_image tool, create tool_result_image block immediately so partial images can go inside
        if (name === "create_image" && toolCallIndex >= 0) {
          const title = (toolCallArgs.title ||
            toolCallArgs.prompt ||
            "Image") as string
          const metadata = { title }
          const toolResultImageContent: ContentV2 = {
            type: "tool_result_image",
            content: "", // Will be set when image.completed arrives
            toolCallResponse: {
              id: id,
              output: JSON.stringify(metadata),
            },
          }
          output.push(toolResultImageContent)

          // Auto-collapse the tool call now that result is created
          const toolCall = output[toolCallIndex]?.toolCall
          if (toolCall) {
            toolCall.rawArguments = undefined
          }
        }
      })
    )
  }

  const addReasoningContent = (reasoningContent: string) => {
    if (!reasoningContent) return

    setOptimisticStore(
      produce((state) => {
        if (!state.current) return

        const output = state.current.output || []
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
    setOptimisticStore(
      produce((state) => {
        if (!state.current) return

        const output = state.current.output || []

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
    }>
  }) => {
    if (!seedMemories?.memories || seedMemories.memories.length === 0) return

    setOptimisticStore(
      produce((state) => {
        if (!state.current) return

        const output = state.current.output || []

        // Create seed memories content part
        const seedMemoriesContent: ContentV2 = {
          type: "seed_memories",
          content: JSON.stringify(seedMemories),
        }

        // Insert seed memories at the beginning of output (before reasoning/content)
        output.unshift(seedMemoriesContent)
        state.current.output = output
      })
    )
  }

  const addToolResult = (toolResult: { id: string; output: string }) => {
    if (!toolResult || !toolResult.id) return

    setOptimisticStore(
      produce((state) => {
        if (!state.current) return

        const output = state.current.output || []

        // Check if this is a tool_result_image (already created)
        const isImageResult = output.some(
          (part) =>
            part.type === "tool_result_image" &&
            part.toolCallResponse?.id === toolResult.id
        )

        if (!isImageResult) {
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
              outputItem.toolCall.rawArguments = undefined
            }
            break
          }
        }
      })
    )
  }

  // Use getters for query properties to maintain SolidJS reactivity
  const value = {
    messages,
    optimisticMessage,
    get isLoading() {
      return query.isLoading
    },
    get isFetchingNextPage() {
      return query.isFetchingNextPage
    },
    get hasNextPage() {
      // Compute fresh: has unrevealed cached pages OR has more on server
      const totalPages = query.data?.pages.length ?? 0
      return visiblePageCount() < totalPages || query.hasNextPage
    },
    get hasUnrevealedPages() {
      // Compute fresh: more cached pages than currently visible
      const totalPages = query.data?.pages.length ?? 0
      return visiblePageCount() < totalPages
    },
    fetchNextPage: loadMore,
    refetch: query.refetch,
    addOptimisticMessage,
    updateOptimisticResponse,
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
