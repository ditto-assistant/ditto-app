import type { ChatAgent } from "@/api/chatAgents"
import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { mainAgentVisibleName } from "@/lib/mainAgentIdentity"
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
    session?.agentId ??
    agents.find(
      (row) =>
        row.mainThreadId === threadId ||
        (!row.mainThreadId && row.id === threadId)
    )?.id
  if (!agentId || agentId === "main") return undefined
  const agent = agents.find((row) => row.id === agentId)
  // A connector agent is the bridge for an outside chat (Telegram, Slack),
  // not a bot you talk to; that chat is named by its own room or contact.
  return agent &&
    agent.kind !== "main" &&
    agent.kind !== "connector" &&
    agent.name.trim()
    ? agent
    : undefined
}

/** True when the thread is the bot's own main chat, not one of its others. */
export function isBotMainThread(agent: ChatAgent, threadId: string): boolean {
  return threadId === (agent.mainThreadId || agent.id)
}

/**
 * Use the sidebar suffix only for namesakes in the current Space. Like the
 * sidebar, archived and deleted agents don't count, but one that is open keeps its label.
 */
export function distinctBotLabel(
  agentId: string,
  agents: readonly ChatAgent[],
  kgID: string,
  dittoLabel: string
): string | undefined {
  const scoped = agents.filter(
    (agent) =>
      (agent.kgId || "") === kgID &&
      agent.kind !== "connector" &&
      ((agent.status !== "archived" && agent.status !== "deleted") ||
        agent.id === agentId)
  )
  const selected = scoped.find((agent) => agent.id === agentId)
  if (!selected) return
  const labels = agentDisplayLabels(scoped, (agent) =>
    agent.kind === "main"
      ? mainAgentVisibleName(agent.name, dittoLabel)
      : agent.name
  )
  const label = labels.get(agentId)
  return label !== selected.name ? label : undefined
}
