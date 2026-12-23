import type { ChatAgent } from "@/api/chatAgents"
import { isInferenceSession, type Session } from "@/api/sessions"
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
  return (
    session.metadata?.personalPR === true ||
    isCodeThreadMetadata(session.metadata) ||
    !!codeThreadJobId(session.id)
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
    agent.metadata.personalPR === true ||
    systemKindOf(agent.metadata) === DITTO_CODE_SYSTEM_KIND
  )
}

const ROUTER_TITLE_PREFIX = "inference:"
const LEGACY_ROUTER_ID_PREFIX = "external:inference-"
const LEGACY_ROUTER_ID_PATTERN = /^external:inference-[0-9a-f]{12}$/

function hasInferencePrefix(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.trim().toLowerCase().startsWith(ROUTER_TITLE_PREFIX)
  )
}

function hasInferenceIdPrefix(value: unknown): boolean {
  if (typeof value !== "string") return false
  const trimmed = value.trim().toLowerCase()
  return (
    trimmed.startsWith(ROUTER_TITLE_PREFIX) ||
    LEGACY_ROUTER_ID_PATTERN.test(trimmed)
  )
}

function stripInferencePrefix(value: unknown): string {
  if (typeof value !== "string") return ""
  const trimmed = value.trim()
  if (trimmed.toLowerCase().startsWith(ROUTER_TITLE_PREFIX)) {
    return trimmed.slice(ROUTER_TITLE_PREFIX.length).trim()
  }
  return trimmed
}

function stripInferenceIdPrefix(value: unknown): string {
  if (typeof value !== "string") return ""
  const trimmed = value.trim()
  const lower = trimmed.toLowerCase()
  if (LEGACY_ROUTER_ID_PATTERN.test(lower)) {
    return trimmed.slice(LEGACY_ROUTER_ID_PREFIX.length).trim()
  }
  return stripInferencePrefix(trimmed)
}

/**
 * A Ditto Router endpoint's agent (DITTO-2489): the built-in Ditto Code
 * endpoint or one the person made. Its threads are coding sessions the Router
 * recorded, so it lives under Code, never with the person's agents or Apps.
 *
 * Recognized by server-owned Router identity:
 * - `kind === "inference_endpoint"`
 * - `inference:` or `external:inference-` prefixed agent / main-thread ID
 * - projected `metadata.inference.endpointId`
 * - a backend-promoted sidebarApp / MCP container carrying an `inference:` prefix
 *
 * A person-made chat agent that merely has a display title starting with
 * `"inference:"` is still never hijacked.
 */
export function isRouterEndpointAgent(agent: ChatAgent): boolean {
  if (agent.kind === "inference_endpoint") return true
  if (
    hasInferenceIdPrefix(agent.id) ||
    hasInferenceIdPrefix(agent.mainThreadId)
  )
    return true
  // A connection can point several ordinary agents (even Main) at one endpoint.
  // Only its own history container belongs in Code.
  const inference = agent.metadata.inference
  if (inference && typeof inference === "object") {
    const endpointId = (inference as { endpointId?: unknown }).endpointId
    if (typeof endpointId === "string" && endpointId.trim() !== "") return true
  }
  const sidebarApp = agent.metadata.sidebarApp
  const isBackendAppOrMCP =
    agent.kind === "mcp" ||
    agent.metadata.mcpAutoCreated === true ||
    (!!sidebarApp &&
      typeof sidebarApp === "object" &&
      (sidebarApp as { placement?: unknown }).placement === "apps")
  if (isBackendAppOrMCP) {
    if (
      hasInferencePrefix(agent.name) ||
      hasInferencePrefix(agent.metadata.source)
    ) {
      return true
    }
    if (sidebarApp && typeof sidebarApp === "object") {
      const appObj = sidebarApp as { slug?: unknown; displayName?: unknown }
      if (
        hasInferencePrefix(appObj.slug) ||
        hasInferencePrefix(appObj.displayName)
      ) {
        return true
      }
    }
  }
  return false
}

/**
 * A Router endpoint's display name: the name the person gave it, else its
 * slug. The default "inference:" prefix is a storage convention, not a name.
 */
export function routerEndpointName(agent: ChatAgent): string {
  const name = agent.name.trim()
  if (name && !hasInferencePrefix(name)) return name
  const fromTitle = stripInferencePrefix(name)
  if (fromTitle) return fromTitle
  const inference = agent.metadata.inference
  const slug =
    inference && typeof inference === "object"
      ? (inference as { slug?: unknown }).slug
      : undefined
  if (typeof slug === "string" && slug.trim()) return slug.trim()
  if (hasInferenceIdPrefix(agent.id)) {
    const fromId = stripInferenceIdPrefix(agent.id)
    if (fromId) return fromId
  }
  if (hasInferenceIdPrefix(agent.mainThreadId)) {
    const fromMain = stripInferenceIdPrefix(agent.mainThreadId)
    if (fromMain) return fromMain
  }
  if (hasInferencePrefix(agent.metadata.source)) {
    const fromSource = stripInferencePrefix(agent.metadata.source)
    if (fromSource) return fromSource
  }
  const connName = agent.connections
    .find((c) => c.kind === "inference_endpoint" && !c.revokedAt && c.name)
    ?.name.trim()
  return connName ? stripInferencePrefix(connName) : ""
}

/**
 * Whether an open thread belongs to a Ditto Router endpoint (and not a Ditto
 * Code sandbox job), so the shell keeps it framed under the Code tab.
 */
export function isRouterThread(
  threadId: string,
  session: Session | undefined,
  agents: readonly ChatAgent[] = []
): boolean {
  if (!threadId) return false
  if (session && isDittoCodeSession(session)) return false
  if (session && isInferenceSession(session)) return true
  if (hasInferenceIdPrefix(threadId)) return true
  const ownerId =
    session?.agentId ||
    session?.metadata?.agentId ||
    session?.metadata?.agentUserID ||
    ""
  if (ownerId && hasInferenceIdPrefix(ownerId)) return true
  if (ownerId) {
    const owner = agents.find((agent) => agent.id === ownerId)
    if (owner && isRouterEndpointAgent(owner)) return true
  }
  return false
}

/**
 * The agents that own a positively identified Ditto Code session. A legacy
 * Ditto Code endpoint carries no system-kind marker and is known only this
 * way.
 */
export function dittoCodeAgentIds(sessions: readonly Session[]): Set<string> {
  return new Set(
    sessions
      .filter(
        (session) =>
          isDittoCodeSession(session) && session.metadata?.personalPR !== true
      )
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
      .filter((session) => session.metadata?.personalPR !== true)
      .map((session) => session.metadata?.inference?.endpointId)
      .filter((id): id is string => !!id)
  )
  const keptAgents = agents.filter(
    (agent) => !isDittoCodeAgent(agent, codeAgentIds)
  )
  const droppedAgentIds = new Set(
    agents
      .filter(
        (agent) =>
          agent.metadata.personalPR !== true &&
          isDittoCodeAgent(agent, codeAgentIds)
      )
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
