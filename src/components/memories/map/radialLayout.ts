// Radial-by-cluster layout: arrange the topic regions as a spiral galaxy — the
// largest regions form a bulge at the center and progressively smaller ones trail
// outward along a single clockwise-winding arm. Each region's own members are
// packed into a tidy disc via phyllotaxis (sunflower) spacing. The pending holding
// cluster (PENDING_COMMUNITY) is kept OUT of the spiral and parked in its own
// reserved spot above it, clearly separated from the topic regions. Research finds
// ordered/radial layouts make clusters measurably easier to perceive than
// force-directed — especially when communities overlap.
import type Graph from "graphology"
import { PENDING_COMMUNITY } from "./clustering"

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

// Clearance (graph units) left between consecutive discs along the arm and
// between adjacent turns, so nothing ever touches.
const RING_GAP = 4

// Winding direction of the arm. -1 = clockwise.
const SPIRAL_DIR = -1

// Disc radius scales with sqrt(size) for roughly even node density; a small bump
// keeps the larger node dots from crowding inside a region.
function discRadiusFor(n: number): number {
  return Math.max(1.5, Math.sqrt(n) * 1.05)
}

// Pack a community's members into a tidy disc centered at (cx, cy) via golden-
// angle phyllotaxis, most-connected members nearest the center.
function packDisc(graph: Graph, ids: string[], cx: number, cy: number): void {
  const members = [...ids].sort((a, b) => graph.degree(b) - graph.degree(a))
  const discRadius = discRadiusFor(members.length)
  const spacing = discRadius / Math.max(1, Math.sqrt(members.length))
  members.forEach((id, j) => {
    const r = spacing * Math.sqrt(j)
    const theta = j * GOLDEN_ANGLE
    graph.setNodeAttribute(id, "x", cx + r * Math.cos(theta))
    graph.setNodeAttribute(id, "y", cy + r * Math.sin(theta))
  })
}

// Position nodes by community. `groups` maps community id -> member node ids.
// Topic cluster centers ride an Archimedean spiral r = pitch·θ, sorted largest-
// first so the biggest regions sit near the center (the galaxy bulge) and the arm
// trails out to the smallest. The angular step for each cluster is its required
// clearance from the previous one over the local arc-length rate, so discs are
// spaced exactly far enough apart to never overlap — tight near the center where
// regions are big, then many small regions per turn as the arm winds out. The turn
// pitch (from the two largest disc diameters) keeps neighboring turns from
// colliding even where the biggest discs live. A spiral also keeps the whole map
// compact — its extent grows as √k rather than the ~k of a single ring.
export function assignRadialByCluster(
  graph: Graph,
  groups: Map<number, string[]>
): void {
  const pending = groups.get(PENDING_COMMUNITY)
  const topic = [...groups.entries()]
    .filter(([community]) => community !== PENDING_COMMUNITY)
    .sort((a, b) => b[1].length - a[1].length)
  const k = topic.length

  // Two largest discs set the turn pitch so adjacent arms clear each other.
  let max1 = 0
  let max2 = 0
  for (const [, ids] of topic) {
    const r = discRadiusFor(ids.length)
    if (r > max1) {
      max2 = max1
      max1 = r
    } else if (r > max2) {
      max2 = r
    }
  }
  const pitch = (max1 + max2 + RING_GAP) / (2 * Math.PI)

  // Walk the arm, tracking its outer extent so the pending cluster can be parked
  // clear of the whole galaxy below.
  let theta = 0
  let prevDisc = 0
  let outerExtent = 0
  topic.forEach(([, ids], i) => {
    const discRadius = discRadiusFor(ids.length)
    if (i > 0) {
      // Advance by just enough arc length to clear the previous disc:
      // dθ = need / √(r² + pitch²), the arc-length rate for r = pitch·θ.
      const need = prevDisc + discRadius + RING_GAP
      const r = pitch * theta
      theta += need / Math.sqrt(r * r + pitch * pitch)
    }
    prevDisc = discRadius

    const clusterR = pitch * theta
    outerExtent = Math.max(outerExtent, clusterR + discRadius)
    const angle = SPIRAL_DIR * theta
    packDisc(graph, ids, clusterR * Math.cos(angle), clusterR * Math.sin(angle))
  })

  // Park the pending cluster in a reserved holding area straight above the galaxy,
  // pushed out past its outer edge with a clear gap so it reads as a separate
  // "still ingesting" staging area rather than another topic region. When there
  // are no topic communities it simply sits at the center.
  if (pending && pending.length > 0) {
    const pendingRadius = discRadiusFor(pending.length)
    const PENDING_GAP = 3
    const cy = k === 0 ? 0 : -(outerExtent + pendingRadius + PENDING_GAP)
    packDisc(graph, pending, 0, cy)
  }
}
