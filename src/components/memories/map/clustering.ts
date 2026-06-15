// Topic-region clustering for the Memories map. Detects communities of subjects
// (semantic + co-occurrence links) with Louvain and ranks them into a bounded
// set of named, colored "regions" used to group and tint the graph.
import type Graph from "graphology"
import louvain from "graphology-communities-louvain"
import {
  clusterColor,
  NEUTRAL_NODE_COLOR,
  PENDING_REGION_COLOR,
} from "./colors"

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
  coherence: number // backend internal-cohesion in [0,1]; 1 when unknown
}

// Communities smaller than this don't get a drawn region; their members render
// in the neutral color and are treated as background. Mirrors the backend's
// MinClusterSize so a region the backend already vetted isn't dropped again here.
const MIN_REGION_MEMBERS = 3
// If the graph is sparse or bridge-heavy, the confidence pass can leave no
// displayable regions. Fall back to smaller regions instead of rendering the
// Atlas as an all-neutral dot cloud.
const FALLBACK_MIN_REGION_MEMBERS = 2
const MIN_DISPLAY_REGIONS = 2

// Below this coherence a region is "tentative" (loose / emerging): still drawn and
// labelled, but the renderer tones it down. Mirrors the backend ClusterCoherence gate.
export const REGION_TENTATIVE_COHERENCE = 0.5

// Confidence gate: a subject only keeps its community if at least this share of
// its total link strength stays *inside* that community. Bridge/peripheral nodes
// (which connect across several topics) fall below this and are demoted to
// "unclustered" so regions contain only subjects we're confident belong — the
// fix for clusters that swept in loosely-related items.
const MEMBERSHIP_CONFIDENCE = 0.6
// Sentinel community for demoted / unclustered subjects (rendered neutral).
const UNCLUSTERED = -1
// Sentinel community for subjects still pending atlas ingestion (edges not built
// yet). They have no edges so Louvain would otherwise scatter them into the
// unclustered blob; we pull them into one dedicated holding cluster, placed
// apart from the topic regions and tinted with the pending color.
export const PENDING_COMMUNITY = -2

// Override the community of every pending subject to PENDING_COMMUNITY so the
// layout groups them into their own separate disc. Call AFTER assignCommunities
// (which would otherwise overwrite it) and BEFORE groupByCommunity.
export function assignPendingCommunity(graph: Graph): void {
  graph.forEachNode((node, attrs) => {
    if (attrs.pending)
      graph.setNodeAttribute(node, "community", PENDING_COMMUNITY)
  })
}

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

// Assign each node's `community` from its persisted backend `clusterId` attribute
// (the whole-graph Louvain community), bypassing client-side detection. Nodes
// without a clusterId stay UNCLUSTERED and render neutral. We deliberately skip
// the confidence pruning used for client clustering: the backend assignment
// already reflects the *whole* graph, so a node's on-screen links (a subset) are
// not a reason to demote it. Position-independent, safe before layout.
export function assignBackendCommunities(graph: Graph): void {
  graph.forEachNode((node, attrs) => {
    const cid = attrs.clusterId
    graph.setNodeAttribute(
      node,
      "community",
      typeof cid === "number" ? cid : UNCLUSTERED
    )
  })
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
    if (c === UNCLUSTERED || c === PENDING_COMMUNITY) return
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
  titleOf: (id: string) => string,
  // Optional override for a region's display name, keyed by community id. Used to
  // prefer the backend's LLM-generated cluster label; when it returns empty/undefined
  // we fall back to the most-central subject (the client-derived name).
  labelOf?: (community: number) => string | undefined,
  // Optional backend coherence per community id, surfaced on each RegionSummary so
  // the renderer can render loose regions tentatively. Defaults to 1 (full strength).
  coherenceOf?: (community: number) => number | undefined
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
    const community = (attrs.community as number) ?? UNCLUSTERED
    // Pending subjects are their own holding cluster, not a topic region: tint
    // them with the pending color and keep them out of the ranked regions.
    if (community === PENDING_COMMUNITY) {
      graph.setNodeAttribute(node, "regionColor", PENDING_REGION_COLOR)
      graph.setNodeAttribute(node, "region", -1)
      return
    }
    const rank = rankByCommunity.get(community)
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
    const backendLabel = labelOf?.(community)?.trim()
    return {
      id: community,
      rank,
      color: clusterColor(rank),
      label: backendLabel || terms[0] || "",
      terms,
      repId: sorted[0] ?? ids[0],
      size: ids.length,
      memberIds: ids,
      coherence: coherenceOf?.(community) ?? 1,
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
        community !== UNCLUSTERED &&
        community !== PENDING_COMMUNITY &&
        ids.length >= minMembers
    )
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, maxRegions)
}
