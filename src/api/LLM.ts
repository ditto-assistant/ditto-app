import { ErrorPaymentRequired } from "@/types/errors"
import { routes } from "@/firebaseConfig"
import { getToken } from "@/api/auth"
import { getUserTimezoneOffset } from "@/lib/time"
import { getDeviceID } from "@/lib/deviceId"
import { fetchEventSource } from "@/lib/fetch-event-source"
import { devLog } from "@/lib/utils"

type TextCallback = (text: string) => void

// Prompt V2 content payload to mirror backend types.Content minimally
type PromptV2ContentType =
  | "text"
  | "image"
  | "application/pdf"
  | "audio/wav"
  | "audio/mp3"

export interface PromptV2Content {
  type: PromptV2ContentType
  content: string
}

// Tool call information for streaming
export interface ToolCallInfo {
  id: string
  name: string
  args: Record<string, unknown>
}

// Cancel an active prompt streaming request
export async function cancelPrompt(): Promise<boolean> {
  try {
    const tok = await getToken()
    if (tok.err) throw tok.err
    if (!tok.ok) throw new Error("Unable to get token")

    const response = await fetch(routes.promptStop(tok.ok.userID), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tok.ok.token}`,
      },
    })

    if (response.status === 404) {
      console.log("🛑 [LLM] No active stream to cancel")
      return false
    }

    if (!response.ok) {
      throw new Error(
        `Failed to cancel prompt: ${response.status} ${response.statusText}`
      )
    }

    console.log("🛑 [LLM] Prompt stream cancelled successfully")
    return true
  } catch (error) {
    console.error("🛑 [LLM] Error cancelling prompt:", error)
    return false
  }
}

// Get stream status for a user
export async function getStreamStatus(
  userID: string
): Promise<{ isStreaming: boolean }> {
  try {
    const tok = await getToken()
    if (tok.err) throw tok.err
    if (!tok.ok) throw new Error("Unable to get token")

    const response = await fetch(routes.promptStatus(userID), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${tok.ok.token}`,
      },
    })

    if (!response.ok) {
      throw new Error(
        `Failed to get stream status: ${response.status} ${response.statusText}`
      )
    }

    return await response.json()
  } catch (error) {
    console.error("🔄 [LLM] Error getting stream status:", error)
    throw error
  }
}

// New simplified V2 caller that builds and sends `input` array (types.Content shape)
export async function prompt(opts: {
  input: PromptV2Content[]
  textCallback?: TextCallback | null
  onPairID?: (pairID: string) => void
  onImagePartial?: (index: number, b64: string) => void
  onImageCompleted?: (toolCallId: string, url: string, title: string) => void
  onToolCalls?: (toolCalls: ToolCallInfo[]) => void
  onToolCallProgress?: (toolCallData: any) => void
  onToolCallCompleted?: (id: string, name: string) => void
  onToolResult?: (toolResult: { id: string; output: string }) => void
  onReasoningContent?: (content: string) => void
  onReasoningComplete?: () => void
  onSeedMemories?: (seedMemories: {
    memories: Array<{
      pairID: string
      parent?: string
      preview?: string
      timestamp?: string
    }>
  }) => void
  personalitySummary: string
  memoryStats?: string
}): Promise<string> {
  const deviceID = getDeviceID()
  const timezoneOffset = getUserTimezoneOffset()

  // Use array for efficient string building instead of concatenation
  const responseChunks: string[] = []
  const tok = await getToken()
  if (tok.err) throw tok.err
  if (!tok.ok) throw new Error("Unable to get token")

  try {
    const body = {
      userID: tok.ok.userID,
      input: opts.input,
      personalitySummary: opts.personalitySummary,
      timezoneOffset,
      deviceID,
      memoryStats: opts.memoryStats ?? "",
    }

    await fetchEventSource(routes.promptV2, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tok.ok.token}`,
      },
      openWhenHidden: true,
      body: JSON.stringify(body),
      onopen: async (response) => {
        if (response.status === 402) throw ErrorPaymentRequired
        if (!response.ok)
          throw new Error(`HTTP ${response.status}: ${response.statusText}`)
      },
      onmessage: (message) => {
        try {
          const eventData = JSON.parse(message.data)

          // Handle all SSE events based on the event type
          switch (message.event) {
            case "chat.content":
              // Backend sends: EventContent{Data: delta} -> {"data": "text content"}
              const content = String(eventData?.data || "")
              if (opts.textCallback) opts.textCallback(content)
              responseChunks.push(content)
              break

            case "reasoning.content":
              // Backend sends: EventContent{Data: reasoningContent} -> {"data": "reasoning text"}
              const reasoningContent = String(eventData?.data || "")
              if (opts.onReasoningContent)
                opts.onReasoningContent(reasoningContent)
              break

            case "reasoning.complete":
              // Backend sends: EventContent{} -> {}
              devLog("✅ [LLM] Reasoning complete")
              if (opts.onReasoningComplete) opts.onReasoningComplete()
              break

            case "tool.call.progress":
              // Backend sends: EventContent{Data: {"id": "...", "name": "...", "arguments": "...", "type": "image_preview", "b64": "..."}}
              const toolCallProgressData = eventData?.data
              if (toolCallProgressData && opts.onToolCallProgress) {
                opts.onToolCallProgress(toolCallProgressData)
              }
              break

            case "tool.call.completed":
              // Backend sends: EventContent{Data: {"id": "...", "name": "..."}} -> {"data": {"id": "...", "name": "..."}}
              const toolCallCompletedData = eventData?.data
              if (toolCallCompletedData && opts.onToolCallCompleted) {
                const id = String(toolCallCompletedData.id || "")
                const name = String(toolCallCompletedData.name || "")
                if (id) {
                  devLog("✅ [LLM] Tool call completed", { id, name })
                  opts.onToolCallCompleted(id, name)
                }
              }
              break

            case "tool.result":
              // Backend sends: EventContent{Data: ToolCallResponse{ID, Output}} -> {"data": {"id": "...", "output": "..."}}
              const toolResultData = eventData?.data
              if (toolResultData && opts.onToolResult) {
                const id = String(toolResultData.id || "")
                const output = String(toolResultData.output || "")
                if (id && output) {
                  devLog("✅ [LLM] Tool result received", { id })
                  opts.onToolResult({ id, output })
                }
              }
              break

            case "pair.created":
              // Backend sends: EventContent{ID: pairID} -> {"id": "pair-id"}
              const pairId: string = String(eventData?.id || "")
              if (pairId) {
                devLog("✅ [LLM] Pair created", { pairId })
                if (opts.onPairID) opts.onPairID(pairId)
              }
              break

            case "image.partial":
              // Backend sends: EventContent{Data: {"index": 0, "b64": "..."}} -> {"data": {"index": 0, "b64": "..."}}
              const idx = Number(eventData?.data?.index ?? 0)
              const b64 = String(eventData?.data?.b64 || "")
              if (!Number.isNaN(idx) && b64) opts.onImagePartial?.(idx, b64)
              break

            case "image.completed":
              // Backend sends: EventContent{Data: {"id": "...", "url": "...", "alt": "..."}} -> {"data": {"id": "...", "url": "...", "alt": "..."}}
              const toolCallId = String(eventData?.data?.id || "")
              const url = String(eventData?.data?.url || "")
              const title = String(eventData?.data?.alt || "")
              if (url && toolCallId) {
                devLog("✅ [LLM] Image completed", { toolCallId, title })
                opts.onImageCompleted?.(toolCallId, url, title)
              }
              break

            case "seed.memories":
              // Backend sends: EventContent{Data: {"memories": [{pairID, parent?}]}} -> {"data": {"memories": [...]}}
              const seedMemoriesData = eventData?.data
              if (seedMemoriesData && opts.onSeedMemories) {
                devLog("✅ [LLM] Seed memories received", {
                  count: seedMemoriesData.memories?.length || 0,
                })
                opts.onSeedMemories(seedMemoriesData)
              }
              break

            case "tool.calls":
              // Backend sends: EventContent{Data: [ToolCallInfo]} -> {"data": [{"id": "...", "name": "...", "args": {...}}]}
              const toolCalls: ToolCallInfo[] = eventData?.data ?? []
              if (toolCalls.length > 0) opts.onToolCalls?.(toolCalls)
              break

            case "error":
              // Backend sends: EventContent{Message: msg} -> {"message": "error message"}
              const msg: string = String(eventData?.message || message.data)
              throw new Error(msg)

            default:
              console.warn("Unknown event: ", message.event)
              break
          }
        } catch (e) {
          console.error("Error parsing SSE event:", e, message.data)
          // Propagate critical parsing errors to the error handler
          if (
            e instanceof SyntaxError ||
            (e instanceof Error && e.message.includes("JSON"))
          ) {
            throw new Error(
              `Failed to parse server response: ${e instanceof Error ? e.message : String(e)}`
            )
          }
          // Log but continue for non-critical errors
        }
      },
      onerror: (error) => {
        if (
          (error instanceof Error && error.message?.includes("402")) ||
          (error instanceof Error &&
            error.message?.includes("Payment Required"))
        ) {
          throw ErrorPaymentRequired
        }
        throw error
      },
    })

    // If we get here, the streaming completed successfully
    return responseChunks.join("")
  } catch (error) {
    if (
      (error instanceof Error && error.message?.includes("402")) ||
      (error instanceof Error && error.message?.includes("Payment Required"))
    ) {
      throw ErrorPaymentRequired
    }
    throw error
  }
}
