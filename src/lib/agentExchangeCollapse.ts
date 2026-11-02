import { createRoot, createStore } from "solid-js"
import type { ContentV2, Memory } from "@/api/getMemories"

/** The only server-owned origin whose exchanges rest collapsed. */
export const AGENT_EXCHANGE_ORIGIN = "mcp"

const PREVIEW_LENGTH = 160

// Pair ids the person opened (or watched arrive live) this session. A reload
// returns every saved agent exchange to its collapsed resting state.
const [opened, setOpened] = createRoot(() =>
  createStore<Record<string, true>>({})
)

export const agentExchangeOpened = opened

export const openAgentExchange = (pairId: string) => {
  setOpened((state) => {
    state[pairId] = true
  })
}

export const closeAgentExchange = (pairId: string) => {
  setOpened((state) => {
    delete state[pairId]
  })
}

/**
 * A reply that still holds a tool call without its result is waiting on
 * something (an approval, a question). Collapsing it would hide the one thing
 * the person has to act on, so such an exchange stays open.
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

/** One line of the prompt for the collapsed row: whitespace folded, clipped. */
export const agentExchangePreview = (prompt: string) => {
  const line = prompt.replace(/\s+/g, " ").trim()
  return line.length > PREVIEW_LENGTH
    ? `${line.slice(0, PREVIEW_LENGTH).trimEnd()}…`
    : line
}

/**
 * Whether a saved pair is an agent exchange that may rest collapsed. Reads
 * only the server-owned `messageOrigin`, never the text or source.
 */
export const isRestingAgentExchange = (message: Memory) =>
  message.messageOrigin === AGENT_EXCHANGE_ORIGIN &&
  !!message.input?.length &&
  !message.interrupted &&
  !hasUnansweredToolCall(message.output)
