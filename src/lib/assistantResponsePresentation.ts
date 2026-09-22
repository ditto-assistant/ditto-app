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
}

const MEDIA_TYPES = new Set([
  "image",
  "tool_result_image",
  "application/pdf",
  "text/markdown",
  "text/csv",
  "audio/wav",
  "audio/mp3",
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg",
])

/** Keep textless results conservative: a recorded tool result may itself be the
 * deliverable or an actionable error. Only activity/usage by themselves are
 * known to lack a user-facing result. The renderer owns unsupported-card gates. */
export function assistantResponsePresentation(options: {
  parts?: readonly ContentV2[]
  legacyText?: string
  isStreaming?: boolean
  isHiddenPart?: (part: ContentV2) => boolean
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
  }
}
