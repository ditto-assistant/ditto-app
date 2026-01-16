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
import { Memory } from "@/api/getMemories"
import { cancelPrompt, type PromptV2Content } from "@/api/LLM"
import { BASE_URL } from "@/firebaseConfig"
import {
  type MemoryUpdatedEventDetail,
  onMemoryUpdated,
} from "@/lib/memoryEvents"
import { useAuth } from "./useAuth"
import { useToken } from "./useToken"

interface ConversationResponse {
  items: Memory[]
  nextCursor: string
}

// Query key factory for consistent cache keys
const conversationKeys = {
  all: ["conversations"] as const,
  list: (uid: string) => [...conversationKeys.all, uid] as const,
}

import { ContentV2 } from "@/api/getMemories"
import { ToolCallInfo } from "@/api/LLM"

export interface OptimisticMemory extends Omit<Memory, "prompt" | "response"> {
  isOptimistic?: boolean
  // Progressive image generation support
  generatedImagePartial?: string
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
  addOptimisticMessage: (input: PromptV2Content[]) => string
  updateOptimisticResponse: (responseChunk: string) => void
  finalizeOptimisticMessage: (finalizedPairId: string) => void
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
  const { user, getToken } = useAuth()
  const queryClient = useQueryClient()
  const [optimisticMessage, setOptimisticMessage] =
    createSignal<OptimisticMemory | null>(null)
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
      const tok = await getToken()
      if (!tok) {
        throw new Error("No token found")
      }
      if (!user()?.uid) {
        throw new Error("No user ID found")
      }
      const url = new URL(
        `${BASE_URL}/api/v2/users/${user()!.uid}/conversations`
      )
      url.searchParams.set("limit", "5")
      if (pageParam) {
        url.searchParams.set("cursor", pageParam as string)
      }
      const response = await fetch(url.toString(), {
        headers: {
          Authorization: `Bearer ${tok}`,
        },
      })
      if (!response.ok) {
        throw new Error("Failed to fetch conversations")
      }
      return response.json() as Promise<ConversationResponse>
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
  const addOptimisticMessage = (input: PromptV2Content[]): string => {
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

    setOptimisticMessage(newOptimisticMessage)
    return tempPairId
  }

  // Update the streaming response of an optimistic message
  const updateOptimisticResponse = (responseChunk: string) => {
    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const currentOutput = prev.output || []
      const lastIndex = currentOutput.length - 1

      // If no output yet, create first text content
      if (currentOutput.length === 0) {
        return {
          ...prev,
          output: [{ type: "text" as const, content: responseChunk }],
        }
      }

      // If last item is text, append to it
      if (currentOutput[lastIndex]?.type === "text") {
        const updatedOutput = [...currentOutput]
        updatedOutput[lastIndex] = {
          ...updatedOutput[lastIndex],
          content: updatedOutput[lastIndex].content + responseChunk,
        }
        return {
          ...prev,
          output: updatedOutput,
        }
      }

      // If last item is not text (e.g., tool call), append new text content
      return {
        ...prev,
        output: [
          ...currentOutput,
          { type: "text" as const, content: responseChunk },
        ],
      }
    })
  }

  // Finalize an optimistic message by setting its final response
  const finalizeOptimisticMessage = (finalizedPairId: string) => {
    setOptimisticMessage((prev) => {
      if (!prev) {
        // Rare edge case: no optimistic message to finalize
        // Fall back to refetching the latest page after a delay
        console.warn(
          "[finalizeOptimisticMessage] No optimistic message to finalize, scheduling refetch in 1s",
          {
            finalizedPairId,
            userId: user()?.uid,
          }
        )
        refetchTimer = setTimeout(() => {
          query.refetch()
          refetchTimer = undefined
        }, 1000)
        return prev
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
              pages: [
                {
                  items: [finalizedMessage],
                  nextCursor: "",
                },
              ],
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

          return {
            ...oldData,
            pages: newPages,
          }
        }
      )
      return null
    })
  }

  // Image generation progressive updates (partial frames)
  const setImagePartial = (_index: number, b64: string) => {
    if (!b64) return
    const dataUrl = `data:image/png;base64,${b64}`
    setOptimisticMessage((prev) => {
      if (!prev) return prev

      // Find the most recent tool_result_image block and update its content
      const currentOutput = prev.output || []
      const updatedOutput = [...currentOutput]

      for (let i = updatedOutput.length - 1; i >= 0; i--) {
        if (updatedOutput[i].type === "tool_result_image") {
          updatedOutput[i] = {
            ...updatedOutput[i],
            content: dataUrl, // Update with partial image data URL
          }
          return {
            ...prev,
            output: updatedOutput,
            generatedImagePartial: undefined, // Clear old partial
          }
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

      return {
        ...prev,
        output: [...updatedOutput, toolResultImageContent],
        generatedImagePartial: undefined, // Clear old partial
      }
    })
  }

  const setImageCompleted = (
    toolCallId: string,
    url: string,
    title: string
  ) => {
    if (!url || !toolCallId) return
    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const currentOutput = prev.output || []
      const updatedOutput = [...currentOutput]

      // Find and update the tool_result_image block with final image
      let found = false
      for (let i = updatedOutput.length - 1; i >= 0; i--) {
        if (
          updatedOutput[i].type === "tool_result_image" &&
          updatedOutput[i].toolCallResponse?.id === toolCallId
        ) {
          const metadata = { title }
          updatedOutput[i] = {
            ...updatedOutput[i],
            content: url, // Presigned URL (will be replaced with downloadURL on save)
            toolCallResponse: {
              id: toolCallId,
              output: JSON.stringify(metadata),
            },
          }
          found = true
          break
        }
      }

      // If not found, create new tool_result_image block
      if (!found) {
        const metadata = { title }
        const toolResultImageContent: ContentV2 = {
          type: "tool_result_image",
          content: url,
          toolCallResponse: {
            id: toolCallId,
            output: JSON.stringify(metadata),
          },
        }
        updatedOutput.push(toolResultImageContent)
      }

      return {
        ...prev,
        generatedImagePartial: undefined, // Clear the partial when final image arrives
        output: updatedOutput,
      }
    })
  }

  const addToolCalls = (toolCalls: ToolCallInfo[]) => {
    if (!toolCalls || toolCalls.length === 0) return
    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const currentOutput = prev.output || []
      const updatedOutput = [...currentOutput]

      // For each finished tool call, find the corresponding streaming block and finalize it
      for (let i = 0; i < toolCalls.length; i++) {
        let existingIndex = -1
        for (let j = 0; j < updatedOutput.length; j++) {
          if (
            updatedOutput[j].type === "tool_call" &&
            updatedOutput[j].toolCall?.id === toolCalls[i].id
          ) {
            existingIndex = j
            break
          }
        }

        if (existingIndex >= 0 && updatedOutput[existingIndex].toolCall) {
          // Update existing streaming tool call with final parsed args
          updatedOutput[existingIndex].toolCall!.args = toolCalls[i].args
        } else {
          // Create new tool call block if it doesn't exist (fallback)
          const toolCallContent: ContentV2 = {
            type: "tool_call",
            content: "",
            toolCall: {
              id: toolCalls[i].id,
              name: toolCalls[i].name,
              args: toolCalls[i].args,
            },
          }
          updatedOutput.push(toolCallContent)
        }
      }

      return {
        ...prev,
        output: updatedOutput,
      }
    })
  }

  const addToolCallProgress = (toolCallData: ToolCallProgressData) => {
    if (!toolCallData) return

    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const currentOutput = prev.output || []
      const lastIndex = currentOutput.length - 1

      // Strategy: First event has ID+name → create block
      // Subsequent events have no ID → append to most recent block
      if (toolCallData.id) {
        // First event with ID - check if already exists to prevent duplicates in Strict Mode
        const exists = currentOutput.some(
          (c) => c.type === "tool_call" && c.toolCall?.id === toolCallData.id
        )
        if (exists) {
          // Already created, skip
          return prev
        }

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

        return {
          ...prev,
          output: [...currentOutput, toolCallContentEntry],
        }
      } else {
        // No ID - append arguments to the most recent tool call
        if (lastIndex >= 0 && currentOutput[lastIndex]?.type === "tool_call") {
          const currentArgs =
            currentOutput[lastIndex].toolCall?.rawArguments || ""
          const newArgs = toolCallData.arguments || ""

          // Check if this delta was already appended (Strict Mode protection)
          if (currentArgs.endsWith(newArgs)) {
            // Already appended, skip
            return prev
          }

          const updatedOutput = [...currentOutput]
          if (updatedOutput[lastIndex].toolCall) {
            updatedOutput[lastIndex].toolCall.rawArguments =
              currentArgs + newArgs
          }

          return {
            ...prev,
            output: updatedOutput,
          }
        } else {
          // No recent tool call
          return prev
        }
      }
    })
  }

  const addToolCallCompleted = (id: string, name: string) => {
    if (!id) return

    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const currentOutput = prev.output || []
      const updatedOutput = [...currentOutput]

      // Find the tool call with matching ID and mark it as completed
      let toolCallIndex = -1
      let toolCallArgs: Record<string, unknown> = {}
      for (let i = 0; i < updatedOutput.length; i++) {
        if (
          updatedOutput[i].type === "tool_call" &&
          updatedOutput[i].toolCall?.id === id
        ) {
          toolCallIndex = i
          const toolCall = updatedOutput[i].toolCall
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
        updatedOutput.push(toolResultImageContent)

        // Auto-collapse the tool call now that result is created
        const toolCall = updatedOutput[toolCallIndex]?.toolCall
        if (toolCall) {
          toolCall.rawArguments = undefined
        }
      }

      return {
        ...prev,
        output: updatedOutput,
      }
    })
  }

  const addReasoningContent = (reasoningContent: string) => {
    if (!reasoningContent) return

    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const currentOutput = prev.output || []
      const lastIndex = currentOutput.length - 1

      // Check if the last item is already a reasoning block
      if (lastIndex >= 0 && currentOutput[lastIndex]?.type === "reasoning") {
        // Append to existing reasoning block
        const updatedOutput = [...currentOutput]
        updatedOutput[lastIndex] = {
          ...updatedOutput[lastIndex],
          content: updatedOutput[lastIndex].content + reasoningContent,
          isStreaming: true, // Mark as streaming
        }

        return {
          ...prev,
          output: updatedOutput,
        }
      } else {
        // Create new reasoning block
        const reasoningContentEntry: ContentV2 = {
          type: "reasoning",
          content: reasoningContent,
          isStreaming: true, // Mark as streaming
        }

        return {
          ...prev,
          output: [...currentOutput, reasoningContentEntry],
        }
      }
    })
  }

  const setReasoningComplete = () => {
    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const currentOutput = prev.output || []
      const updatedOutput = [...currentOutput]

      // Find the last reasoning block and mark it as complete
      for (let i = updatedOutput.length - 1; i >= 0; i--) {
        if (updatedOutput[i].type === "reasoning") {
          updatedOutput[i].isStreaming = false // No longer streaming
          break
        }
      }

      return {
        ...prev,
        output: updatedOutput,
      }
    })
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

    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const currentOutput = prev.output || []
      // Create seed memories content part
      const seedMemoriesContent: ContentV2 = {
        type: "seed_memories",
        content: JSON.stringify(seedMemories),
      }

      // Insert seed memories at the beginning of output (before reasoning/content)
      const updatedOutput = [seedMemoriesContent, ...currentOutput]

      return {
        ...prev,
        output: updatedOutput,
      }
    })
  }

  const addToolResult = (toolResult: { id: string; output: string }) => {
    if (!toolResult || !toolResult.id) return

    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const currentOutput = prev.output || []
      const updatedOutput = [...currentOutput]

      // Check if this is a tool_result_image (already created)
      const isImageResult = updatedOutput.some(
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
        updatedOutput.push(toolResultContent)
      }

      // Auto-collapse the corresponding tool call
      for (let i = 0; i < updatedOutput.length; i++) {
        const outputItem = updatedOutput[i]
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

      return {
        ...prev,
        output: updatedOutput,
      }
    })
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
