import type { ContentV2, Memory } from "@/api/getMemories"
import { isAgentSavedMemoryPair } from "@/lib/memory-utils"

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
    if (part.type === "tool_result" && id) answered.add(id)
  }
  return output.some(
    (part) =>
      part.type === "tool_call" &&
      !!part.toolCall &&
      !answered.has(part.toolCall.id)
  )
}

/** One line of text for the note: whitespace folded, clipped. */
export const agentActivityPreview = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length > PREVIEW_LENGTH
    ? `${line.slice(0, PREVIEW_LENGTH).trimEnd()}…`
    : line
}

/**
 * Which note, if any, a pair rests as. Selection reads only server-owned
 * fields (`messageOrigin`, `agentSaved` with its one-sided fallback), never
 * the text or a caller-supplied metadata copy.
 *
 * An MCP exchange is a note from its first streamed frame (the live socket
 * row already carries the origin), so the prompt never flashes into the
 * feed. It stays inline only when the person may have to act on it: an
 * interrupted turn, or a reply waiting on an unanswered tool call.
 */
export const agentActivityNoteKind = (
  message: Memory,
  live: { pending: boolean; output?: readonly ContentV2[] }
): AgentActivityNoteKind | null => {
  if (message.messageOrigin === AGENT_EXCHANGE_ORIGIN) {
    if (!message.input?.length) return null
    if (message.interrupted && !live.pending) return null
    const output = live.pending ? live.output : message.output
    return hasUnansweredToolCall(output) ? null : "exchange"
  }
  if (!live.pending && isAgentSavedMemoryPair(message)) return "saved"
  return null
}
