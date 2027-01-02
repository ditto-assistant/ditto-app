const ROUTER_ENDPOINT_AGENT_ID_RE = /^external:inference-[0-9a-f]{12}$/

/**
 * True for the agent a Ditto Router endpoint keeps its own history in. The
 * backend stores it as a chat agent, so its kind does not tell it apart.
 */
export function isRouterEndpointAgentId(id: string): boolean {
  const normalized = id.trim().toLowerCase()
  return (
    normalized.startsWith("inference:") ||
    ROUTER_ENDPOINT_AGENT_ID_RE.test(normalized)
  )
}
