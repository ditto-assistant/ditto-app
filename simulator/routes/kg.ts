import { route } from "../lib/router"
import type { Scenario, Subject } from "../scenarios/_schema"

function searchSubjects(scenario: Scenario, query: string): Subject[] {
  const subjects = scenario.subjects?.results ?? []
  if (!query) return subjects.slice(0, 5)

  const lower = query.toLowerCase()
  return subjects.filter(
    (s) =>
      s.subjectText.toLowerCase().includes(lower) ||
      (s.description?.toLowerCase().includes(lower) ?? false)
  )
}

export function registerKGRoutes() {
  // Top subjects
  route(
    "GET",
    "/api/v4/users/:user_id/kg/subjects/top",
    (_req, url, _params, scenario) => {
      const limit = parseInt(url.searchParams.get("limit") ?? "15", 10)
      const offset = parseInt(url.searchParams.get("offset") ?? "0", 10)
      const results = scenario.subjects?.results ?? []
      const sliced = results.slice(offset, offset + limit)

      return Response.json({
        results: sliced,
        metadata: {
          limit,
          offset,
          totalCount: results.length,
        },
      })
    }
  )

  // Search subjects
  route(
    "GET",
    "/api/v4/users/:user_id/kg/subjects/search",
    (_req, url, _params, scenario) => {
      const query = url.searchParams.get("query") ?? ""
      const topK = parseInt(url.searchParams.get("topK") ?? "5", 10)
      const results = searchSubjects(scenario, query).slice(0, topK)

      return Response.json({
        results: results.map((s, i) => ({
          ...s,
          similarity: 0.95 - i * 0.05,
        })),
      })
    }
  )

  // Pairs by subject
  route(
    "GET",
    "/api/v4/users/:user_id/kg/subjects/pairs",
    (_req, url, _params, scenario) => {
      const subjectIds = url.searchParams.get("subjectIds")?.split(",") ?? []
      // Return all memory pair IDs as a simple approximation
      const pairIds = Object.keys(scenario.memories ?? {})

      return Response.json({
        pairIds,
        subjectCount: subjectIds.length,
        totalPairs: pairIds.length,
      })
    }
  )

  // Get subject by ID
  route(
    "GET",
    "/api/v4/users/:user_id/kg/subjects/:subject_id",
    (_req, _url, params, scenario) => {
      const subject = scenario.subjects?.results?.find(
        (s: Subject) => s.id === params.subject_id
      )
      if (!subject)
        return Response.json({ error: "not found" }, { status: 404 })
      return Response.json(subject)
    }
  )

  // Pair details
  route(
    "GET",
    "/api/v4/users/:user_id/pairs/details",
    (_req, url, _params, scenario) => {
      const pairIdsParam = url.searchParams.get("pairIds") ?? ""
      const pairIds = pairIdsParam.split(",").filter(Boolean)
      const details = scenario.topMemorySubjects?.details ?? {}

      const results = pairIds.map((id) => details[id]).filter(Boolean)

      return Response.json({ results })
    }
  )

  // Subject graph
  route(
    "GET",
    "/api/v4/users/:user_id/kg/subjects/graph",
    (_req, _url, _params, scenario) => {
      const subjects = scenario.subjects?.results ?? []
      const nodes = subjects.map((s: Subject) => ({
        id: s.id,
        label: s.subjectText,
        size: s.pairCount,
      }))
      // Create edges between subjects that share pair IDs (simplified)
      const edges: any[] = []
      for (let i = 0; i < nodes.length && i < 10; i++) {
        for (let j = i + 1; j < nodes.length && j < 10; j++) {
          if (Math.random() > 0.6) {
            edges.push({ from: nodes[i].id, to: nodes[j].id, weight: 1 })
          }
        }
      }
      return Response.json({ nodes, edges })
    }
  )
}
