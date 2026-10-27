import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { ChatAgent } from "@/api/chatAgents"
import { normalizeKg } from "@/components/agents/agentMoveMerge"

export const AGENT_LOCATION_SPACE_BATCH = 12
export const AGENT_LOCATION_PAGE_SIZE = 30
export const AGENT_LOCATION_CONCURRENCY = 3

export function agentSpaceKg(graph: AccessibleKnowledgeGraph): string {
  return graph.isMain ? "" : normalizeKg(graph.kgID)
}

/** Only the authoritative accessible directory supplies search destinations. */
export function readableAgentSpaces(
  graphs: readonly AccessibleKnowledgeGraph[]
): AccessibleKnowledgeGraph[] {
  const unique = new Map<string, AccessibleKnowledgeGraph>()
  for (const graph of graphs) {
    if (!graph.canRead || (!graph.isMain && (!graph.kgID || !graph.alias)))
      continue
    const key = agentSpaceKg(graph)
    if (!unique.has(key)) unique.set(key, graph)
  }
  return [...unique.values()]
}

export function agentBelongsToSpace(
  agent: ChatAgent,
  graph: AccessibleKnowledgeGraph
): boolean {
  return (
    normalizeKg(agent.kgId) === agentSpaceKg(graph) &&
    agent.status !== "archived" &&
    agent.status !== "deleted"
  )
}

/** One route transaction resets the old Space before selecting the new chat. */
export function agentLocationHref(
  graph: AccessibleKnowledgeGraph,
  agent: ChatAgent,
  search = ""
): string | undefined {
  if (!graph.canRead || !agentBelongsToSpace(agent, graph)) return undefined
  const params = new URLSearchParams(search)
  params.delete("artifact")
  params.delete("owner")
  if (graph.isMain) params.delete("graph")
  else params.set("graph", graph.alias)
  const pathname = agent.mainThreadId
    ? `/chat/${encodeURIComponent(agent.mainThreadId)}`
    : "/chat"
  return `${pathname}${params.size ? `?${params}` : ""}`
}
