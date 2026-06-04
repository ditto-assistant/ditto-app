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
  label: string // primary representative subject (intra-cluster core)
  terms: string[] // top representative subjects, most-central first
  repId: string // id of the primary representative (for camera focus)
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

// Confidence gate: a subject only keeps its community if at least this share of
// its total link strength stays *inside* that community. Bridge/peripheral nodes
// (which connect across several topics) fall below this and are demoted to
// "unclustered" so regions contain only subjects we're confident belong — the
// fix for clusters that swept in loosely-related items.
const MEMBERSHIP_CONFIDENCE = 0.6
// Sentinel community for demoted / unclustered subjects (rendered neutral).
const UNCLUSTERED = -1

// Assign a `community` index to every node, then keep only confident members.
// Communities form from `clusterWeight` (raw link strength), so strong semantic
// links drive grouping and weak co-occurrence noise barely counts — position-
// independent, safe before layout.
export function assignCommunities(graph: Graph): void {
  if (graph.order === 0) return
  louvain.assign(graph, {
    nodeCommunityAttribute: "community",
    getEdgeWeight: "clusterWeight",
    resolution: 1.1,
  })
  pruneToConfidentMembers(graph)
}

// Demote any node whose links don't predominantly stay within its community.
// Computed against the original assignment in one pass (no iteration), then
// applied — so demotions don't cascade.
function pruneToConfidentMembers(graph: Graph): void {
  const demote: string[] = []
  graph.forEachNode((node, attrs) => {
    const community = (attrs.community as number | undefined) ?? UNCLUSTERED
    let total = 0
    let intra = 0
    graph.forEachEdge(node, (_e, eAttrs, s, t) => {
      const other = s === node ? t : s
      const w = (eAttrs.clusterWeight as number) ?? 0
      total += w
      if (graph.getNodeAttribute(other, "community") === community) intra += w
    })
    if (total === 0 || intra / total < MEMBERSHIP_CONFIDENCE) demote.push(node)
  })
  for (const node of demote)
    graph.setNodeAttribute(node, "community", UNCLUSTERED)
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
    .filter(
      ([community, ids]) =>
        community !== UNCLUSTERED && ids.length >= MIN_REGION_MEMBERS
    )
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, maxRegions)

  const rankByCommunity = new Map<number, number>()
  ranked.forEach(([community], rank) => rankByCommunity.set(community, rank))

  graph.forEachNode((node, attrs) => {
    const rank = rankByCommunity.get((attrs.community as number) ?? -1)
    // Stash the full region color for focus/hover highlighting; the resting
    // (muted) fill is applied per-theme by the renderer.
    graph.setNodeAttribute(
      node,
      "regionColor",
      rank === undefined ? NEUTRAL_NODE_COLOR : clusterColor(rank)
    )
    graph.setNodeAttribute(node, "region", rank ?? -1)
  })

  return ranked.map(([community, ids], rank) => {
    // Rank members by INTRA-cluster connection strength (weight of edges that
    // stay inside the region), not global degree. Global hubs are often bridge
    // nodes shared across regions; the intra-cluster core actually names the
    // theme — fixing labels that didn't match their contents.
    const intra = new Map<string, number>()
    for (const id of ids) {
      let w = 0
      graph.forEachEdge(id, (_e, eAttrs, s, t) => {
        const other = s === id ? t : s
        if (graph.getNodeAttribute(other, "community") === community)
          w += (eAttrs.weight as number) ?? 1
      })
      intra.set(id, w)
    }
    const sorted = [...ids].sort(
      (a, b) => (intra.get(b) ?? 0) - (intra.get(a) ?? 0)
    )
    const terms = sorted.slice(0, 4).map(titleOf)
    return {
      id: community,
      rank,
      color: clusterColor(rank),
      label: terms[0] ?? "",
      terms,
      repId: sorted[0] ?? ids[0],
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
