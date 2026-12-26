/**
 * What an agent has learned in its chats: topics, memories and search for the
 * Memory view in chat details. The Research agent has plenty, the Ops agent a
 * few, and every other agent has none.
 */
import type { AgentMemoryItem, AgentMemoryTopic } from "@/api/agentMemory"
import { route, type SimulatorRoute } from "./router"

type Memory = Omit<AgentMemoryItem, "id" | "timestamp"> & {
  daysAgo: number
  topics: string[]
}

const NOW = Date.UTC(2026, 3, 30, 16)
const DAY_MS = 86_400_000

const DESCRIPTIONS: Record<string, string> = {
  "Battery storage": "Home batteries: price, lifespan and which ones to buy.",
  "Heat pumps": "Replacing the gas boiler, and what installers have quoted.",
  "Solar panels": "Sizing a roof array for the house in Lisbon.",
}

const SUBJECTS: Array<[string, number]> = [
  ["Battery storage", 23],
  ["Heat pumps", 17],
  ["Solar panels", 14],
  ["Installer quotes", 11],
  ["Grid tariffs", 9],
  ["Lisbon house", 8],
  ["Subsidies", 6],
  ["Maria", 5],
  ["Insulation", 4],
  ["EV charger", 4],
  ["Noise limits", 3],
  ["Warranty", 2],
  ["Roof survey", 2],
  ["Neighbours", 1],
]

function researchMemories(): Memory[] {
  const total = 46
  return Array.from({ length: total }, (_, index) => {
    // Spreads each topic over the list, so topics overlap as real ones do.
    const topics = SUBJECTS.filter(
      ([, count], order) => (index * 7 + order * 11) % total < count
    ).map(([name]) => name)
    const about = topics[0] ?? "Lisbon house"
    return {
      title: `${about}: note ${index + 1}`,
      text: `You compared options for ${about.toLowerCase()} and asked to keep the total under €9,000.`,
      private: index < 12,
      daysAgo: index * 2,
      topics,
    }
  })
}

const MEMORIES: Record<string, Memory[]> = {
  "sim-chat-agent": researchMemories(),
  "sim-chat-agent-ops": [
    {
      title: "Deploys wait for the morning",
      text: "You asked never to start a deploy after 5 PM.",
      private: true,
      daysAgo: 0,
      topics: ["Deploys"],
    },
    {
      title: "Status goes to the team channel",
      text: "Post a short status note after each deploy.",
      private: false,
      daysAgo: 3,
      topics: ["Deploys", "Status notes"],
    },
  ],
}

function countTopics(memories: Memory[], except?: string): AgentMemoryTopic[] {
  const counts = new Map<string, number>()
  for (const name of memories.flatMap((memory) => memory.topics))
    if (name !== except) counts.set(name, (counts.get(name) ?? 0) + 1)
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({
      id: name,
      name,
      description: DESCRIPTIONS[name] ?? "",
      count,
    }))
}

export const agentMemoryRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/chat-agents/:agentId/memory", ({ params }) => {
    const memories = MEMORIES[params.agentId] ?? []
    return {
      topics: countTopics(memories),
      total: memories.length,
      privateTotal: memories.filter((memory) => memory.private).length,
    }
  }),
  route("GET", "/api/v5/chat-agents/:agentId/memories", ({ params, query }) => {
    const subjectId = query.get("subjectId")
    const words = (query.get("q") ?? "").toLowerCase().split(/\s+/)
    const memories = (MEMORIES[params.agentId] ?? []).filter(
      (memory) =>
        (!subjectId || memory.topics.includes(subjectId)) &&
        words.every((word) =>
          `${memory.title} ${memory.text}`.toLowerCase().includes(word)
        )
    )
    return {
      memories: memories.slice(0, 50).map((memory) => ({
        id: `${params.agentId}-${memory.title}`,
        title: memory.title,
        text: memory.text,
        private: memory.private,
        timestamp: new Date(NOW - memory.daysAgo * DAY_MS).toISOString(),
      })),
      related: subjectId ? countTopics(memories, subjectId).slice(0, 6) : [],
      partial: false,
    }
  }),
]
