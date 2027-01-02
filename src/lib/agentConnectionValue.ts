import type { ConnectionDuration, SessionCooldown } from "./connectionDuration"
import type { ChatAgent } from "@/api/chatAgents"
import { isRouterEndpointAgentId } from "./routerEndpointAgentId"

/**
 * Agents that can receive an external connection. A Router endpoint's own
 * agent only records that endpoint's calls, so it is not one of them.
 */
export function isAttachableAgent(
  agent: Pick<ChatAgent, "id" | "status" | "kind"> &
    // The sign-in pages read these rows without a schema's defaults.
    Partial<Pick<ChatAgent, "mainThreadId" | "metadata">>
): boolean {
  const inference = agent.metadata?.inference as
    | { endpointId?: unknown }
    | null
    | undefined
  return (
    agent.status === "active" &&
    !isRouterEndpointAgentId(agent.id) &&
    !isRouterEndpointAgentId(agent.mainThreadId ?? "") &&
    !inference?.endpointId &&
    (agent.kind === "chat" || agent.kind === "mcp" || agent.kind === "main")
  )
}

/** Sentinel agent id meaning "create a new agent with `newAgentName`". */
export const NEW_AGENT_ID = "__new__"
/** The user's Main Agent. */
export const MAIN_AGENT_ID = "main"

export interface AgentConnectionValue {
  /** Existing agent id, `MAIN_AGENT_ID`, or `NEW_AGENT_ID`. */
  agentId: string
  /** Name for the agent created when `agentId === NEW_AGENT_ID`. */
  newAgentName: string
  /** Display name of the connection (key / grant). */
  name: string
  duration: ConnectionDuration
  cooldownSeconds: SessionCooldown
}

export function defaultAgentConnectionValue(
  overrides: Partial<AgentConnectionValue> = {}
): AgentConnectionValue {
  return {
    agentId: MAIN_AGENT_ID,
    newAgentName: "",
    name: "",
    duration: "1mo",
    cooldownSeconds: 600,
    ...overrides,
  }
}

/** The agent fields a connection request carries, from a form value. */
export function agentTargetFor(
  value: AgentConnectionValue
):
  | { agentId: string; newAgentName?: undefined }
  | { agentId?: undefined; newAgentName: string } {
  if (value.agentId === NEW_AGENT_ID) {
    return { newAgentName: value.newAgentName.trim() }
  }
  return { agentId: value.agentId }
}

/** True when the value can be submitted. */
export function agentConnectionValueValid(
  value: AgentConnectionValue
): boolean {
  if (value.agentId === NEW_AGENT_ID)
    return value.newAgentName.trim().length > 0
  return value.agentId.trim().length > 0
}
