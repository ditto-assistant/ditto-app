import {
  createContext,
  useContext,
  ReactNode,
  useState,
  useCallback,
} from "react"
import {
  useInfiniteQuery,
  useQueryClient,
  InfiniteData,
} from "@tanstack/react-query"
import { useAuth, useAuthToken } from "./useAuth"
import { BASE_URL } from "@/firebaseConfig"
import { Memory } from "@/api/getMemories"
import { cancelPrompt, type PromptV2Content } from "@/api/LLM"

interface ConversationResponse {
  items: Memory[]
  nextCursor: string
}

import { ToolCallInfo } from "@/api/LLM"
import { ContentV2 } from "@/api/getMemories"

export interface OptimisticMemory extends Omit<Memory, "prompt" | "response"> {
  isOptimistic?: boolean
  // Progressive image generation support
  generatedImagePartial?: string
  generatedImageURL?: string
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
  messages: Memory[]
  optimisticMessage: OptimisticMemory | null
  isLoading: InfiniteQueryResult["isLoading"]
  isFetchingNextPage: InfiniteQueryResult["isFetchingNextPage"]
  hasNextPage: InfiniteQueryResult["hasNextPage"]
  fetchNextPage: InfiniteQueryResult["fetchNextPage"]
  refetch: InfiniteQueryResult["refetch"]
  addOptimisticMessage: (input: PromptV2Content[]) => string
  updateOptimisticResponse: (responseChunk: string) => void
  finalizeOptimisticMessage: (finalizedPairId: string) => void
  setImagePartial: (index: number, b64: string) => void
  setImageCompleted: (url: string, alt?: string) => void
  addToolCalls: (toolCalls: ToolCallInfo[]) => void
  addToolCallProgress: (toolCallData: ToolCallProgressData) => void
  addToolCallCompleted: (id: string, name: string) => void
  addToolResult: (toolResult: { id: string; output: string }) => void
  addReasoningContent: (reasoningContent: string) => void
  setReasoningComplete: () => void
  cancelPrompt: () => Promise<boolean>
}

const ConversationContext = createContext<ConversationContextType | null>(null)

export function ConversationProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const tok = useAuthToken()
  const queryClient = useQueryClient()
  const [optimisticMessage, setOptimisticMessage] =
    useState<OptimisticMemory | null>(null)

  const {
    data,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useInfiniteQuery<ConversationResponse>({
    queryKey: ["conversations", user?.uid, tok.data],
    queryFn: async ({ pageParam }) => {
      if (!tok.data) {
        throw new Error("No token found")
      }
      if (!user?.uid) {
        throw new Error("No user ID found")
      }
      const url = new URL(`${BASE_URL}/api/v2/users/${user.uid}/conversations`)
      url.searchParams.set("limit", "5")
      if (pageParam) {
        url.searchParams.set("cursor", pageParam as string)
      }
      const response = await fetch(url.toString(), {
        headers: {
          Authorization: `Bearer ${tok.data}`,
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
    enabled: !!user?.uid && !!tok.data,
  })

  const messages = data?.pages.flatMap((page) => page.items) || []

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
      if (!prev) return prev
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
        ["conversations", user?.uid, tok.data],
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
          const firstPageItems = oldData.pages[0].items
          const messageExists = firstPageItems[0]?.id === finalizedPairId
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
      if (import.meta.env.DEV) {
        console.log("🚀 [useConversationHistory] Finalized optimistic message")
      }
      return null
    })
  }

  // Image generation progressive updates (partial frames)
  const setImagePartial = (_index: number, b64: string) => {
    if (!b64) return
    const dataUrl = `data:image/png;base64,${b64}`
    setOptimisticMessage((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        generatedImagePartial: dataUrl,
      }
    })
  }

  const setImageCompleted = (url: string, alt?: string) => {
    if (!url) return
    setOptimisticMessage((prev) => {
      if (!prev) return prev

      // Add the image to the output array during streaming
      const imageContent: ContentV2 = {
        type: "image",
        content: url,
        alt: alt || "Generated image",
      }

      return {
        ...prev,
        generatedImagePartial: undefined, // Clear the partial when final image arrives
        // Don't set generatedImageURL - image is now in outputParts to avoid duplication
        output: [...(prev.output || []), imageContent],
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

          if (import.meta.env.DEV) {
            console.log(
              "🔗 [useConversationHistory] Finalized existing tool call with parsed args"
            )
          }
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

          if (import.meta.env.DEV) {
            console.log(
              "🆕 [useConversationHistory] Created new finalized tool call block"
            )
          }
        }
      }

      return {
        ...prev,
        output: updatedOutput,
      }
    })
  }

  const addToolCallProgress = useCallback(
    (toolCallData: ToolCallProgressData) => {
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

          if (import.meta.env.DEV) {
            console.log(
              "🆕 [useConversationHistory] Created new tool call block",
              { id: toolCallData.id, name: toolCallData.name }
            )
          }

          return {
            ...prev,
            output: [...currentOutput, toolCallContentEntry],
          }
        } else {
          // No ID - append arguments to the most recent tool call
          if (
            lastIndex >= 0 &&
            currentOutput[lastIndex]?.type === "tool_call"
          ) {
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

            if (import.meta.env.DEV) {
              console.log(
                "🔗 [useConversationHistory] Appended to most recent tool call",
                { args: newArgs }
              )
            }

            return {
              ...prev,
              output: updatedOutput,
            }
          } else {
            // No recent tool call
            if (import.meta.env.DEV) {
              console.warn(
                "⚠️ [useConversationHistory] Received tool call progress without ID and no recent tool call"
              )
            }
            return prev
          }
        }
      })
    },
    []
  )

  const addToolCallCompleted = (id: string, name: string) => {
    if (!id) return
    if (import.meta.env.DEV) {
      console.log("✅ [useConversationHistory] Tool call completed", {
        id,
        name,
      })
    }

    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const currentOutput = prev.output || []
      const updatedOutput = [...currentOutput]

      // Find the tool call with matching ID and mark it as completed
      for (let i = 0; i < updatedOutput.length; i++) {
        if (
          updatedOutput[i].type === "tool_call" &&
          updatedOutput[i].toolCall?.id === id
        ) {
          // Parse the raw arguments if they exist and populate args
          const toolCall = updatedOutput[i].toolCall
          if (toolCall?.rawArguments) {
            try {
              const args = JSON.parse(toolCall.rawArguments)
              toolCall.args = args
              // Keep rawArguments - it's already formatted for display
            } catch (e) {
              console.warn("Failed to parse tool call arguments", e)
            }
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

  const addReasoningContent = (reasoningContent: string) => {
    if (!reasoningContent) return
    if (import.meta.env.DEV) {
      console.log("🧠 [useConversationHistory] Adding reasoning content")
    }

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

        if (import.meta.env.DEV) {
          console.log(
            "🔗 [useConversationHistory] Appended to existing reasoning block"
          )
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

        if (import.meta.env.DEV) {
          console.log("🆕 [useConversationHistory] Created new reasoning block")
        }

        return {
          ...prev,
          output: [...currentOutput, reasoningContentEntry],
        }
      }
    })
  }

  const setReasoningComplete = () => {
    if (import.meta.env.DEV) {
      console.log("✅ [useConversationHistory] Reasoning complete")
    }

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

  const addToolResult = (toolResult: { id: string; output: string }) => {
    if (!toolResult || !toolResult.id) return
    if (import.meta.env.DEV) {
      console.log("📊 [useConversationHistory] Adding tool result", {
        id: toolResult.id,
      })
    }

    setOptimisticMessage((prev) => {
      if (!prev) return prev

      const toolResultContent: ContentV2 = {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: toolResult.id,
          output: toolResult.output,
        },
      }

      if (import.meta.env.DEV) {
        console.log("✅ [useConversationHistory] Created tool result block")
      }

      return {
        ...prev,
        output: [...(prev.output || []), toolResultContent],
      }
    })
  }

  const value = {
    messages,
    optimisticMessage,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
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
    cancelPrompt,
  }

  return (
    <ConversationContext.Provider value={value}>
      {children}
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
