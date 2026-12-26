import { z } from "zod"

/** What one agent has learned in its chats (`/api/v5/chat-agents/{id}/memory`). */

export const AgentMemoryTopicSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().default(""),
  /** How many of the agent's memories are about this topic. */
  count: z.number(),
})
export type AgentMemoryTopic = z.infer<typeof AgentMemoryTopicSchema>

export const AgentMemoryOverviewSchema = z.object({
  /** Most memories first. */
  topics: z.array(AgentMemoryTopicSchema).default([]),
  total: z.number().default(0),
  /** Memories no other custom agent can recall. The rest are shared. */
  privateTotal: z.number().default(0),
})
export type AgentMemoryOverview = z.infer<typeof AgentMemoryOverviewSchema>

export const AgentMemoryItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  text: z.string(),
  timestamp: z.coerce.date(),
  private: z.boolean().default(false),
})
export type AgentMemoryItem = z.infer<typeof AgentMemoryItemSchema>

export const AgentMemoryListSchema = z.object({
  /** Newest first, capped by the server. */
  memories: z.array(AgentMemoryItemSchema).default([]),
  /** Topics these memories are also about. */
  related: z.array(AgentMemoryTopicSchema).default([]),
  /** A search that did not reach the agent's oldest memories. */
  partial: z.boolean().default(false),
})
export type AgentMemoryList = z.infer<typeof AgentMemoryListSchema>

function agentUrl(agentId: string, route: string, params: URLSearchParams) {
  const query = params.toString()
  return `/api/v5/chat-agents/${encodeURIComponent(agentId)}/${route}${query ? `?${query}` : ""}`
}

export function agentMemoryUrl(
  agentId: string,
  kgId: string | undefined
): string {
  return agentUrl(
    agentId,
    "memory",
    new URLSearchParams(kgId ? { kg: kgId } : {})
  )
}

export function agentMemoriesUrl(
  agentId: string,
  kgId: string | undefined,
  filter: { subjectId?: string; q?: string }
): string {
  const params = new URLSearchParams(kgId ? { kg: kgId } : {})
  if (filter.subjectId) params.set("subjectId", filter.subjectId)
  if (filter.q) params.set("q", filter.q)
  return agentUrl(agentId, "memories", params)
}
