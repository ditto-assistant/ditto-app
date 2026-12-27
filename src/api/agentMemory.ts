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

export const AgentMemoryGroupSchema = z.object({
  /** Its biggest topic. Empty for topics that fit no other group. */
  name: z.string(),
  /** Most memories first. */
  topicIds: z.array(z.string()),
  /** How many memories are about both topics, most first. */
  links: z
    .array(z.object({ a: z.string(), b: z.string(), count: z.number() }))
    .default([]),
  /** Memories about any topic in the group. */
  count: z.number(),
})
export type AgentMemoryGroup = z.infer<typeof AgentMemoryGroupSchema>

export const AgentMemoryOverviewSchema = z.object({
  /** Most memories first. */
  topics: z.array(AgentMemoryTopicSchema).default([]),
  /** Topics that come up together, biggest group first. */
  groups: z.array(AgentMemoryGroupSchema).default([]),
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
  filter: { subjectIds?: readonly string[]; q?: string }
): string {
  const params = new URLSearchParams(kgId ? { kg: kgId } : {})
  for (const id of filter.subjectIds ?? []) params.append("subjectId", id)
  if (filter.q) params.set("q", filter.q)
  return agentUrl(agentId, "memories", params)
}
