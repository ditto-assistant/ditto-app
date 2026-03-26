import { route } from "../lib/router"
import type { Memory, Scenario } from "../scenarios/_schema"

function searchMemories(scenario: Scenario, queries: string[]): Memory[] {
  const allMemories = Object.values(scenario.memories).flat()
  if (!queries.length) return allMemories.slice(0, 10)

  const lowerQueries = queries.map((q) => q.toLowerCase())

  return allMemories.filter((m) => {
    const text = [
      ...m.input.map((c) => c.content),
      ...m.output.map((c) => c.content),
    ]
      .join(" ")
      .toLowerCase()
    return lowerQueries.some((q) => text.includes(q))
  })
}

export function registerMemoryRoutes() {
  // Top memory subjects (home screen graph)
  route(
    "GET",
    "/api/v4/users/:user_id/memories/top-subjects",
    (_req, _url, _params, scenario) => {
      return Response.json(
        scenario.topMemorySubjects ?? {
          memories: [],
          details: {},
          subjects: [],
          externalMemories: [],
        }
      )
    }
  )

  // Single memory by pairId
  route(
    "GET",
    "/api/v3/users/:user_id/memories/:pair_id",
    (_req, _url, params, scenario) => {
      const memories = scenario.memories?.[params.pair_id]
      return Response.json({ memories: memories ?? [] })
    }
  )

  // Search with details
  route(
    "GET",
    "/api/v4/users/:user_id/memories/search-with-details",
    (_req, url, _params, scenario) => {
      const queriesParam = url.searchParams.get("queries") ?? ""
      const queries = queriesParam.split(",").filter(Boolean)
      const memories = searchMemories(scenario, queries)

      // Build details from topMemorySubjects.details or empty
      const details: Record<string, any> = {}
      for (const m of memories) {
        if (scenario.topMemorySubjects?.details?.[m.id]) {
          details[m.id] = scenario.topMemorySubjects.details[m.id]
        } else {
          details[m.id] = {
            id: m.id,
            firestorePairId: m.id,
            title: m.input?.[0]?.content?.slice(0, 50) ?? "Memory",
            description: m.output?.[0]?.content?.slice(0, 100) ?? "",
            timestamp: m.timestamp,
            subjects: [],
          }
        }
      }

      return Response.json({ memories, details, externalMemories: [] })
    }
  )

  // Memory network (related memories)
  route(
    "GET",
    "/api/v4/users/:user_id/memories/:pair_id/network",
    (_req, _url, params, scenario) => {
      const memories = scenario.memories?.[params.pair_id] ?? []
      return Response.json({ memories, details: {}, externalMemories: [] })
    }
  )
}
