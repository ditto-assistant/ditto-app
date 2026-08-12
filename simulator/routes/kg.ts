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

// Deterministic 0..1 hash (FNV-1a) so a scenario renders the same graph on every
// run — a harness that reruns must not see the atlas reshuffle.
function unitHash(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 100000) / 100000
}

// Synthetic memory span for a subject, derived from its id so the Atlas time
// scrubber and the timeline tab agree without duplicating fixture data in every
// scenario file. Spans land inside a ~30-month window ending today.
const TIMELINE_MONTHS = 30
const MONTH_MS = 30 * 86_400_000

function subjectSpan(id: string): { start: number; end: number } {
  const now = Date.now()
  const domainStart = now - TIMELINE_MONTHS * MONTH_MS
  const startOffset = Math.floor(unitHash(id + "s") * (TIMELINE_MONTHS - 6))
  const length = 3 + Math.floor(unitHash(id + "l") * 10)
  const start = domainStart + startOffset * MONTH_MS
  const end = Math.min(now, start + length * MONTH_MS)
  return { start, end }
}

function monthKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

export function registerKGRoutes() {
  // Subject knowledge graph (the Atlas map). Nodes carry firstSeen/lastSeen so
  // the time scrubber has a real domain to work with.
  route(
    "GET",
    "/api/v4/users/:user_id/kg/graph",
    (_req, url, _params, scenario) => {
      const limit = parseInt(url.searchParams.get("limit") ?? "60", 10)
      const subjects = (scenario.subjects?.results ?? []).slice(0, limit)
      const nodes = subjects.map((s: Subject, i: number) => {
        const span = subjectSpan(s.id)
        return {
          id: s.id,
          title: s.subjectText,
          description: s.description ?? "",
          pairCount: s.pairCount,
          isKey: s.isKeySubject ?? false,
          clusterId: i % 3,
          firstSeen: new Date(span.start).toISOString(),
          lastSeen: new Date(span.end).toISOString(),
        }
      })
      // Chain + a few cross links, deterministic so the layout is stable.
      const edges: Array<Record<string, unknown>> = []
      for (let i = 0; i < nodes.length - 1; i++) {
        edges.push({
          src: nodes[i].id,
          dst: nodes[i + 1].id,
          type: i % 2 === 0 ? "cooccur" : "semantic",
          weight: 0.3 + unitHash(nodes[i].id + nodes[i + 1].id) * 0.6,
          pairCount: 2,
        })
      }
      const clusters = [0, 1, 2]
        .filter((c) => nodes.some((n) => n.clusterId === c))
        .map((c) => ({
          id: c,
          label: ["Work & Product", "Compliance & Trust", "Learning"][c],
          size: nodes.filter((n) => n.clusterId === c).length,
          coherence: 0.7,
        }))
      return Response.json({ nodes, edges, clusters, clusterEdges: [] })
    }
  )

  // Per-subject monthly memory volume (the Memories Timeline tab).
  route(
    "GET",
    "/api/v4/users/:user_id/kg/subjects/timeline",
    (_req, url, _params, scenario) => {
      const limit = parseInt(url.searchParams.get("limit") ?? "60", 10)
      const subjects = (scenario.subjects?.results ?? []).slice(0, limit)

      // Build each lane's sparse buckets first, then derive the shared axis from
      // the months that actually got data — same contract as the real endpoint.
      const lanes = subjects.map((s: Subject, i: number) => {
        const span = subjectSpan(s.id)
        // Distribute exactly pairCount memories across the span, weighted into a
        // bump in the middle. The real endpoint guarantees sum(buckets) ==
        // pairCount (its counts and its ranking come from the same join), so a
        // fixture that broke that invariant would let a genuine mismatch hide.
        const keys: string[] = []
        const weights: number[] = []
        for (let t = span.start; t <= span.end; t += MONTH_MS) {
          const progress = (t - span.start) / Math.max(1, span.end - span.start)
          keys.push(monthKey(t))
          weights.push(0.15 + (1 - Math.abs(progress - 0.5) * 2))
        }
        const totalWeight = weights.reduce((a, b) => a + b, 0) || 1
        // Largest-remainder apportionment, so rounding can't lose or invent one.
        const exact = weights.map((w) => (w / totalWeight) * s.pairCount)
        const counts = exact.map(Math.floor)
        let remainder = s.pairCount - counts.reduce((a, b) => a + b, 0)
        const order = exact
          .map((v, idx) => ({ idx, frac: v - Math.floor(v) }))
          .sort((a, b) => b.frac - a.frac || a.idx - b.idx)
        for (const { idx } of order) {
          if (remainder <= 0) break
          counts[idx]++
          remainder--
        }
        const months = keys
          .map((month, idx) => ({ month, n: counts[idx] }))
          // Sparse, like the real endpoint: an empty month produces no bucket.
          .filter((m) => m.n > 0)
        return { subject: s, index: i, span, months }
      })

      const monthSet = new Set<string>()
      for (const lane of lanes) {
        for (const m of lane.months) monthSet.add(m.month)
      }
      const monthsAxis = [...monthSet].sort()
      const monthIdx = new Map(monthsAxis.map((m, i) => [m, i]))

      let totalPairs = 0
      const out = lanes.map((lane) => {
        const buckets = lane.months.map((m) => {
          totalPairs += m.n
          return { m: monthIdx.get(m.month) ?? 0, n: m.n }
        })
        return {
          id: lane.subject.id,
          title: lane.subject.subjectText,
          buckets,
          pairCount: lane.subject.pairCount,
          pairs: buckets.reduce((a, b) => a + b.n, 0),
          isKey: lane.subject.isKeySubject ?? false,
          clusterId: lane.index % 3,
          firstSeen: new Date(lane.span.start).toISOString(),
          lastSeen: new Date(lane.span.end).toISOString(),
        }
      })

      const clusters = [0, 1, 2]
        .filter((c) => out.some((o) => o.clusterId === c))
        .map((c) => ({
          id: c,
          label: ["Work & Product", "Compliance & Trust", "Learning"][c],
          size: out.filter((o) => o.clusterId === c).length,
          coherence: 0.7,
        }))

      return Response.json({
        subjects: out,
        months: monthsAxis,
        clusters,
        metadata: {
          timezone: "UTC",
          limit,
          subjectCount: out.length,
          monthCount: monthsAxis.length,
          totalPairs,
        },
      })
    }
  )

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

  // Subject + its memory previews (v5). Powers the Timeline drill-down, whose
  // beeswarm needs a per-memory timestamp.
  route(
    "GET",
    "/api/v5/users/:user_id/kg/subjects/:subject_id",
    (_req, _url, params, scenario) => {
      const subject = (scenario.subjects?.results ?? []).find(
        (s: Subject) => s.id === params.subject_id
      )
      if (!subject) {
        return Response.json({ error: "not found" }, { status: 404 })
      }
      const span = subjectSpan(subject.id)
      // Spread pairCount memories evenly across the subject's span so the
      // drill-down's dot count matches the lane's badge.
      const memories = Array.from({ length: subject.pairCount }, (_, i) => {
        const t =
          span.start + ((i + 0.5) / subject.pairCount) * (span.end - span.start)
        return {
          pairId: `${subject.id}-pair-${i}`,
          title: `${subject.subjectText} note ${i + 1}`,
          description: subject.description ?? "",
          preview: `A memory about ${subject.subjectText.toLowerCase()}.`,
          timestamp: new Date(t).toISOString(),
        }
      })
      return Response.json({
        subject: {
          id: subject.id,
          subjectText: subject.subjectText,
          description: subject.description ?? "",
        },
        memories,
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
