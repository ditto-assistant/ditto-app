import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { disambiguateConnectorTitles } from "@/lib/connectorThreadTitles"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"

export function v2ChatHeaderTitle(
  threadId: string | null,
  sessions: readonly Session[],
  agents: readonly ChatAgent[],
  kgID: string | undefined
): string {
  const main = resolveMainAgentIdentity(kgID, agents, sessions)
  if (!threadId || threadId === "main" || threadId === main.mainThreadId) {
    return main.name
  }
  const session = sessions.find((entry) => entry.id === threadId)
  if (!session) return "Chat"
  if (session.type === "external" && session.metadata?.provider) {
    return (
      disambiguateConnectorTitles(
        sessions.filter((entry) => entry.type === "external")
      ).get(threadId) ||
      session.title ||
      "Chat"
    )
  }
  return session.title || "Chat"
}
