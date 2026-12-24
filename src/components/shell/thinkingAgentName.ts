import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  mainAgentDisplayName,
  resolveMainAgentIdentity,
} from "@/lib/mainAgentIdentity"
import { activeBotFor } from "./activeBot"

/** Who is thinking when nothing more specific is known. */
export const DEFAULT_THINKING_AGENT_NAME = "Ditto"

/**
 * The name in "<name> is thinking…" while a chat's reply is in flight
 * (DITTO-1996): the chat's bot when it has one, otherwise its Main. Main
 * keeps a name the user gave it; the stock "Main Ditto" reads as "Ditto".
 */
/**
 * The thinking name for an agent row: Main keeps a name the user gave it
 * (stock "Main Ditto" reads as "Ditto"), and a connector bridge is never the
 * one thinking: Ditto replies in its chats.
 */
export function thinkingNameForAgent(
  agent: Pick<ChatAgent, "kind" | "name">
): string {
  const name = agent.name.trim()
  if (agent.kind === "connector" || !name) return DEFAULT_THINKING_AGENT_NAME
  if (agent.kind === "main") {
    const main = mainAgentDisplayName(name)
    return main === "Main Ditto" ? DEFAULT_THINKING_AGENT_NAME : main
  }
  return name
}

export function thinkingAgentName(
  threadId: string | null | undefined,
  sessions: readonly Session[],
  agents: readonly ChatAgent[],
  kgID: string | undefined
): string {
  const bot = activeBotFor(threadId, sessions, agents)
  if (bot) return bot.name.trim()
  const main = resolveMainAgentIdentity(kgID, agents, sessions).name
  return main === "Main Ditto" ? DEFAULT_THINKING_AGENT_NAME : main
}
