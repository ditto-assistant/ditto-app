// Topic-region clustering for the Memories map. Detects communities of subjects
// (semantic + co-occurrence links) with Louvain, ranks them into a bounded set
// of named "regions", and (post-layout) computes a soft hull + label anchor for
// each so the graph reads as a landscape of topics rather than a dot-cloud.
//
// Split in two so colors/labels are position-independent (shared by the graph,
// bubble, and matrix views) while hull geometry is computed from layout output.
import type Graph from "graphology"
import louvain from "graphology-communities-louvain"
import { clusterColor, NEUTRAL_NODE_COLOR } from "./colors"

export interface Point {
  x: number
  y: number
}

// A displayed topic region (position-independent).
export interface RegionSummary {
  id: number // community index from Louvain
  rank: number // 0-based size rank among displayed regions
  color: string
  label: string // representative subject (highest-degree member)
  repId: string // id of that representative subject (for camera focus)
  size: number
  memberIds: string[]
}

// Hull geometry for a region, in graph-space (computed after layout).
export interface RegionShape {
  rank: number
  centroid: Point
  hull: Point[] // smoothed-blob control points; empty if too few members
}

// Communities smaller than this don't get a drawn region; their members render
// in the neutral color and are treated as background.
const MIN_REGION_MEMBERS = 4
// Push the hull outward from the centroid so the blob comfortably wraps nodes.
const HULL_EXPANSION = 0.18

// Assign a `community` index to every node using edge weights, so strongly
// linked subjects group. Position-independent — safe before layout.
export function assignCommunities(graph: Graph): void {
  if (graph.order === 0) return
  louvain.assign(graph, {
    nodeCommunityAttribute: "community",
    getEdgeWeight: "weight",
    resolution: 1,
  })
}

// Group node ids by their assigned community.
export function groupByCommunity(graph: Graph): Map<number, string[]> {
  const groups = new Map<number, string[]>()
  graph.forEachNode((node, attrs) => {
    const c = (attrs.community as number | undefined) ?? -1
    const list = groups.get(c)
    if (list) list.push(node)
    else groups.set(c, [node])
  })
  return groups
}

// Rank communities by size into a bounded set of regions, paint each node with
// its region color (or neutral for the long tail), tag nodes with their region
// rank, and return the displayed regions (largest first). Position-independent.
export function rankRegions(
  graph: Graph,
  groups: Map<number, string[]>,
  maxRegions: number,
  titleOf: (id: string) => string
): RegionSummary[] {
  const ranked = [...groups.entries()]
    .filter(([, ids]) => ids.length >= MIN_REGION_MEMBERS)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, maxRegions)

  const rankByCommunity = new Map<number, number>()
  ranked.forEach(([community], rank) => rankByCommunity.set(community, rank))

  graph.forEachNode((node, attrs) => {
    const rank = rankByCommunity.get((attrs.community as number) ?? -1)
    graph.setNodeAttribute(
      node,
      "color",
      rank === undefined ? NEUTRAL_NODE_COLOR : clusterColor(rank)
    )
    graph.setNodeAttribute(node, "region", rank ?? -1)
  })

  return ranked.map(([community, ids], rank) => {
    let label = ""
    let repId = ids[0]
    let bestDeg = -1
    for (const id of ids) {
      const d = graph.degree(id)
      if (d > bestDeg) {
        bestDeg = d
        label = titleOf(id)
        repId = id
      }
    }
    return {
      id: community,
      rank,
      color: clusterColor(rank),
      label,
      repId,
      size: ids.length,
      memberIds: ids,
    }
  })
}

// Compute hull + centroid per region from current node positions (post-layout).
export function computeRegionShapes(
  graph: Graph,
  regions: RegionSummary[]
): RegionShape[] {
  return regions.map((region) => {
    const pts = region.memberIds.map((id) => ({
      x: graph.getNodeAttribute(id, "x") as number,
      y: graph.getNodeAttribute(id, "y") as number,
    }))
    const centroid = centroidOf(pts)
    return {
      rank: region.rank,
      centroid,
      hull: pts.length >= 3 ? expandHull(convexHull(pts), centroid) : [],
    }
  })
}

function centroidOf(pts: Point[]): Point {
  if (pts.length === 0) return { x: 0, y: 0 }
  let x = 0
  let y = 0
  for (const p of pts) {
    x += p.x
    y += p.y
  }
  return { x: x / pts.length, y: y / pts.length }
}

// Andrew's monotone-chain convex hull. Returns vertices counter-clockwise.
export function convexHull(points: Point[]): Point[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  if (pts.length <= 2) return pts
  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: Point[] = []
  for (const p of pts) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0
    )
      lower.pop()
    lower.push(p)
  }
  const upper: Point[] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0
    )
      upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

// Push hull vertices outward from the centroid so the region wraps its nodes.
function expandHull(hull: Point[], centroid: Point): Point[] {
  return hull.map((p) => ({
    x: centroid.x + (p.x - centroid.x) * (1 + HULL_EXPANSION),
    y: centroid.y + (p.y - centroid.y) * (1 + HULL_EXPANSION),
  }))
}

// Build a smooth closed SVG path through the midpoints of consecutive hull
// vertices (vertices act as quadratic control points) — an organic blob.
// `pts` are already in the target (viewport) coordinate space.
export function smoothClosedPath(pts: Point[]): string {
  if (pts.length < 3) return ""
  const mid = (a: Point, b: Point) => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  })
  const n = pts.length
  const start = mid(pts[n - 1], pts[0])
  let d = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} `
  for (let i = 0; i < n; i++) {
    const ctrl = pts[i]
    const end = mid(pts[i], pts[(i + 1) % n])
    d += `Q ${ctrl.x.toFixed(1)} ${ctrl.y.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)} `
  }
  return `${d}Z`
}
