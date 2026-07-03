// Timeline layout: keep the graph nodes, but lock each subject's horizontal
// position to *when* it lived in memory. A subject spans many memory pairs over
// time, so its X is the midpoint of [firstSeen, lastSeen] and its whisker (drawn
// by the overlay) shows the full extent. Y is resolved by a sweep-based beeswarm
// so dots never overlap — without moving X, which would break the time mapping
// (graphology's noverlap can't be used here because it perturbs both axes).
import type Graph from "graphology"

// Graph-space mapping the overlay needs to place the time axis and the per-node
// whiskers (firstSeen→lastSeen) in the same coordinate system Sigma renders in.
export interface TimelineScale {
  t0: number // domain start (ms) — earliest firstSeen across nodes
  t1: number // domain end (ms) — latest lastSeen across nodes
  x0: number // graph x at t0
  x1: number // graph x at t1
  yMin: number
  yMax: number
  // Subjects with no dated memories, parked in a gutter left of the axis.
  undatedCount: number
}

const DAY_MS = 86_400_000

// Read a subject's memory time span off the graph node (set when the model is
// built). Falls back gracefully when only one bound is present.
function nodeSpan(
  graph: Graph,
  id: string
): { first: number; last: number; mid: number } | null {
  const first = graph.getNodeAttribute(id, "tFirst") as number | undefined
  const last = graph.getNodeAttribute(id, "tLast") as number | undefined
  const f = typeof first === "number" && !Number.isNaN(first) ? first : NaN
  const l = typeof last === "number" && !Number.isNaN(last) ? last : NaN
  if (Number.isNaN(f) && Number.isNaN(l)) return null
  const lo = Number.isNaN(f) ? l : f
  const hi = Number.isNaN(l) ? f : l
  return { first: lo, last: hi, mid: (lo + hi) / 2 }
}

// Assign node x/y for the timeline. Returns the scale (or null when no node has
// a usable timestamp, so the caller can fall back to another layout). Also sets
// `gxFirst`/`gxLast` (graph x of the whisker ends) and `dated` on each node.
export function assignTimeline(
  graph: Graph,
  _groups: Map<number, string[]>
): TimelineScale | null {
  const count = graph.order
  if (count === 0) return null

  const dated: { id: string; first: number; last: number; mid: number }[] = []
  const undated: string[] = []
  for (const id of graph.nodes()) {
    const span = nodeSpan(graph, id)
    if (span) dated.push({ id, ...span })
    else undated.push(id)
  }
  if (dated.length === 0) return null

  let t0 = Infinity
  let t1 = -Infinity
  for (const d of dated) {
    if (d.first < t0) t0 = d.first
    if (d.last > t1) t1 = d.last
  }
  // Guard a degenerate (single-instant) domain so the scale stays finite.
  if (t1 - t0 < DAY_MS) {
    t0 -= DAY_MS
    t1 += DAY_MS
  }

  // Horizontal span grows with node count so dense corpora get room to breathe;
  // vertical packing then fills the band beneath it.
  const x0 = 0
  const x1 = Math.max(60, count * 0.1)
  const span = x1 - x0
  const scaleX = (t: number) => x0 + ((t - t0) / (t1 - t0)) * span
  // Beeswarm dot diameter in graph units (collision distance for Y packing).
  const d = Math.max(0.6, span / 90)

  // Sweep left→right, packing each dot to the smallest |y| that clears every
  // already-placed dot still within one diameter horizontally. A moving window
  // start keeps this near-linear instead of O(n^2).
  dated.sort((a, b) => a.mid - b.mid)
  const placed: { x: number; y: number }[] = []
  let windowStart = 0
  let yMin = 0
  let yMax = 0
  const collides = (x: number, y: number): boolean => {
    while (windowStart < placed.length && placed[windowStart].x < x - d) {
      windowStart++
    }
    for (let i = windowStart; i < placed.length; i++) {
      const p = placed[i]
      if (Math.abs(p.y - y) < d * 0.95) return true
    }
    return false
  }
  for (const node of dated) {
    const x = scaleX(node.mid)
    let y = 0
    for (let step = 0; ; step++) {
      const cand =
        step === 0 ? 0 : (step % 2 === 1 ? 1 : -1) * Math.ceil(step / 2) * d
      if (!collides(x, cand)) {
        y = cand
        break
      }
    }
    graph.setNodeAttribute(node.id, "x", x)
    graph.setNodeAttribute(node.id, "y", y)
    graph.setNodeAttribute(node.id, "gxFirst", scaleX(node.first))
    graph.setNodeAttribute(node.id, "gxLast", scaleX(node.last))
    graph.setNodeAttribute(node.id, "dated", true)
    placed.push({ x, y })
    if (y < yMin) yMin = y
    if (y > yMax) yMax = y
  }

  // Undated subjects: stack in a gutter just left of the axis so the node set
  // stays complete (the overlay/reducer dims them).
  const gutterX = x0 - d * 6
  undated.forEach((id, i) => {
    const y = ((i % 2 === 0 ? 1 : -1) * Math.ceil((i + 1) / 2) * d) / 1.5
    graph.setNodeAttribute(id, "x", gutterX)
    graph.setNodeAttribute(id, "y", y)
    graph.setNodeAttribute(id, "gxFirst", gutterX)
    graph.setNodeAttribute(id, "gxLast", gutterX)
    graph.setNodeAttribute(id, "dated", false)
  })

  return { t0, t1, x0, x1, yMin, yMax, undatedCount: undated.length }
}
