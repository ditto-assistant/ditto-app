// Radial-by-cluster layout: arrange each topic region around a large ring, with
// the region's own members packed into a tidy disc via phyllotaxis (sunflower)
// spacing. Research finds ordered/radial layouts make clusters measurably easier
// to perceive than force-directed — especially when communities overlap.
import type Graph from "graphology"
import { PENDING_COMMUNITY } from "./clustering"

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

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
// Topic communities are placed largest-first, evenly spaced around a ring whose
// radius scales with their count; each member is packed into a disc. The pending
// holding cluster (PENDING_COMMUNITY) is kept OUT of the ring and parked in its
// own reserved spot above it, clearly separated from the topic regions.
export function assignRadialByCluster(
  graph: Graph,
  groups: Map<number, string[]>
): void {
  const pending = groups.get(PENDING_COMMUNITY)
  const topic = [...groups.entries()]
    .filter(([community]) => community !== PENDING_COMMUNITY)
    .sort((a, b) => b[1].length - a[1].length)
  const k = topic.length

  // Ring radius grows with the count of communities so discs don't collide.
  // A tighter factor draws the regions a little closer together (a more compact,
  // map-like whole) while still leaving a clear gap between discs.
  const ringRadius = Math.max(5, k * 1.3)

  topic.forEach(([, ids], i) => {
    const angle = (2 * Math.PI * i) / k
    const cx = k <= 1 ? 0 : ringRadius * Math.cos(angle)
    const cy = k <= 1 ? 0 : ringRadius * Math.sin(angle)
    packDisc(graph, ids, cx, cy)
  })

  // Park the pending cluster in a reserved holding area straight above the topic
  // ring, pushed out past its edge with a clear gap so it reads as a separate
  // "still ingesting" staging area rather than another topic region. When there
  // are no topic communities it simply sits at the center.
  if (pending && pending.length > 0) {
    const pendingRadius = discRadiusFor(pending.length)
    const PENDING_GAP = 3
    const cy = k === 0 ? 0 : -(ringRadius + pendingRadius + PENDING_GAP)
    packDisc(graph, pending, 0, cy)
  }
}
