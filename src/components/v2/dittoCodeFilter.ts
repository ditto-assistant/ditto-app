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
const DITTO_CODE_SLUG = /^ditto-code(-[0-9a-f]{8})?$/
const DITTO_CODE_AGENT_NAME = /^inference:ditto-code(-[0-9a-f]{8})?$/
// `source` of the endpoint's agent and thread ("inference:ditto-code") and of
// the MCP connection a task's VM opens back to Ditto ("ditto-code").
const DITTO_CODE_SOURCE = /^(inference:)?ditto-code(-[0-9a-f]{8})?$/

function sourceOf(metadata: unknown): string {
  if (!metadata || typeof metadata !== "object") return ""
  const source = (metadata as { source?: unknown }).source
  return typeof source === "string" ? source : ""
}

/** A code task's thread, or the Ditto Code endpoint's own thread. */
export function isDittoCodeSession(session: Session): boolean {
  return (
    isCodeThreadMetadata(session.metadata) ||
    !!codeThreadJobId(session.id) ||
    DITTO_CODE_SLUG.test(session.metadata?.inference?.slug ?? "") ||
    DITTO_CODE_SOURCE.test(sourceOf(session.metadata))
  )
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
    systemKindOf(agent.metadata) === DITTO_CODE_SYSTEM_KIND ||
    DITTO_CODE_AGENT_NAME.test(agent.name.trim()) ||
    DITTO_CODE_SOURCE.test(sourceOf(agent.metadata))
  )
}

/** Sessions and agents with everything Ditto Code taken out. */
export function withoutDittoCode(
  sessions: readonly Session[],
  agents: readonly ChatAgent[] = []
): { sessions: Session[]; agents: ChatAgent[] } {
  const codeAgentIds = new Set(
    sessions
      .filter(isDittoCodeSession)
      .map((session) => session.agentId ?? "")
      .filter(Boolean)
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
        !droppedAgentIds.has(session.agentId ?? "")
    ),
    agents: keptAgents,
  }
}
