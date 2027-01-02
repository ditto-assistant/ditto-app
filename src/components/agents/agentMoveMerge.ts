import type { QueryClient } from "@tanstack/solid-query"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { agentInferenceEndpointId, type ChatAgent } from "@/api/chatAgents"
import type { InferenceEndpoint } from "@/api/inferenceEndpoints"
import {
  type GraphSwitcherGroup,
  groupGraphSwitcherGraphs,
} from "@/components/graphSwitcherGraphs"
import { MAIN_AGENT_ID } from "@/components/threads/agentFolders"
import { isMentionableDittoAgent } from "@/lib/chat/mentionSearch"

/** "" and "main" both address the caller's personal main memory. */
export function normalizeKg(kg: string | undefined | null): string {
  return !kg || kg === "main" ? "" : kg
}

/**
 * Whether an agent may be moved to another Space, merged away, or transferred.
 * Main Agents (personal "main" and per-Space "main:<kg>" / kind="main"),
 * template agents, and synthetic sidebar containers stay put.
 */
export function canMoveChatAgent(
  agent: Pick<ChatAgent, "id" | "kind"> | undefined | null
): boolean {
  if (!agent) return false
  if (
    agent.kind === "main" ||
    agent.id === MAIN_AGENT_ID ||
    agent.id.startsWith("main:")
  ) {
    return false
  }
  if (agent.id.startsWith("template-")) return false
  if (agent.id === "other-apps") return false
  return true
}

/**
 * Whether the caller can write to an agent's source Space. When the agent
 * belongs to the active Space (treating "" and "main" as equivalent), reuse
 * the active Space's `canWrite`; otherwise check only the active account's
 * cached `accessibleKnowledgeGraphs` entry and fail closed if read-only or
 * unknown.
 */
export function canWriteAgentSourceSpace(
  agentKgId: string | undefined | null,
  activeKgId: string | undefined | null,
  activeCanWrite: boolean,
  queryClient?: QueryClient,
  userUid?: string | null
): boolean {
  if (agentKgId == null) return activeCanWrite
  const agentKg = normalizeKg(agentKgId)
  const activeKg = normalizeKg(activeKgId)
  if (agentKg === activeKg) return activeCanWrite
  if (!queryClient || !userUid) return false
  const data = queryClient.getQueryData<{
    knowledgeGraphs?: readonly AccessibleKnowledgeGraph[]
  }>(["accessibleKnowledgeGraphs", userUid])
  const match = data?.knowledgeGraphs?.find((g) =>
    agentKg === "" ? g.isMain : g.kgID === agentKg
  )
  return match ? match.canWrite : false
}

/** The `targetKg` a move / accept sends for a destination graph. */
export function moveTargetKg(graph: AccessibleKnowledgeGraph): string {
  return graph.isMain ? "main" : graph.kgID
}

/** Whether an accessible graph IS the graph identified by `currentKgID`. */
export function isCurrentGraph(
  graph: AccessibleKnowledgeGraph,
  currentKgID: string
): boolean {
  const current = normalizeKg(currentKgID)
  if (current === "") return graph.isMain || normalizeKg(graph.kgID) === ""
  return graph.kgID === current
}

/**
 * Destination picker for "Move to another Space": every graph the caller can
 * write to except the one the agent is already in, grouped the way the graph
 * switcher groups them (Main Memory / Your Spaces / one group per company).
 */
export function moveDestinationGroups(
  graphs: readonly AccessibleKnowledgeGraph[],
  currentKgID: string
): GraphSwitcherGroup[] {
  return groupGraphSwitcherGraphs(
    graphs.filter((g) => g.canWrite && !isCurrentGraph(g, currentKgID))
  )
}

/**
 * Agents a source agent can be merged into: every other live agent of the same
 * graph, the Main Agent first, then alphabetically. The Main Agent itself is a
 * valid target but never a source (it cannot be merged away). Router endpoints,
 * connected apps' inboxes and Ditto Code are stored like agents but are not the
 * person's, and a merge can't be undone, so they are never offered.
 */
export function mergeCandidates(
  agents: readonly ChatAgent[],
  sourceAgentId: string,
  codeAgentIds?: ReadonlySet<string>
): ChatAgent[] {
  return agents
    .filter(
      (a) => a.id !== sourceAgentId && isMentionableDittoAgent(a, codeAgentIds)
    )
    .sort((a, b) => {
      if (a.id === MAIN_AGENT_ID) return -1
      if (b.id === MAIN_AGENT_ID) return 1
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    })
}

/** True when both agents front an inference endpoint (merge deletes the source's). */
export function bothInferenceEndpoints(
  source: Pick<ChatAgent, "connections">,
  target: Pick<ChatAgent, "connections">
): boolean {
  return (
    agentInferenceEndpointId(source) !== null &&
    agentInferenceEndpointId(target) !== null
  )
}

export type EndpointAgentResolution =
  /** The endpoint's agent is in the active graph's agent list. */
  | { status: "resolved"; agent: ChatAgent }
  /** The endpoint records into a different graph than the one being viewed. */
  | { status: "other-graph" }
  /**
   * No agent carries this endpoint's connection yet: the endpoint has never
   * recorded a turn, so its (thread-derived) agent id is unknown to the client.
   */
  | { status: "no-turns" }

/**
 * An inference endpoint's agent is the ChatAgent whose connections include an
 * `inference_endpoint` entry pointing at the endpoint. The agent list is scoped
 * to the active graph, so an endpoint recording elsewhere cannot be resolved
 * from here.
 */
export function resolveEndpointAgent(
  endpoint: Pick<InferenceEndpoint, "id" | "kgId">,
  agents: readonly ChatAgent[],
  currentKgID: string
): EndpointAgentResolution {
  const agent = agents.find((a) => agentInferenceEndpointId(a) === endpoint.id)
  if (agent) return { status: "resolved", agent }
  if (normalizeKg(endpoint.kgId) !== normalizeKg(currentKgID)) {
    return { status: "other-graph" }
  }
  return { status: "no-turns" }
}
