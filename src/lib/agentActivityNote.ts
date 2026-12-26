import type { ContentV2, Memory } from "@/api/getMemories"
import { isUnresolvedInteractiveResult } from "@/lib/interactiveToolResults"
import { isAgentSavedMemoryPair } from "@/lib/memory-utils"
import { SYSTEM_NOTIFICATION_ORIGIN } from "@/lib/systemNotificationEvent"

/**
 * Machine-to-machine traffic in a human transcript (DITTO-2089). An exchange
 * an agent sent through Ditto MCP, or a memory an agent saved, rests as a
 * one-line note; the full content opens in a modal for audit.
 */

/** The only server-owned origin whose exchanges rest as a note. */
export const AGENT_EXCHANGE_ORIGIN = "mcp"

/** `exchange`: an agent asked over MCP and Ditto replied. `saved`: an
 * agent/import save with no reply. */
export type AgentActivityNoteKind = "exchange" | "saved"

const PREVIEW_LENGTH = 120

/** A tool result that finishes its call. An image result counts only once its
 * final URL has replaced the streaming `data:` preview, as in
 * MessagePartsRenderer. */
const answersToolCall = (part: ContentV2) =>
  part.type === "tool_result" ||
  (part.type === "tool_result_image" &&
    !!part.content &&
    !part.content.startsWith("data:"))

/**
 * A reply that still holds a tool call without its result is waiting on
 * something (an approval, a question). Folding it into a note would hide the
 * one thing the person has to act on, so such an exchange stays inline.
 */
export const hasUnansweredToolCall = (
  output: readonly ContentV2[] | undefined
) => {
  if (!output) return false
  const answered = new Set<string>()
  for (const part of output) {
    const id = part.toolCallResponse?.id
    if (id && answersToolCall(part)) answered.add(id)
  }
  return output.some(
    (part) =>
      part.type === "tool_call" &&
      !!part.toolCall &&
      !answered.has(part.toolCall.id)
  )
}

/**
 * Whether the reply asks the person for something: an unanswered tool call,
 * or a result the renderer draws as an interactive card (a job or tool
 * approval, a proposal) that has not settled.
 */
export const replyWaitsOnPerson = (output: readonly ContentV2[] | undefined) =>
  hasUnansweredToolCall(output) || hasUnsettledCard(output)

/** A result drawn as an interactive card that has not settled. */
const hasUnsettledCard = (output: readonly ContentV2[] | undefined) =>
  !!output?.some(
    (part) =>
      part.type === "tool_result" &&
      isUnresolvedInteractiveResult(
        part.toolCallResponse?.output,
        part.toolCallResponse?.id
      )
  )

/**
 * Strip lightweight markdown syntax for a clean single-line preview without
 * altering the underlying message text or mangling snake_case identifiers.
 */
const stripPreviewMarkdown = (raw: string): string =>
  raw
    .replace(/^```[^\n]*$/gm, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|[^\w])__([^_]+)__(?=[^\w]|$)/g, "$1$2")
    // Emphasis hugs its words, so the signs in "2 * 3 * 4" stay.
    .replace(/(^|[^\w])\*([^*\s](?:[^*]*[^*\s])?)\*(?=[^\w]|$)/g, "$1$2")
    .replace(/(^|[^\w])_([^_]+)_(?=[^\w]|$)/g, "$1$2")

/** One line of plain text for a preview: markdown marks dropped, whitespace
 * folded, clipped. */
export const agentActivityPreview = (text: string) => {
  const line = stripPreviewMarkdown(text).replace(/\s+/g, " ").trim()
  // Clip by code point so an emoji is never split into a lone surrogate.
  const chars = Array.from(line)
  return chars.length > PREVIEW_LENGTH
    ? `${chars.slice(0, PREVIEW_LENGTH).join("").trimEnd()}…`
    : line
}

/**
 * Whether a turn is waiting on the person (an unanswered tool call or an
 * unsettled interactive card). Handles bounded-feed turns via their activity
 * summary as well as live and full-payload turns via output parts.
 */
export const turnWaitsOnPerson = (
  message: Pick<Memory, "output" | "feed">,
  live: { pending: boolean; output?: readonly ContentV2[] }
): boolean => {
  const output = live.pending ? live.output : message.output
  // A bounded-feed turn (DITTO-2802) sends its kept cards but not its
  // other tool parts; its summary counts the calls that have no result.
  // Without a summary, judge from the parts it did send, as for v2.
  const activity = !live.pending ? message.feed?.activity : undefined
  return activity
    ? activity.pendingToolCallCount > 0 || hasUnsettledCard(output)
    : replyWaitsOnPerson(output)
}

/**
 * Which note, if any, a pair rests as. Selection reads only server-owned
 * fields (`messageOrigin`, `agentSaved` with its one-sided fallback), never
 * the text or a caller-supplied metadata copy.
 *
 * An MCP exchange is a note from its first streamed frame (the live socket
 * row already carries the origin), so the prompt never flashes into the
 * feed. It stays inline only when the person may have to act on it: an
 * interrupted turn, or a reply waiting on an unanswered tool call or an
 * unsettled approval card.
 */
export const agentActivityNoteKind = (
  message: Memory,
  live: { pending: boolean; output?: readonly ContentV2[] }
): AgentActivityNoteKind | null => {
  // A workflow question is a one-sided system pair, so the feed also
  // marks it agentSaved. Keep it out of both saved-memory notes and
  // collapsed groups. ChatFeed still checks the owner, Space and thread.
  if (
    message.messageOrigin === SYSTEM_NOTIFICATION_ORIGIN &&
    message.source === "notification" &&
    message.metadata?.workflowQuestion
  )
    return null
  if (message.messageOrigin === AGENT_EXCHANGE_ORIGIN) {
    // Server-projected mention follow-ups (including historical turns saved
    // before MentionDelivery cleared message_origin) belong inline in the
    // conversation, never folded into an "Agent message via MCP" audit pill.
    if (message.mentionChain?.triggeredByAgentName) return null
    if (!message.input?.length) return null
    if (message.interrupted && !live.pending) return null
    return turnWaitsOnPerson(message, live) ? null : "exchange"
  }
  if (!live.pending && isAgentSavedMemoryPair(message)) return "saved"
  return null
}

/**
 * Keep a row's presentation stable while it is live (each switch remounts the
 * pair). Given the previous presentation and the fresh classification:
 * - an open audit dialog is never torn down: the note stays while it is open,
 *   and an approval that arrives is usable inside the dialog;
 * - a turn that went inline stays inline until it finishes, so a tool result
 *   arriving mid-stream does not fold it back into a note;
 * - otherwise (first frame, or a finished turn) the classification applies.
 */
export const settleAgentActivityNoteKind = (
  prev: AgentActivityNoteKind | null | undefined,
  next: AgentActivityNoteKind | null,
  state: { pending: boolean; dialogOpen: boolean }
): AgentActivityNoteKind | null => {
  if (prev === undefined) return next
  if (state.dialogOpen && prev !== null) return next ?? prev
  if (state.pending && prev === null) return null
  return next
}
