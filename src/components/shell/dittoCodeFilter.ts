import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  codeThreadJobId,
  DITTO_CODE_SYSTEM_KIND,
  isCodeThreadMetadata,
} from "@/lib/codeThreads"

/**
 * Ditto Code tasks are chat threads of the space's Ditto Code endpoint. They
 * live in Code, not in the Chats rail — and neither does that endpoint's
 * agent. Every Chats projection (contacts, hierarchy) filters through here.
 */
/** A code task's thread, or the Ditto Code endpoint's own thread. */
export function isDittoCodeSession(session: Session): boolean {
  return isCodeThreadMetadata(session.metadata) || !!codeThreadJobId(session.id)
}

function systemKindOf(metadata: Record<string, unknown>): string {
  const inference = metadata.inference
  if (inference && typeof inference === "object") {
    const kind = (inference as { systemKind?: unknown }).systemKind
    if (typeof kind === "string") return kind
  }
  return typeof metadata.system === "string" ? metadata.system : ""
}

/** The Ditto Code endpoint's agent. */
export function isDittoCodeAgent(
  agent: ChatAgent,
  codeAgentIds: ReadonlySet<string>
): boolean {
  return (
    codeAgentIds.has(agent.id) ||
    systemKindOf(agent.metadata) === DITTO_CODE_SYSTEM_KIND
  )
}

/** Sessions and agents with everything Ditto Code taken out. */
export function withoutDittoCode(
  sessions: readonly Session[],
  agents: readonly ChatAgent[] = [],
  knownSessions: readonly Session[] = []
): { sessions: Session[]; agents: ChatAgent[] } {
  // A projection can display only search results while already knowing the
  // endpoint identity from a loaded task outside those results.
  const codeSessions = [...sessions, ...knownSessions].filter(
    isDittoCodeSession
  )
  const codeAgentIds = new Set(
    codeSessions.map((session) => session.agentId ?? "").filter(Boolean)
  )
  // A legacy child can share an endpoint ID with a positively identified Code
  // thread. Its exact endpoint identity is safe; its display slug is not.
  const codeEndpointIds = new Set(
    codeSessions
      .map((session) => session.metadata?.inference?.endpointId)
      .filter((id): id is string => !!id)
  )
  const keptAgents = agents.filter(
    (agent) => !isDittoCodeAgent(agent, codeAgentIds)
  )
  const droppedAgentIds = new Set(
    agents
      .filter((agent) => isDittoCodeAgent(agent, codeAgentIds))
      .map((agent) => agent.id)
  )
  return {
    sessions: sessions.filter(
      (session) =>
        !isDittoCodeSession(session) &&
        !codeAgentIds.has(session.agentId ?? "") &&
        !codeEndpointIds.has(session.metadata?.inference?.endpointId ?? "") &&
        !droppedAgentIds.has(session.agentId ?? "")
    ),
    agents: keptAgents,
  }
}
