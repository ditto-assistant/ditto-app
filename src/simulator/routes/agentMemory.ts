/**
 * What an agent has learned in its chats: topics, memories and search for the
 * Memory view in chat details. The Research agent has plenty, the Ops agent a
 * few, and every other agent has none.
 */
import type {
  AgentMemoryGroup,
  AgentMemoryItem,
  AgentMemoryTopic,
} from "@/api/agentMemory"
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

/** Subjects that come up together, and how many memories each group has. */
const GROUPS: Array<{ memories: number; subjects: string[] }> = [
  {
    memories: 24,
    subjects: [
      "Battery storage",
      "Solar panels",
      "Installer quotes",
      "Roof survey",
      "Inverters",
      "Warranty",
      "Panel layout",
      "Backup power",
      "Delivery dates",
    ],
  },
  {
    memories: 17,
    subjects: [
      "Heat pumps",
      "Insulation",
      "Noise limits",
      "Radiators",
      "Hot water tank",
      "Boiler removal",
    ],
  },
  {
    memories: 12,
    subjects: ["Subsidies", "Paperwork", "Tax credit", "Maria", "Deadlines"],
  },
  {
    memories: 9,
    subjects: ["Grid tariffs", "EV charger", "Night rate", "Smart meter"],
  },
  { memories: 5, subjects: ["Lisbon house", "Neighbours", "Permits"] },
]

function researchMemories(): Memory[] {
  return GROUPS.flatMap(({ memories, subjects }, group) =>
    Array.from({ length: memories }, (_, index): Memory => {
      // The first subject is in most memories and later ones in fewer.
      const topics = subjects.filter(
        (_name, order) => (index + order * 2) % (order + 2) === 0
      )
      if (!topics.length) topics.push(subjects[0])
      const about = topics[index % topics.length]
      return {
        title: `${about}: note ${index + 1}`,
        text: `You compared options for ${about.toLowerCase()} and asked to keep the total under €9,000.`,
        private: index < 3,
        daysAgo: index * 3 + group,
        topics,
      }
    })
  ).sort((a, b) => a.daysAgo - b.daysAgo)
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

function countTopics(memories: Memory[]): AgentMemoryTopic[] {
  const counts = new Map<string, number>()
  for (const name of memories.flatMap((memory) => memory.topics))
    counts.set(name, (counts.get(name) ?? 0) + 1)
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({
      id: name,
      name,
      description: DESCRIPTIONS[name] ?? "",
      count,
    }))
}

/** Subjects of one group in `GROUPS`, or all of them for another agent. */
function groupTopics(memories: Memory[]): AgentMemoryGroup[] {
  const topicIds = countTopics(memories).map((topic) => topic.id)
  const known = GROUPS.map(({ subjects }) =>
    topicIds.filter((id) => subjects.includes(id))
  ).filter((ids) => ids.length)
  return (known.length ? known : topicIds.length ? [topicIds] : []).map(
    (ids) => ({
      name: ids[0],
      topicIds: ids,
      links: ids
        .flatMap((a, index) =>
          ids.slice(index + 1).map((b) => ({
            a,
            b,
            count: memories.filter(
              ({ topics }) => topics.includes(a) && topics.includes(b)
            ).length,
          }))
        )
        .filter((link) => link.count > 0)
        .sort((x, y) => y.count - x.count),
      count: memories.filter(({ topics }) =>
        topics.some((id) => ids.includes(id))
      ).length,
    })
  )
}

export const agentMemoryRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/chat-agents/:agentId/memory", ({ params }) => {
    const memories = MEMORIES[params.agentId] ?? []
    return {
      topics: countTopics(memories),
      groups: groupTopics(memories),
      total: memories.length,
      privateTotal: memories.filter((memory) => memory.private).length,
    }
  }),
  route("GET", "/api/v5/chat-agents/:agentId/memories", ({ params, query }) => {
    const subjectIds = query.getAll("subjectId")
    const words = (query.get("q") ?? "").toLowerCase().split(/\s+/)
    const memories = (MEMORIES[params.agentId] ?? []).filter(
      (memory) =>
        (!subjectIds.length ||
          memory.topics.some((id) => subjectIds.includes(id))) &&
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
      partial: false,
    }
  }),
]
