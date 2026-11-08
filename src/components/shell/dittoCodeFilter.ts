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

/**
 * A Ditto Router endpoint's agent (DITTO-2489): the built-in Ditto Code
 * endpoint or one the person made. Its threads are coding sessions the Router
 * recorded, so it lives under Code, never with the person's agents. Known by
 * the endpoint the server projects from its main thread (or the legacy
 * `inference_endpoint` kind), never by its default "inference:<slug>" title.
 */
export function isRouterEndpointAgent(agent: ChatAgent): boolean {
  if (agent.kind === "inference_endpoint") return true
  const inference = agent.metadata.inference
  if (!inference || typeof inference !== "object") return false
  const endpointId = (inference as { endpointId?: unknown }).endpointId
  return typeof endpointId === "string" && endpointId.trim() !== ""
}

const ROUTER_TITLE_PREFIX = "inference:"

/**
 * A Router endpoint's display name: the name the person gave it, else its
 * slug. The default "inference:" prefix is a storage convention, not a name.
 */
export function routerEndpointName(agent: ChatAgent): string {
  const name = agent.name.trim()
  if (name && !name.startsWith(ROUTER_TITLE_PREFIX)) return name
  const fromTitle = name.slice(ROUTER_TITLE_PREFIX.length).trim()
  if (fromTitle) return fromTitle
  const inference = agent.metadata.inference
  const slug =
    inference && typeof inference === "object"
      ? (inference as { slug?: unknown }).slug
      : undefined
  return typeof slug === "string" ? slug.trim() : ""
}

/**
 * The agents that own a positively identified Ditto Code session. A legacy
 * Ditto Code endpoint carries no system-kind marker and is known only this
 * way.
 */
export function dittoCodeAgentIds(
  sessions: readonly Session[]
): Set<string> {
  return new Set(
    sessions
      .filter(isDittoCodeSession)
      .map((session) => session.agentId ?? "")
      .filter(Boolean)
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
  const codeAgentIds = dittoCodeAgentIds(codeSessions)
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
