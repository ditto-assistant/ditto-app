import { createSignal, onCleanup } from "solid-js"
import {
  cancelPrompt,
  prompt,
  type PromptV2Content,
  type ToolCallInfo,
} from "@/api/LLM"
import { TEMPORARY_CHAT_SURFACE_CONTEXT } from "@/api/sessions"
import { uploadImage } from "@/api/userContent"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import {
  requestV2TemporaryChatImageRestore,
  setV2TemporaryChatStreaming,
  type TemporaryChatImage,
} from "@/components/v2/v2TemporaryChatComposer"
import {
  activeTemporaryChatID,
  beginTemporaryChatTurn,
  createTemporaryChat,
  findTemporaryChat,
  finishTemporaryChatTurn,
  isTemporaryChatExpired,
  type TemporaryChatMessage,
  updateTemporaryChatOutput,
} from "@/lib/temporaryChats"
import type { ContentV2, ToolCallResponse } from "@/types/memory"

/** How many prior exchanges ride along with a follow-up. */
const TRANSCRIPT_CONTEXT_TURNS = 8

/** Per-side cap on the transcript text sent as context. */
const TRANSCRIPT_TURN_CHARS = 2000

function textOf(parts: readonly ContentV2[]): string {
  return parts
    .filter((part) => part.type === "text")
    .map((part) => part.content ?? "")
    .join("\n")
    .trim()
}

/**
 * The tail of a temporary chat as plain text, for the model. Temporary turns
 * are sessionless — the backend keeps no short-term window for them — so the
 * chat's own history has to travel with each message or every follow-up
 * arrives cold.
 */
export function temporaryChatTranscriptContext(
  messages: readonly TemporaryChatMessage[]
): string | null {
  const turns = messages
    .filter((message) => message.status !== "streaming")
    .slice(-TRANSCRIPT_CONTEXT_TURNS)
    .map((message) => ({
      asked: textOf(message.input).slice(0, TRANSCRIPT_TURN_CHARS),
      answered: textOf(message.output).slice(0, TRANSCRIPT_TURN_CHARS),
    }))
    .filter((turn) => turn.asked || turn.answered)
  if (turns.length === 0) return null
  return (
    "Conversation so far in this temporary chat (oldest first):\n" +
    turns
      .map((turn) => `User: ${turn.asked}\nDitto: ${turn.answered}`)
      .join("\n---\n")
  )
}

/** Sent when the person attaches images without typing anything. */
const IMAGES_ONLY_TEXT = "Please see the attached files in this message"

/**
 * The turn's input: the message first (the backend embeds the FIRST text part
 * for retrieval), then the images, then the transcript as a separate part so
 * the model sees the chat without mistaking it for something just pasted.
 */
export function temporaryChatTurnInput(
  text: string,
  imageURLs: readonly string[],
  context: string | null
): PromptV2Content[] {
  return [
    { type: "text", content: text },
    ...imageURLs.map(
      (url): PromptV2Content => ({ type: "image", content: url })
    ),
    ...(context ? [{ type: "text" as const, content: context }] : []),
  ]
}

/** Append streamed text to the trailing text part, or start one. */
function appendText(output: ContentV2[], text: string): void {
  if (!text) return
  const usageIndex = output.findIndex((part) => part.type === "token_usage")
  const insertAt = usageIndex === -1 ? output.length : usageIndex
  const previous = output[insertAt - 1]
  if (previous?.type === "text") {
    previous.content = (previous.content ?? "") + text
    return
  }
  output.splice(insertAt, 0, { type: "text", content: text })
}

function appendReasoning(output: ContentV2[], content: string): void {
  if (!content) return
  const last = output[output.length - 1]
  if (last?.type === "reasoning") {
    last.content = (last.content ?? "") + content
    last.isStreaming = true
    return
  }
  output.push({ type: "reasoning", content, isStreaming: true })
}

function completeReasoning(output: ContentV2[]): void {
  for (let index = output.length - 1; index >= 0; index--) {
    if (output[index]?.type === "reasoning") {
      output[index]!.isStreaming = false
      return
    }
  }
}

function addToolCalls(output: ContentV2[], calls: ToolCallInfo[]): void {
  for (const call of calls) {
    const existing = output.find(
      (part) => part.type === "tool_call" && part.toolCall?.id === call.id
    )
    if (existing?.toolCall) {
      existing.toolCall.args = call.args
      continue
    }
    output.push({
      type: "tool_call",
      content: "",
      toolCall: { id: call.id, name: call.name, args: call.args },
    })
  }
}

function addToolResult(output: ContentV2[], result: ToolCallResponse): void {
  output.push({
    type: "tool_result",
    content: "",
    toolCallResponse: { ...result },
  })
  const call = output.find(
    (part) => part.type === "tool_call" && part.toolCall?.id === result.id
  )
  if (call?.toolCall) {
    if (!call.toolCall.args && call.toolCall.rawArguments) {
      call.toolCall.args = call.toolCall.rawArguments
    }
    call.toolCall.rawArguments = undefined
  }
}

export interface TemporaryChatTurn {
  /** The message currently streaming, if any. */
  streamingMessageID: () => string | null
  /**
   * Send a message, with any images, into the active temporary chat, creating
   * one if none is active (or the active one has expired). Images are uploaded
   * as temporary uploads that the backend deletes when the chat expires.
   * Resolves when the turn ends.
   */
  send: (text: string, images?: readonly TemporaryChatImage[]) => Promise<void>
  /** Abandon the running turn. What arrived so far stays on screen. */
  cancel: () => void
}

/**
 * Runs one turn of a Temporary Chat.
 *
 * Why this does not reuse the chat composer's submit path:
 * `SendMessage.handleSubmit` writes into the conversation store, which is the
 * server-backed feed for a thread — and the whole point here is that nothing
 * about this chat exists server-side. Calling `prompt` directly with no session
 * and the temporary-chat surface context keeps this surface's traffic out of
 * the chat composer's state machine (the file AGENTS.md flags as the
 * scroll/focus regression surface) and out of the backend's persistence path.
 *
 * The backend still retrieves memories for the turn and streams what it
 * seeded (`onSeedMemories`), and the memory tools stay available to the model:
 * the surface READS memory; it just never writes it.
 */
export function useTemporaryChatTurn(): TemporaryChatTurn {
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const [streamingMessageID, setStreamingMessageID] = createSignal<
    string | null
  >(null)

  // Only the newest send may write results; a cancelled or superseded turn
  // unwinding later must not touch the message the user is now reading.
  let requestSeq = 0
  let promptInFlight = false
  let disposed = false

  const markIdle = (): void => {
    setStreamingMessageID(null)
    setV2TemporaryChatStreaming(false)
  }

  // Uploads for the send that has not started its turn yet. Aborted by Stop,
  // a newer send or unmount so abandoned images stop uploading.
  let uploadAbort: AbortController | null = null

  onCleanup(() => {
    disposed = true
    uploadAbort?.abort()
    uploadAbort = null
    if (promptInFlight) {
      promptInFlight = false
      void cancelPrompt()
    }
    markIdle()
  })

  const cancel = (): void => {
    const chatID = activeTemporaryChatID()
    const messageID = streamingMessageID()
    requestSeq += 1
    uploadAbort?.abort()
    uploadAbort = null
    if (promptInFlight) {
      promptInFlight = false
      void cancelPrompt()
    }
    if (chatID && messageID) {
      updateTemporaryChatOutput(chatID, messageID, completeReasoning)
      finishTemporaryChatTurn(chatID, messageID, { status: "done" })
    }
    markIdle()
  }

  const send = async (
    text: string,
    images: readonly TemporaryChatImage[] = []
  ): Promise<void> => {
    const trimmed = text.trim() || (images.length > 0 ? IMAGES_ONLY_TEXT : "")
    if (!trimmed) return
    if (!user()?.uid) return

    // A second send while one is running supersedes it: the backend holds a
    // single-prompt lock, and without stopping the old stream the new request
    // would be refused (208) while the old one kept writing.
    if (promptInFlight || uploadAbort) cancel()

    let chat = (() => {
      const id = activeTemporaryChatID()
      return id ? findTemporaryChat(id) : undefined
    })()
    if (!chat || isTemporaryChatExpired(chat)) chat = createTemporaryChat()
    const chatID = chat.id
    const context = temporaryChatTranscriptContext(chat.messages)

    const seq = ++requestSeq
    const isCurrent = (): boolean => seq === requestSeq && !disposed

    // Upload before the turn starts so the message lands with its images. Stop
    // shows meanwhile, and a cancel or a newer send makes this one bow out.
    let imageURLs: string[] = []
    if (images.length > 0) {
      setV2TemporaryChatStreaming(true)
      const temporary = {
        kind: "temporary_chat" as const,
        expiresAt: chat.expiresAt,
      }
      const abort = new AbortController()
      uploadAbort = abort
      const uploads = await Promise.all(
        images.map((image) =>
          uploadImage(image, { temporary, signal: abort.signal }).catch(
            (caught: unknown) =>
              caught instanceof Error ? caught : new Error(String(caught))
          )
        )
      )
      if (uploadAbort === abort) uploadAbort = null
      if (!isCurrent()) return
      if (uploads.some((upload) => upload instanceof Error)) {
        // Hand the images back so a retry doesn't mean picking them again.
        // Any that did upload are temporary uploads, deleted at the chat's
        // expiry like the rest.
        requestV2TemporaryChatImageRestore(images)
        const failedID = beginTemporaryChatTurn(chatID, [
          { type: "text", content: trimmed },
        ])
        finishTemporaryChatTurn(chatID, failedID, {
          status: "error",
          error:
            images.length === 1
              ? "Your image couldn't be uploaded, so this wasn't sent. Try again."
              : "Your images couldn't be uploaded, so this wasn't sent. Try again.",
        })
        markIdle()
        return
      }
      imageURLs = uploads as string[]
    }

    const messageID = beginTemporaryChatTurn(
      chatID,
      temporaryChatTurnInput(trimmed, imageURLs, null)
    )
    setStreamingMessageID(messageID)
    setV2TemporaryChatStreaming(true)
    const edit = (update: (output: ContentV2[]) => void): void => {
      if (isCurrent()) updateTemporaryChatOutput(chatID, messageID, update)
    }

    promptInFlight = true
    try {
      await prompt({
        input: temporaryChatTurnInput(trimmed, imageURLs, context),
        // No session: with the temporary-chat surface context the backend
        // reads memories for the turn but persists nothing.
        sessionId: null,
        kgID: activeKgID(),
        surfaceContext: TEMPORARY_CHAT_SURFACE_CONTEXT,
        clientMessageID: crypto.randomUUID(),
        textCallback: (chunk) => {
          edit((output) => appendText(output, chunk))
        },
        onSeedMemories: (seed) => {
          if ((seed.memories?.length ?? 0) === 0) return
          edit((output) => {
            if (output.some((part) => part.type === "seed_memories")) return
            output.unshift({
              type: "seed_memories",
              content: JSON.stringify(seed),
            })
          })
        },
        onReasoningContent: (content) => {
          edit((output) => appendReasoning(output, content))
        },
        onReasoningComplete: () => {
          edit(completeReasoning)
        },
        onToolCalls: (calls) => {
          edit((output) => addToolCalls(output, calls))
        },
        onToolResult: (result) => {
          edit((output) => addToolResult(output, result))
        },
        onImageCompleted: (toolCallId, url) => {
          if (!url) return
          edit((output) => {
            output.push({
              type: "tool_result_image",
              content: url,
              toolCallResponse: { id: toolCallId, output: url },
            })
          })
        },
        onUsage: (usage) => {
          edit((output) => {
            const existing = output.findIndex(
              (part) => part.type === "token_usage"
            )
            const part: ContentV2 = {
              type: "token_usage",
              content: JSON.stringify(usage),
            }
            if (existing === -1) output.push(part)
            else output[existing] = part
          })
        },
      })
      if (!isCurrent()) return
      finishTemporaryChatTurn(chatID, messageID, { status: "done" })
    } catch (caught) {
      if (!isCurrent()) return
      finishTemporaryChatTurn(chatID, messageID, {
        status: "error",
        error:
          caught instanceof Error && caught.message
            ? caught.message
            : "Ditto could not answer that.",
      })
    } finally {
      if (seq === requestSeq) {
        promptInFlight = false
        markIdle()
      }
    }
  }

  return { streamingMessageID, send, cancel }
}
