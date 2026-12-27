import { createSignal, onCleanup } from "solid-js"
import {
  cancelPrompt,
  prompt,
  type PromptV2Content,
  type ToolCallInfo,
} from "@/api/LLM"
import { TEMPORARY_CHAT_SURFACE_CONTEXT } from "@/api/sessions"
import {
  type TemporaryUpload,
  uploadTemporaryChatAttachment,
} from "@/api/temporaryUploads"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { autoOpenBrowser, rearmBrowserAutoOpen } from "@/hooks/useHomeScreen"
import {
  requestTemporaryChatAttachmentRestore,
  setTemporaryChatStreaming,
  type TemporaryChatAttachments,
} from "@/components/shell/temporaryChatComposer"
import { documentContentTypeFor } from "@/lib/attachmentRouting"
import { findBrowserSessionInToolResult } from "@/lib/browserToolResult"
import {
  discardTemporaryUploads,
  recordTemporaryChatUpload,
  temporaryChatTabID,
} from "@/lib/temporaryChatUploads"
import {
  activeTemporaryChatID,
  attachTemporaryChatTurnFiles,
  beginTemporaryChatTurn,
  createTemporaryChat,
  findTemporaryChat,
  finishTemporaryChatTurn,
  isTemporaryChatAttachmentPart,
  isTemporaryChatExpired,
  type TemporaryChatMessage,
  updateTemporaryChatOutput,
} from "@/lib/temporaryChats"
import { getEffectiveFileType } from "@/lib/utils"
import type { PromptContentType } from "@/types/content"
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

/** At most this many names, each this long, so the note stays small. */
const ATTACHMENT_NOTE_NAMES = 5
const ATTACHMENT_NOTE_NAME_CHARS = 60

/** "(attached: notes.md, image)" so the transcript says a file was there. */
function attachmentNote(parts: readonly ContentV2[]): string {
  const attached = parts.filter(isTemporaryChatAttachmentPart)
  const names = attached
    .slice(0, ATTACHMENT_NOTE_NAMES)
    .map((part) =>
      (part.type === "image" ? "image" : part.originalFilename || "file").slice(
        0,
        ATTACHMENT_NOTE_NAME_CHARS
      )
    )
  const more = attached.length - names.length
  if (names.length === 0) return ""
  return ` (attached: ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""})`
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
      asked:
        textOf(message.input).slice(0, TRANSCRIPT_TURN_CHARS) +
        attachmentNote(message.input),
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

/** Sent when the person attaches files without typing anything. */
export const ATTACHMENTS_ONLY_TEXT =
  "Please see the attached files in this message"

/**
 * How many earlier text documents ride along with a follow-up. A saved chat
 * keeps Markdown and CSV in its rebuilt history (DITTO-2499) while images and
 * PDFs drop out; a temporary chat has no server history, so it sends the
 * same documents itself while they still exist.
 */
const CARRIED_DOCUMENTS = 4

const CARRIED_DOCUMENT_TYPES = new Set<string>([
  "text/markdown",
  "text/csv",
  "application/json",
  "text/vtt",
  "application/x-subrip",
])

/** Text documents attached in earlier, finished turns of this chat. */
export function temporaryChatCarriedDocuments(
  messages: readonly TemporaryChatMessage[]
): PromptV2Content[] {
  return messages
    .filter((message) => message.status !== "streaming")
    .flatMap((message) =>
      message.input.filter((part) => CARRIED_DOCUMENT_TYPES.has(part.type))
    )
    .slice(-CARRIED_DOCUMENTS)
    .map((part) => ({
      type: part.type as PromptContentType,
      content: part.content,
      originalFilename: part.originalFilename,
    }))
}

/**
 * The turn's input. The message comes FIRST: the backend embeds the first
 * text part for retrieval. Then this turn's attachments, then documents from
 * earlier turns (labelled, so the model does not take them as new), then the
 * transcript as a separate part so the model sees the chat without mistaking
 * it for something just pasted.
 */
export function temporaryChatTurnInput(
  text: string,
  attachments: readonly PromptV2Content[],
  carried: readonly PromptV2Content[],
  context: string | null
): PromptV2Content[] {
  return [
    { type: "text", content: text || ATTACHMENTS_ONLY_TEXT },
    ...attachments,
    ...(carried.length > 0
      ? [
          {
            type: "text" as const,
            content: "Files attached earlier in this temporary chat:",
          },
          ...carried,
        ]
      : []),
    ...(context ? [{ type: "text" as const, content: context }] : []),
  ]
}

function attachmentCount(attachments?: TemporaryChatAttachments): number {
  if (!attachments) return 0
  return (
    attachments.images.length +
    attachments.documents.length +
    attachments.audios.length
  )
}

/** The prompt part a finished upload becomes. */
function uploadPart(
  upload: TemporaryUpload,
  kind: "image" | "file"
): PromptV2Content {
  if (kind === "image")
    return {
      type: "image",
      content: upload.url,
      ...(upload.originalFilename && {
        originalFilename: upload.originalFilename,
      }),
    }
  return {
    type: upload.contentType as PromptContentType,
    content: upload.url,
    originalFilename: upload.originalFilename,
  }
}

/** Shown on the turn when its files could not be uploaded. */
const UPLOAD_FAILED =
  "Your files couldn't be uploaded, so nothing was sent. They're back in the composer — try again."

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
   * Send a message, with any attachments, into the active temporary chat,
   * creating one if none is active (or the active one has expired). The files
   * are uploaded as temporary uploads that are deleted when the session ends.
   * Resolves when the turn ends.
   */
  send: (
    text: string,
    attachments?: TemporaryChatAttachments,
    trial?: import("@/lib/spaceTrial").SpaceTrial
  ) => Promise<void>
  /** Abandon the running turn. What arrived so far stays on screen. */
  cancel: () => void
  /**
   * Abandon the running turn only if it belongs to `chatID` — for a chat
   * whose session is ending, so its files are not sent after their deletion.
   */
  cancelChat: (chatID: string) => void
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
  let inFlightMessageID: string | null = null
  // The chat the running turn (uploading or streaming) belongs to.
  let inFlightChatID: string | null = null
  let requestSeq = 0
  let promptInFlight = false
  let disposed = false
  // Uploads for the send that has not started its prompt yet. Aborted by
  // Stop, a newer send or unmount so abandoned files stop uploading.
  let uploadAbort: AbortController | null = null

  const markIdle = (): void => {
    inFlightMessageID = null
    inFlightChatID = null
    setStreamingMessageID(null)
    setTemporaryChatStreaming(false)
  }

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
    const chatID = inFlightChatID ?? activeTemporaryChatID()
    const messageID = inFlightMessageID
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

  const cancelChat = (chatID: string): void => {
    if (inFlightChatID === chatID) cancel()
  }

  const send = async (
    text: string,
    attachments?: TemporaryChatAttachments,
    trial?: import("@/lib/spaceTrial").SpaceTrial
  ): Promise<void> => {
    const trimmed = text.trim()
    const fileCount = attachmentCount(attachments)
    if (!trimmed && fileCount === 0) return
    const currentUser = user()
    if (!currentUser?.uid) return

    // A second send while one is running supersedes it: the backend holds a
    // single-prompt lock, and without stopping the old stream the new request
    // would be refused (208) while the old one kept writing.
    if (promptInFlight || uploadAbort) cancel()

    let chat = (() => {
      const id = activeTemporaryChatID()
      return id ? findTemporaryChat(id) : undefined
    })()
    if (trial || !chat || isTemporaryChatExpired(chat))
      chat = createTemporaryChat(Date.now(), trial)
    const mount = chat.spaceTrial
    const chatID = chat.id
    const context = temporaryChatTranscriptContext(chat.messages)
    const carried = temporaryChatCarriedDocuments(chat.messages)

    const seq = ++requestSeq
    const isCurrent = (): boolean => seq === requestSeq && !disposed
    // The turn is on screen from Send, as a text-only turn always was: Stop
    // or a newer send while its files upload keeps the words that were sent.
    const messageID = beginTemporaryChatTurn(
      chatID,
      trimmed ? [{ type: "text", content: trimmed }] : []
    )
    inFlightMessageID = messageID
    inFlightChatID = chatID
    setStreamingMessageID(messageID)
    setTemporaryChatStreaming(true)

    // Upload first (DITTO-834, DITTO-2499): the model reads attachments from
    // storage, so a turn that cannot upload its files must not go out
    // without them.
    let attachmentParts: PromptV2Content[] = []
    if (attachments && fileCount > 0) {
      const abort = new AbortController()
      uploadAbort = abort
      const options = {
        expiresAt: chat.expiresAt,
        user: currentUser,
        signal: abort.signal,
      }
      const track = (
        result: TemporaryUpload | Error,
        kind: "image" | "file"
      ): PromptV2Content | Error => {
        if (result instanceof Error) return result
        // An upload that finished after its turn was cancelled (its session
        // ended, or Stop) will never be sent or swept by a session end.
        if (!isCurrent()) {
          void discardTemporaryUploads([result.storageKey])
          return new Error("Turn cancelled")
        }
        // Recorded as soon as it exists, even if a sibling fails, so the
        // session end deletes it.
        recordTemporaryChatUpload(chatID, result.storageKey)
        return uploadPart(result, kind)
      }
      const jobs: Array<Promise<PromptV2Content | Error>> = [
        ...attachments.images.map((image) =>
          uploadTemporaryChatAttachment(image, "image", "", options).then(
            (result) => track(result, "image")
          )
        ),
        ...attachments.documents.map((doc) => {
          const contentType = documentContentTypeFor(
            doc,
            getEffectiveFileType(doc)
          )
          return contentType
            ? uploadTemporaryChatAttachment(
                doc,
                "file",
                contentType,
                options
              ).then((result) => track(result, "file"))
            : Promise.resolve(new Error(`Unsupported document ${doc.name}`))
        }),
        ...attachments.audios.map((audio) =>
          uploadTemporaryChatAttachment(
            audio,
            "file",
            getEffectiveFileType(audio) || audio.type,
            options
          ).then((result) => track(result, "file"))
        ),
      ]
      const results = await Promise.all(jobs)
      if (uploadAbort === abort) uploadAbort = null
      if (!isCurrent()) return
      if (results.some((result) => result instanceof Error)) {
        finishTemporaryChatTurn(chatID, messageID, {
          status: "error",
          error: UPLOAD_FAILED,
        })
        requestTemporaryChatAttachmentRestore(chatID, attachments)
        markIdle()
        return
      }
      attachmentParts = results as PromptV2Content[]
      // Whose session these files belong to, so only that tab (or one that
      // outlives it) strips them from the transcript.
      attachTemporaryChatTurnFiles(
        chatID,
        messageID,
        attachmentParts,
        temporaryChatTabID()
      )
    }

    const edit = (update: (output: ContentV2[]) => void): void => {
      if (isCurrent()) updateTemporaryChatOutput(chatID, messageID, update)
    }

    rearmBrowserAutoOpen()
    promptInFlight = true
    try {
      await prompt({
        input: temporaryChatTurnInput(
          trimmed,
          attachmentParts,
          carried,
          context
        ),
        // No session: with the temporary-chat surface context the backend
        // reads memories for the turn but persists nothing.
        sessionId: null,
        kgID: mount ? undefined : activeKgID(),
        surfaceContext: mount
          ? { ...TEMPORARY_CHAT_SURFACE_CONTEXT, spaceTrial: mount }
          : TEMPORARY_CHAT_SURFACE_CONTEXT,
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
        onToolCallProgress: (toolCallData) => {
          if (!isCurrent() || !toolCallData) return
          if (
            (toolCallData as Record<string, unknown>).type === "browser_session"
          ) {
            const liveSession = findBrowserSessionInToolResult(
              (toolCallData as Record<string, unknown>).session
            )
            if (liveSession) {
              autoOpenBrowser(liveSession)
            }
          }
        },
        onToolResult: (result) => {
          edit((output) => addToolResult(output, result))
          if (isCurrent()) {
            const detectedBrowserSession = findBrowserSessionInToolResult(
              result.output
            )
            if (detectedBrowserSession) {
              autoOpenBrowser(detectedBrowserSession)
            }
          }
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

  return { streamingMessageID, send, cancel, cancelChat }
}
