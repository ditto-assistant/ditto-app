import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"

/**
 * The bot a chat belongs to, when it is not Main Ditto. Read by everything
 * that names who you are talking to (header, composer placeholder, empty
 * state), so they never disagree. Undefined for Main Ditto and for chats
 * whose agent has not loaded.
 */
export function activeBotFor(
  threadId: string | null | undefined,
  sessions: readonly Session[],
  agents: readonly ChatAgent[]
): ChatAgent | undefined {
  if (!threadId || threadId === "main") return undefined
  const session = sessions.find((row) => row.id === threadId)
  const agentId =
    session?.agentId ?? agents.find((row) => row.mainThreadId === threadId)?.id
  if (!agentId || agentId === "main") return undefined
  const agent = agents.find((row) => row.id === agentId)
  return agent && agent.kind !== "main" && agent.name.trim() ? agent : undefined
}

/** True when the thread is the bot's own main chat, not one of its others. */
export function isBotMainThread(agent: ChatAgent, threadId: string): boolean {
  return threadId === (agent.mainThreadId || agent.id)
}
