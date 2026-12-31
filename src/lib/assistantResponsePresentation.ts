import type { ContentV2 } from "@/api/getMemories"
import {
  isAskUserQuestionTool,
  parseAskUserQuestions,
} from "@/lib/askUserQuestion"

/** Presentation evidence, deliberately NOT a claim about terminal run success. */
export interface AssistantResponsePresentation {
  kind: "streaming" | "output" | "unknown"
  copyableText: string
  hasVisibleOutput: boolean
  /**
   * A part the renderer has no view for (a type a newer backend sends, a
   * .docx, an audio format without a player). With nothing else visible the
   * reply was saved but cannot be shown here, which is not "no reply".
   */
  hasUnsupportedPart: boolean
}

const MEDIA_TYPES = new Set([
  "image",
  "tool_result_image",
  "application/pdf",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/x-subrip",
  "text/vtt",
  "audio/wav",
  "audio/mp3",
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg",
])

/** Part types the renderer draws (or deliberately folds into Details). */
const RENDERED_TYPES = new Set([
  ...MEDIA_TYPES,
  "text",
  "tool_call",
  "tool_result",
  "reasoning",
  "seed_memories",
  "token_usage",
  "compaction",
  "user_message",
  // A system notification's card (DITTO-2784): drawn when the app knows its
  // kind, and always after a text part that carries the message.
  "ditto_card",
])

/** Keep textless results conservative: a recorded tool result may itself be the
 * deliverable or an actionable error. Only activity/usage by themselves are
 * known to lack a user-facing result. The renderer owns unsupported-card gates. */
export function assistantResponsePresentation(options: {
  parts?: readonly ContentV2[]
  legacyText?: string
  isStreaming?: boolean
  isHiddenPart?: (part: ContentV2) => boolean
  /**
   * Tool results a bounded feed turn (DITTO-2802) summarized behind its
   * Details row instead of sending. They are recorded results like any sent
   * one, so a turn that only did work (a steer ended it after its tool round)
   * did save a reply; it just has no prose.
   */
  feedHiddenToolResults?: number
}): AssistantResponsePresentation {
  const parts = (options.parts ?? []).filter(
    (part) => !options.isHiddenPart?.(part)
  )
  const partText = parts
    .filter((part) => part.type === "text")
    .map((part) => part.content)
    .join("")
  // The renderer's existing precedence is authoritative. Do not invent a
  // migration policy by silently reintroducing legacy text beside v2 parts.
  const copyableText = options.parts?.length
    ? partText
    : (options.legacyText ?? "")
  const hasVisibleOutput =
    copyableText.trim().length > 0 ||
    (options.feedHiddenToolResults ?? 0) > 0 ||
    parts.some((part) => {
      if (MEDIA_TYPES.has(part.type)) return !!part.content?.trim()
      if (part.type === "tool_result") {
        return !!part.toolCallResponse?.output?.trim()
      }
      return (
        part.type === "tool_call" &&
        isAskUserQuestionTool(part.toolCall?.name) &&
        !!parseAskUserQuestions(
          part.toolCall?.rawArguments || part.toolCall?.args
        )
      )
    })
  return {
    kind: options.isStreaming
      ? "streaming"
      : hasVisibleOutput
        ? "output"
        : "unknown",
    copyableText,
    hasVisibleOutput,
    // A part hidden by a setting (GenUI off) is a saved reply this view
    // cannot show too, not a missing one.
    hasUnsupportedPart:
      parts.some((part) => !RENDERED_TYPES.has(part.type)) ||
      (options.parts ?? []).some((part) => !!options.isHiddenPart?.(part)),
  }
}
