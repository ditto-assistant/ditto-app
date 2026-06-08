// Topic-region clustering for the Memories map. Detects communities of subjects
// (semantic + co-occurrence links) with Louvain and ranks them into a bounded
// set of named, colored "regions" used to group and tint the graph.
import type Graph from "graphology"
import louvain from "graphology-communities-louvain"
import { clusterColor, NEUTRAL_NODE_COLOR } from "./colors"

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

// Communities smaller than this don't get a drawn region; their members render
// in the neutral color and are treated as background.
const MIN_REGION_MEMBERS = 4
// If the graph is sparse or bridge-heavy, the confidence pass can leave no
// displayable regions. Fall back to smaller regions instead of rendering the
// Atlas as an all-neutral dot cloud.
const FALLBACK_MIN_REGION_MEMBERS = 2
const MIN_DISPLAY_REGIONS = 2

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
  graph.forEachNode((node, attrs) => {
    graph.setNodeAttribute(node, "rawCommunity", attrs.community)
  })
  pruneToConfidentMembers(graph)

  const prunedRegions = countDisplayableCommunities(
    graph,
    "community",
    MIN_REGION_MEMBERS
  )
  const rawRegions = countDisplayableCommunities(
    graph,
    "rawCommunity",
    MIN_REGION_MEMBERS
  )
  if (
    rawRegions > prunedRegions &&
    (prunedRegions === 0 ||
      (prunedRegions < MIN_DISPLAY_REGIONS &&
        rawRegions >= MIN_DISPLAY_REGIONS))
  ) {
    graph.forEachNode((node) => {
      graph.setNodeAttribute(
        node,
        "community",
        graph.getNodeAttribute(node, "rawCommunity")
      )
    })
  }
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

function countDisplayableCommunities(
  graph: Graph,
  attr: string,
  minMembers: number
): number {
  const counts = new Map<number, number>()
  graph.forEachNode((_node, attrs) => {
    const c = (attrs[attr] as number | undefined) ?? UNCLUSTERED
    if (c === UNCLUSTERED) return
    counts.set(c, (counts.get(c) ?? 0) + 1)
  })
  let total = 0
  for (const count of counts.values()) {
    if (count >= minMembers) total++
  }
  return total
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
  let ranked = rankRegionCandidates(groups, maxRegions, MIN_REGION_MEMBERS)
  if (ranked.length === 0) {
    ranked = rankRegionCandidates(
      groups,
      maxRegions,
      FALLBACK_MIN_REGION_MEMBERS
    )
  }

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

function rankRegionCandidates(
  groups: Map<number, string[]>,
  maxRegions: number,
  minMembers: number
): [number, string[]][] {
  return [...groups.entries()]
    .filter(
      ([community, ids]) =>
        community !== UNCLUSTERED && ids.length >= minMembers
    )
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, maxRegions)
}
