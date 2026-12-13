import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  refresh,
  Show,
  Switch,
} from "solid-js"
import Graph from "graphology"
import Sigma from "sigma"
import type { CameraState } from "sigma/types"
import forceAtlas2 from "graphology-layout-forceatlas2"
import noverlap from "graphology-layout-noverlap"
import { NodeBorderProgram } from "@sigma/node-border"
import EdgeCurveProgram, {
  DEFAULT_EDGE_CURVATURE,
  indexParallelEdgesIndex,
} from "@sigma/edge-curve"
import {
  ArrowRight,
  ChevronDown,
  Info,
  List,
  Loader2,
  Maximize2,
  Minus,
  Network,
  Orbit,
  Plus,
  Search,
  Workflow,
  X,
} from "lucide-solid"
import {
  getKGGraph,
  getKGGraphCluster,
  getKGGraphUnclustered,
  searchSubjects,
  type GraphNode,
  type KGGraph,
} from "@/api/kg"
import { DittoHTTPError } from "@/types/errors"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { BrandIcon } from "@/components/shell/Brand"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"
import { restoreMemoryMapFocus } from "./memoryMapFocus"
import { useMemoryViewMode } from "./useMemoryViewMode"
import {
  colorForName,
  hexToRgba,
  isDarkColor,
  variedRegionColor,
} from "./map/colors"
import {
  assignBackendCommunities,
  assignCommunities,
  assignPendingCommunity,
  groupByCommunity,
  rankRegions,
  REGION_TENTATIVE_COHERENCE,
  type RegionSummary,
} from "./map/clustering"
import { assignRadialByCluster } from "./map/radialLayout"
import { fitToSafeArea, overlayInsets, type FitPoint } from "./map/fitView"
import { buildTerritory, type Territory } from "./map/territory"
import { displaySubjectDescription } from "@/lib/subjectDescription"

type LayoutMode = "force" | "radial"
type EdgeFilter = "all" | "semantic" | "cooccur"

const EDGE_FILTERS: { id: EdgeFilter; label: string }[] = [
  { id: "all", label: msg("All") },
  { id: "semantic", label: msg("Similar") },
  { id: "cooccur", label: msg("Shared") },
]

const DEFAULT_NODE_COLOR = "#6366f1"
// Resting edges are a single very-low-opacity neutral so they recede behind the
// region-colored nodes (blue/purple edges used to disappear into same-hue nodes
// and read as a tangle). Kept faint and thin so that even zoomed in on a large
// map the links read as a quiet backdrop, not a wall of crossings. Edge *type* is
// only colored for the focused node's own connections, where it actually matters.
const EDGE_RESTING = "rgba(148,163,184,0.05)"
// Typed edge hues, revealed only for the active node's connections. Two clearly
// separated hues — indigo (similar meaning) vs teal (shared memories) — so the
// two link kinds are easy to tell apart (the old indigo-vs-slate pair was nearly
// the same color). `_HI` = hover emphasis; `_STRONG` = the bolder, near-opaque
// tone used when a subject is clicked open. The `*_SWATCH` solids feed the legend
// and the reading-panel relevance badges so every surface stays in sync.
const SEMANTIC_SWATCH = "rgb(129,140,248)"
const COOCCUR_SWATCH = "rgb(45,212,191)"
const EDGE_SEMANTIC_HI = "rgba(129,140,248,0.7)"
const EDGE_COOCCUR_HI = "rgba(45,212,191,0.7)"
const EDGE_SEMANTIC_STRONG = "rgba(129,140,248,0.95)"
const EDGE_COOCCUR_STRONG = "rgba(45,212,191,0.95)"
const EDGE_FADED = "rgba(148,163,184,0.06)"
// Key subjects get a bright amber ring so they stand out against region colors.
const KEY_BORDER_COLOR = "#f59e0b"
// Subjects still ingesting (edges not built yet) get a sky-blue ring so they
// read as "in progress" and visibly distinct from the amber key ring. This ring
// wins over the key ring while pending, since it's the more transient state.
const PENDING_BORDER_COLOR = "#38bdf8"
// Every qualifying community (>= MIN_REGION_MEMBERS) gets its own colored region
// and territory net — full coverage, not just the top few. The largest regions
// take the curated colorblind-safe palette; the rest get synthesized distinct
// hues (see clusterColor). Unbounded so a graph with many clusters covers them all.
const MAX_REGIONS = Infinity
// How many region names float on the canvas at once. Every region still gets a
// colored net + legend entry + hover spotlight; we just cap on-canvas labels to
// the largest regions so a many-cluster map doesn't become a wall of text.
const MAX_FLOATING_LABELS = 16
// At rest we draw only each subject's strongest few links (a readable skeleton),
// revealing the full set on hover/focus or when a single edge type is selected —
// so the default view isn't a wall of crossings. On larger maps we thin this down
// further (see `restingEdgesPerNode` below) to cut both visual clutter and the
// number of edges Sigma has to draw each frame when zoomed in.
const RESTING_EDGES_PER_NODE = 3
// Extra layout attraction applied to edges that stay inside one community, so
// Louvain communities settle into spatially separated regions (color then marks
// location, not just identity).
const INTRA_COMMUNITY_PULL = 2.6

// --- Territory (cluster blob-net) styling -----------------------------------
// Each topic cluster is drawn as a translucent organic region; neighbors share a
// border (a Voronoi "net"). These alphas/widths are tuned per state so the map
// reads as a calm landscape at rest and a clear spotlight on hover/focus.
const TERRITORY_FILL_ALPHA = 0.16 // resting region fill
const TERRITORY_FILL_ALPHA_HOVER = 0.34 // the hovered cluster
const TERRITORY_FILL_ALPHA_DIM = 0.07 // non-hovered clusters while one is hovered
const TERRITORY_FILL_ALPHA_FOCUS = 0.06 // all clusters while a node/search is focused
// Loose / emerging regions (backend coherence below the tentative threshold) are
// drawn fainter than confident ones — honest signal that the theme is still soft.
const TERRITORY_TENTATIVE_FILL_FACTOR = 0.55
const TERRITORY_NET_WIDTH_PX = 1.2 // blob outline + shared borders
// Smoothing (n-gon sides) + reach (how far a cell hugs past its node, as a
// multiple of local spacing). Kept modest so territories hug the node cloud
// tightly; the organic rounding comes from Chaikin passes in buildTerritory. The
// Organic layout reaches a touch further for softer, more free-form blobs.
// Radial reaches further and uses a rounder hug mask so its blobs read as soft,
// circular territories (force stays tighter/more free-form). The larger reach
// lets neighboring hull cells overlap into one convex (metaball-like) rim instead
// of scalloping inward between outer nodes, and the extra Chaikin passes round the
// merged outline into a smooth blob rather than a jagged net.
const TERRITORY_SMOOTHING = { force: 18, radial: 44 }
const TERRITORY_REACH = { force: 1.9, radial: 2 }
// Extra corner-cutting in radial mode for curvier, more circular silhouettes.
// (Radial also clips each region to a circle — see TERRITORY_CIRCLE_MARGIN — so
// these passes mainly round where a circle's arc meets a neighbor's shared border.)
const TERRITORY_CHAIKIN = { force: 2, radial: 4 }
// Radial region circle radius as a multiple of the centroid→furthest-member
// distance: snug around the cluster with a little breathing room. Larger = puffier
// circles with more empty padding; smaller = tighter to the node cloud.
const TERRITORY_CIRCLE_MARGIN = 1.12

// Semantic-similarity edge weights run ~0.45–0.75; below this floor the link is
// too weak to be meaningful, so we drop it to keep the map free of noisy
// "Similar" connections. (Co-occurrence weights are far smaller —
// pair_count / sqrt(deg·deg) — and keep their own, much lower API minWeight.)
const SEMANTIC_EDGE_MIN_WEIGHT = 0.55

// Zoom-driven level of detail: when the map has more than this many subjects we
// only render the most-connected ones while zoomed out, revealing more as the
// user zooms in. Smaller maps always render in full.
const PROGRESSIVE_MIN_NODES = 150
const BASE_VISIBLE_NODES = 80
const ZOOM_GROWTH = 1.8
const VISIBLE_STEP = 25

// A semantic edge whose similarity is too low to be worth drawing.
function isWeakSemanticEdge(e: { type: string; weight: number }): boolean {
  return e.type === "semantic" && e.weight < SEMANTIC_EDGE_MIN_WEIGHT
}

// Map the current camera ratio to how many top subjects should be visible.
function computeVisibleCount(
  ratio: number,
  baseRatio: number,
  total: number
): number {
  const zoomFactor = Math.max(1, baseRatio / Math.max(ratio, 1e-4))
  const raw = BASE_VISIBLE_NODES * Math.pow(zoomFactor, ZOOM_GROWTH)
  const stepped = Math.round(raw / VISIBLE_STEP) * VISIBLE_STEP
  return Math.max(BASE_VISIBLE_NODES, Math.min(total, stepped))
}

// Resolve a Tailwind theme color to a canvas-safe `rgb(...)` string by probing
// a throwaway element inside the live (themed) DOM.
function readCssColor(
  host: HTMLElement,
  className: string,
  prop: "color" | "backgroundColor",
  fallback: string
): string {
  if (typeof document === "undefined") return fallback
  const probe = document.createElement("span")
  probe.className = className
  probe.style.position = "absolute"
  probe.style.opacity = "0"
  probe.style.pointerEvents = "none"
  host.appendChild(probe)
  const value = getComputedStyle(probe)[prop]
  host.removeChild(probe)
  return value || fallback
}

// Node size scales (near-linearly) with connection count (graph degree). A
// healthy baseline keeps even single-link subjects legible; the cap stops big
// hubs from swamping their neighbors once the camera zooms out to fit.
function nodeSize(connections: number): number {
  return Math.min(26, 6 + connections * 1.0)
}

interface GraphModel {
  graph: Graph
  groups: Map<number, string[]>
  count: number
  // Displayed topic regions (largest first), each with a name + color. Drives the
  // floating region labels on the canvas and the legend's region list.
  regions: RegionSummary[]
}

// A region name anchored at its members' centroid (graph coordinates), projected
// to viewport pixels per camera frame so the label tracks pan/zoom.
interface RegionLabel {
  id: number
  label: string
  color: string
  tentative: boolean // backend coherence below the threshold: render softly
  gx: number // centroid x in graph space
  gy: number // centroid y in graph space
  x: number // projected viewport x (px)
  y: number // projected viewport y (px)
}

// A connection from the open subject to one neighbor, for the reading panel. A
// pair can be linked both semantically and by co-occurrence, so we keep both
// components and show whichever exist.
interface NeighborLink {
  node: GraphNode
  semantic?: number // semantic similarity (0–1), if such a link exists
  shared?: number // shared-memory count, if a co-occurrence link exists
  score: number // strongest component, for sorting
}

interface MemoryMapViewProps {
  compactSmallGraph?: boolean
  cluster?: { id: number; fingerprint: string }
  // Show the subjects outside every cluster instead of one cluster.
  unclustered?: boolean
  onStale?: () => void
}

// How long typing pauses before the whole-graph subject search runs.
const OFF_MAP_SEARCH_DELAY_MS = 300

const MemoryMapView: Component<MemoryMapViewProps> = (props) => {
  const t = useT()
  // Keyed on the RESOLVED kg_id (not the short ?graph= alias) so the atlas reads
  // the active graph's OWNER namespace — a transferred/company graph's pairs live
  // under the original owner's kg_id, so the alias would resolve to the caller's
  // empty namespace and render an empty map. See useAtlasStatus for rationale.
  const activeKgID = useActiveGraphKgID()
  const memoryCount = useMemoryCount()
  const graphSource = createMemo(() => ({
    kg: activeKgID(),
    cluster: props.cluster,
    unclustered: props.unclustered ?? false,
  }))
  const request = createMemo(async () => {
    const source = graphSource()
    const { kg, cluster, unclustered } = source
    if (kg === undefined) return { source, value: undefined, error: undefined }
    try {
      const value = await (async (): Promise<KGGraph> => {
        const res = unclustered
          ? await getKGGraphUnclustered(kg)
          : cluster
            ? await getKGGraphCluster(kg, cluster.id, cluster.fingerprint)
            : await getKGGraph({
                limit: 80,
                maxEdges: 300,
                minWeight: 0.02,
                kg,
              })
        if (res.err) {
          if (
            cluster &&
            res.err instanceof DittoHTTPError &&
            res.err.status === 409
          ) {
            props.onStale?.()
          }
          throw res.err
        }
        return res.ok ?? { nodes: [], edges: [] }
      })()
      return { source, value, error: undefined }
    } catch (error) {
      return { source, value: undefined, error }
    }
  })
  const [settled, setSettled] = createSignal<ReturnType<typeof request>>()
  createEffect(request, (value) => {
    setSettled(value)
  })
  const data = {
    get loading() {
      return !settled() || settled()?.source !== graphSource()
    },
    get state() {
      return this.loading ? "pending" : this.error ? "errored" : "ready"
    },
    get error() {
      return settled()?.source === graphSource() ? settled()?.error : undefined
    },
  }
  const refetch = () => refresh(request)
  // Keep settled graph data outside the async graph so polling never remounts Sigma.
  const graphData = (): KGGraph | undefined =>
    settled()?.source === graphSource() ? settled()?.value : undefined
  // Background subject generation does not change this view's graph key.
  // Recheck an empty, whole-graph map until saved memories have subjects.
  createEffect(
    () =>
      !props.cluster &&
      !props.unclustered &&
      !memoryCount.loading &&
      memoryCount.count > 0 &&
      !data.loading &&
      !data.error &&
      (graphData()?.nodes.length ?? 0) === 0,
    (shouldPoll) => {
      if (!shouldPoll) {
        return
      }
      const refreshIfVisible = () => {
        if (document.visibilityState === "visible" && !data.loading) {
          void refetch()
        }
      }
      const interval = window.setInterval(refreshIfVisible, 30_000)
      document.addEventListener("visibilitychange", refreshIfVisible)
      return () => {
        window.clearInterval(interval)
        document.removeEventListener("visibilitychange", refreshIfVisible)
      }
    }
  )
  const [layoutMode, setLayoutMode] = createSignal<LayoutMode>("radial")
  const [query, setQuery] = createSignal("")
  const [viewMode, setViewMode] = useMemoryViewMode("ditto:memory-subject-view")
  const [edgeFilter, setEdgeFilter] = createSignal<EdgeFilter>("all")
  const [containerEl, setContainerEl] = createSignal<HTMLDivElement>()
  const [overlayEl, setOverlayEl] = createSignal<HTMLCanvasElement>()
  const [progressiveOn, setProgressiveOn] = createSignal(false)
  const [visibleNodes, setVisibleNodes] = createSignal(0)
  // Floating region names, projected to viewport pixels each camera frame.
  const [regionLabels, setRegionLabels] = createSignal<RegionLabel[]>([])
  // The subject shown in the reading panel (right rail). Clicking a node opens
  // it in place rather than navigating away from the map.
  const [selected, setSelected] = createSignal<GraphNode | null>(null)
  let subjectPanel: HTMLElement | undefined
  let selectedRow: HTMLButtonElement | undefined
  let listViewButton: HTMLButtonElement | undefined
  let mapViewButton: HTMLButtonElement | undefined
  const closeSubject = (): void => {
    setSelected(null)
    queueMicrotask(() =>
      restoreMemoryMapFocus(
        viewMode(),
        selectedRow,
        listViewButton,
        mapViewButton
      )
    )
  }
  const openSubjectFromList = (
    node: GraphNode,
    row: HTMLButtonElement
  ): void => {
    selectedRow = row
    setSelected(node)
    queueMicrotask(() => subjectPanel?.focus({ preventScroll: true }))
  }
  // Keep the existing responsive defaults while allowing the user to collapse
  // the legend at every breakpoint: open on desktop, closed on smaller screens.
  const [legendOpen, setLegendOpen] = createSignal(
    typeof window !== "undefined" &&
      window.matchMedia("(min-width: 768px)").matches
  )
  const prefersReducedMotion = useReducedMotion()

  let sigma: Sigma | undefined
  let hoveredNode: string | undefined
  // The topic cluster (region rank) currently under the pointer's territory, read
  // by the node reducer + territory draw to light up a whole cluster on hover.
  let hoveredRegion: number | undefined
  // Precomputed blob-net geometry (graph space) + per-rank region colors, plus a
  // redraw hook and listener teardown for the overlay canvas.
  let territory: Territory | null = null
  let regionColors: string[] = []
  // Per-rank backend coherence; loose regions (< REGION_TENTATIVE_COHERENCE) get a
  // toned-down fill so the map reads honest about how solid each theme is.
  let regionCoherence: number[] = []
  let drawTerritory: (() => void) | undefined
  let teardownTerritory: (() => void) | undefined
  // Camera that fits the mounted map below/above the floating controls.
  let computeFitCamera: (() => CameraState | null) | undefined
  // Mirror of selected()?.id read by the reducers for a persistent focus+context
  // spotlight on the open subject (and its neighbors).
  let selectedNodeId: string | undefined
  // Mutable mirrors read by the Sigma reducers (which run outside Solid's
  // reactive scope, so we refresh manually on change).
  let searchTerm = ""
  let edgeFilterValue: EdgeFilter = "all"
  // Track which (graph, layout) we've already laid out, so re-mounting doesn't
  // needlessly re-run the layout.
  let laidOutGraph: Graph | undefined
  let laidOutMode: LayoutMode | undefined

  const destroySigma = () => {
    teardownTerritory?.()
    teardownTerritory = undefined
    drawTerritory = undefined
    computeFitCamera = undefined
    territory = null
    hoveredRegion = undefined
    sigma?.kill()
    sigma = undefined
    setRegionLabels([])
  }
  onCleanup(destroySigma)

  // Single source of truth for the clustered graph: built once per data change.
  const graphModel = createMemo<GraphModel | null>(() => {
    const payload = graphData()
    if (!payload || payload.nodes.length === 0) return null
    const graph = new Graph({ type: "undirected", multi: true })
    const count = payload.nodes.length

    payload.nodes.forEach((n, i) => {
      const angle = (2 * Math.PI * i) / Math.max(1, count)
      graph.addNode(n.id, {
        label: n.title,
        size: 10,
        x: Math.cos(angle),
        y: Math.sin(angle),
        color: DEFAULT_NODE_COLOR,
        // Persisted backend community (whole-graph clustering); read by
        // assignBackendCommunities. Undefined until the subject is clustered.
        clusterId: n.clusterId,
        // Pending subjects (edges not built yet) ring sky-blue; otherwise key
        // subjects ring amber. Both use the bordered node program.
        ...(n.pending
          ? { type: "border", borderColor: PENDING_BORDER_COLOR }
          : n.isKey
            ? { type: "border", borderColor: KEY_BORDER_COLOR }
            : {}),
        pending: n.pending ?? false,
      })
    })

    for (const e of payload.edges) {
      if (!graph.hasNode(e.src) || !graph.hasNode(e.dst)) continue
      if (isWeakSemanticEdge(e)) continue
      graph.addUndirectedEdge(e.src, e.dst, {
        // Thin at rest; hover/selection scale these up against their own floors.
        size: 0.15 + e.weight * 0.5,
        color: EDGE_RESTING,
        edgeType: e.type,
        weight: 1 + e.weight,
        // Raw link strength used by clustering only — semantic similarity is the
        // cleaner topical signal, so co-occurrence is down-weighted. Strong links
        // drive communities; weak ones barely count (vs. the layout `weight`,
        // which keeps a +1 floor so every edge still pulls in the layout).
        clusterWeight: e.type === "semantic" ? e.weight : e.weight * 0.5,
        // Raw relevance + shared-memory count, shown in the reading panel.
        relWeight: e.weight,
        pairCount: e.pairCount ?? 0,
      })
    }

    // Size + rank by connection count (both layout-independent).
    const dense = count > 400
    const huge = count > 900
    const sizeScale = huge ? 0.5 : dense ? 0.7 : 1
    graph.forEachNode((node) =>
      graph.setNodeAttribute(
        node,
        "size",
        nodeSize(graph.degree(node)) * sizeScale
      )
    )
    graph
      .nodes()
      .sort((a, b) => graph.degree(b) - graph.degree(a))
      .forEach((node, i) => graph.setNodeAttribute(node, "rank", i))

    // Topic regions: prefer the backend's persisted whole-graph clustering (with
    // its LLM-generated names) when present, else fall back to client-side Louvain.
    // rankRegions tags each node with its region rank + color (driving the node
    // fill below) and returns the displayed regions for the labels + legend.
    const clusterLabels = new Map<number, string>()
    const clusterCoherence = new Map<number, number>()
    for (const c of payload.clusters ?? []) {
      clusterLabels.set(c.id, c.label)
      clusterCoherence.set(c.id, c.coherence)
    }
    const hasBackendClusters =
      clusterLabels.size > 0 && payload.nodes.some((n) => n.clusterId != null)

    if (hasBackendClusters) assignBackendCommunities(graph)
    else assignCommunities(graph)
    // Pending subjects (edges not built yet) have no links/cluster, so they'd land
    // in the unclustered blob; pull them into one dedicated holding cluster so the
    // layout parks them apart from the topic regions.
    assignPendingCommunity(graph)
    const groups = groupByCommunity(graph)
    const regions = rankRegions(
      graph,
      groups,
      MAX_REGIONS,
      (id) => String(graph.getNodeAttribute(id, "label") ?? ""),
      hasBackendClusters
        ? (community) => clusterLabels.get(community)
        : undefined,
      hasBackendClusters
        ? (community) => clusterCoherence.get(community)
        : undefined
    )

    // Pull same-community subjects together in the layout so communities settle
    // into spatially separate regions (the single biggest legibility lever — it
    // makes "color = region" hold spatially instead of scattering across the
    // center). Cross-community edges keep their base pull.
    graph.forEachEdge((edge, attrs, s, t) => {
      const sc = graph.getNodeAttribute(s, "community") as number | undefined
      const tc = graph.getNodeAttribute(t, "community") as number | undefined
      if (typeof sc === "number" && sc >= 0 && sc === tc) {
        graph.setEdgeAttribute(
          edge,
          "weight",
          ((attrs.weight as number) ?? 1) * INTRA_COMMUNITY_PULL
        )
      }
    })

    // Curve edges so crossing links and the (up to two) parallel edges between a
    // pair fan apart instead of stacking into one opaque line.
    indexParallelEdgesIndex(graph)
    graph.forEachEdge((edge, attrs) => {
      const idx = attrs.parallelIndex as number | undefined
      const maxIdx = attrs.parallelMaxIndex as number | undefined
      if (typeof idx === "number" && typeof maxIdx === "number") {
        // Spread parallel edges symmetrically around the straight path.
        graph.setEdgeAttribute(
          edge,
          "curvature",
          DEFAULT_EDGE_CURVATURE * (idx - maxIdx / 2)
        )
      } else {
        // Lone edges get a gentle, consistent bow to ease crossings.
        graph.setEdgeAttribute(edge, "curvature", 0.12)
      }
    })

    // Resting skeleton: keep each subject's strongest few links visible at rest,
    // hide the rest until hover/focus/single-type filter reveals them. Thin the
    // skeleton on bigger maps so zooming in doesn't surface a wall of edges (and
    // so Sigma draws far fewer lines per frame).
    const restingEdgesPerNode = huge ? 1 : dense ? 2 : RESTING_EDGES_PER_NODE
    graph.forEachNode((node) => {
      graph
        .edges(node)
        .map((e) => ({
          e,
          w: (graph.getEdgeAttribute(e, "clusterWeight") as number) ?? 0,
        }))
        .sort((a, b) => b.w - a.w)
        .slice(0, restingEdgesPerNode)
        .forEach(({ e }) => graph.setEdgeAttribute(e, "restingVisible", true))
    })

    // Edge roles for radial's "merged" resting view (consumed by the edge reducer):
    //  - intraRegion: both endpoints in the SAME displayed region. These get painted
    //    the region color so the internal web fuses into the solid blob instead of
    //    reading as separate lines.
    //  - uniqueCross: the edge is the SOLE link between its two displayed regions, so
    //    a single clean line can show between those clusters; bundled cross-links (a
    //    region pair joined by several edges) are suppressed to keep the map calm.
    const crossPairCount = new Map<string, number>()
    const pairKey = (a: number, b: number) =>
      a < b ? `${a}|${b}` : `${b}|${a}`
    graph.forEachEdge((_edge, _attrs, s, t) => {
      const sr = graph.getNodeAttribute(s, "region") as number
      const tr = graph.getNodeAttribute(t, "region") as number
      if (sr >= 0 && tr >= 0 && sr !== tr)
        crossPairCount.set(
          pairKey(sr, tr),
          (crossPairCount.get(pairKey(sr, tr)) ?? 0) + 1
        )
    })
    graph.forEachEdge((edge, _attrs, s, t) => {
      const sr = graph.getNodeAttribute(s, "region") as number
      const tr = graph.getNodeAttribute(t, "region") as number
      const intraRegion = sr >= 0 && sr === tr
      graph.setEdgeAttribute(edge, "intraRegion", intraRegion)
      if (intraRegion)
        graph.setEdgeAttribute(
          edge,
          "mergeColor",
          graph.getNodeAttribute(s, "regionColor") as string
        )
      graph.setEdgeAttribute(
        edge,
        "uniqueCross",
        sr >= 0 &&
          tr >= 0 &&
          sr !== tr &&
          crossPairCount.get(pairKey(sr, tr)) === 1
      )
    })

    // A fresh model means the cached layout is stale.
    laidOutGraph = undefined
    return { graph, groups, count, regions }
  })

  // Resolve a subject's full region color for the accessible list/dots.
  const nodeColorOf = (id: string, title: string): string => {
    const m = graphModel()
    if (m && m.graph.hasNode(id))
      return m.graph.getNodeAttribute(id, "regionColor") as string
    return colorForName(title)
  }

  // Build (or rebuild) the Sigma graph + region overlay.
  const mountGraph = (
    el: HTMLDivElement,
    model: GraphModel,
    mode: LayoutMode
  ) => {
    destroySigma()
    const { graph, groups, count } = model

    const small = count <= 6
    const compactViewport = el.clientWidth < 600
    const dense = count > 400
    const huge = count > 900

    // Lay out only if this (graph, layout) hasn't been computed yet.
    if (laidOutGraph !== graph || laidOutMode !== mode) {
      if (mode === "radial") {
        assignRadialByCluster(graph, groups)
      } else if (graph.order > 0) {
        // Seed positions by community so FA2 refines from an already-grouped
        // start. Starting from a circle-by-index instead let the layout settle
        // into a tangled blob where communities never separated; this single
        // change is what makes the colored regions actually hold together.
        assignRadialByCluster(graph, groups)
        forceAtlas2.assign(graph, {
          iterations: huge
            ? 80
            : dense
              ? 150
              : prefersReducedMotion()
                ? 120
                : 320,
          getEdgeWeight: "weight",
          settings: {
            ...forceAtlas2.inferSettings(graph),
            // LinLog + outbound attraction give tight, separated clusters with
            // hubs pushed to the rim rather than jammed in the center.
            linLogMode: true,
            outboundAttractionDistribution: true,
            adjustSizes: true,
            edgeWeightInfluence: 1,
            // Strong gravity (proportional to distance) keeps disconnected
            // communities from drifting off while a high scaling ratio keeps
            // intra-region breathing room — together they pull each community
            // into its own clearly separated cluster.
            strongGravityMode: true,
            gravity: 0.05,
            scalingRatio: 10,
            slowDown: 2,
            barnesHutOptimize: graph.order > 200,
          },
        })
        // Resolve any remaining circle overlaps and add breathing room. noverlap
        // separates nodes by their size; run it to convergence (high iteration
        // cap) so nothing piles up. Capped lower on huge graphs for perf.
        noverlap.assign(graph, {
          maxIterations: huge ? 200 : 500,
          settings: { margin: 8, ratio: 1, expansion: 1.12, gridSize: 20 },
        })
      }
      laidOutGraph = graph
      laidOutMode = mode
    }

    // Theme-aware colors resolved from the live (themed) DOM.
    const labelColor = readCssColor(el, "text-foreground", "color", "#e2e8f0")
    const hoverBg = readCssColor(el, "bg-popover", "backgroundColor", "#0b1220")
    const hoverFg = readCssColor(el, "text-foreground", "color", "#e2e8f0")
    const haloColor = readCssColor(
      el,
      "bg-background",
      "backgroundColor",
      "#0b1220"
    )
    const darkBg = isDarkColor(haloColor)

    // Resting node fill: a calm, muted tone of the region color, nudged per node
    // so subjects in one region read as distinct dots rather than a flat wash.
    // `hiColor` is the brighter per-node tone used on focus/hover/search.
    graph.forEachNode((node) => {
      const rc = graph.getNodeAttribute(node, "regionColor") as string
      graph.setNodeAttribute(
        node,
        "color",
        variedRegionColor(rc, node, darkBg, true)
      )
      graph.setNodeAttribute(
        node,
        "hiColor",
        variedRegionColor(rc, node, darkBg, false)
      )
    })

    const rankOf = (node: string) =>
      (graph.getNodeAttribute(node, "rank") as number | undefined) ?? 0
    // Region rank (0-based) for the territory a node belongs to, or -1 for the
    // unclustered long tail. Used to light up a whole cluster on territory hover.
    const regionOf = (node: string) =>
      (graph.getNodeAttribute(node, "region") as number | undefined) ?? -1
    const regionColorOf = (node: string) =>
      (graph.getNodeAttribute(node, "regionColor") as string | undefined) ??
      DEFAULT_NODE_COLOR
    // The brighter per-node highlight tone (varies within a region for variety).
    const hiColorOf = (node: string) =>
      (graph.getNodeAttribute(node, "hiColor") as string | undefined) ??
      regionColorOf(node)
    // Flat, muted fill for dimmed (unconnected) nodes. A low-opacity slate only
    // nudged the dot a little fainter — not enough to read as "off". A quiet,
    // low-contrast tone (paired with the size shrink below) makes the whole
    // unconnected field recede while still staying visible, so the lit
    // neighborhood is what stands out.
    const dimNodeColor = darkBg ? "#394354" : "#c2cad6"
    // Push a node into the dimmed state: near-bg recede color (fill + ring), a
    // markedly smaller dot, no label, behind the lit neighborhood.
    const dimNode = (
      res: Record<string, unknown>,
      baseSize: number | undefined
    ) => {
      res.color = dimNodeColor
      res.borderColor = dimNodeColor
      res.size = Math.max((baseSize ?? 6) * 0.45, 1.5)
      res.label = ""
      res.zIndex = 0
      return res
    }
    // Resting state for clustered nodes: the colored territory now carries the
    // region identity, so individual dots recede to a quiet texture inside it —
    // smaller, no label, region tint kept (their muted `color` attribute). They
    // only light up when their cluster is hovered or a node is opened.
    const restNode = (
      res: Record<string, unknown>,
      baseSize: number | undefined
    ) => {
      res.size = Math.max((baseSize ?? 6) * 0.55, 2)
      res.label = ""
      res.zIndex = 0
      return res
    }
    // Typed (semantic vs shared) edge color, revealed only for the active node's
    // own connections on hover/focus — neutral everywhere else. `strong` is the
    // bolder tone used for the clicked-open subject's connections.
    const typedEdgeColor = (edge: string, strong = false) => {
      const semantic = graph.getEdgeAttribute(edge, "edgeType") === "semantic"
      if (strong) return semantic ? EDGE_SEMANTIC_STRONG : EDGE_COOCCUR_STRONG
      return semantic ? EDGE_SEMANTIC_HI : EDGE_COOCCUR_HI
    }

    let baseRatio = 1
    let visibleCount = Infinity
    let progressiveActive = false

    sigma = new Sigma(graph, el, {
      renderLabels: true,
      nodeProgramClasses: { border: NodeBorderProgram },
      // Curved edges (per-edge `curvature`) so crossings and parallel links read
      // as separate strands instead of one opaque overlapping line.
      defaultEdgeType: "curve",
      edgeProgramClasses: { curve: EdgeCurveProgram },
      // Sparse, well-spaced labels: a larger grid cell + lower density mean
      // Sigma draws fewer, non-overlapping labels (biggest/most-connected win),
      // revealing the rest on hover or zoom rather than stacking them.
      labelDensity: small ? 1 : huge ? 0.12 : dense ? 0.2 : 0.35,
      labelGridCellSize: small ? 120 : 200,
      labelRenderedSizeThreshold: small ? 0 : huge ? 16 : dense ? 13 : 10,
      labelColor: { color: labelColor },
      labelWeight: "600",
      defaultNodeColor: DEFAULT_NODE_COLOR,
      minEdgeThickness: 0.4,
      stagePadding: small ? (compactViewport ? 56 : 112) : 30,
      // Skip drawing edges during pan/zoom so interaction stays smooth on large
      // maps (1000+ subjects) — they snap back as soon as the camera settles.
      hideEdgesOnMove: true,
      minCameraRatio: 0.08,
      maxCameraRatio: 4,
      defaultDrawNodeLabel: (context, d, settings) => {
        if (!d.label) return
        const fontSize = Math.max(13, Math.min(26, d.size * 0.66))
        context.font = `${settings.labelWeight} ${fontSize}px ${settings.labelFont}`
        const textWidth = context.measureText(d.label).width
        const rightX = d.x + d.size + 4
        const x =
          compactViewport && rightX + textWidth > el.clientWidth - 10
            ? d.x - d.size - 4 - textWidth
            : rightX
        const y = d.y + fontSize / 3
        // Neutral label text over a background halo — region identity is carried
        // by node color, so labels stay calm and readable.
        context.lineJoin = "round"
        context.lineWidth = 3
        context.strokeStyle = haloColor
        context.strokeText(d.label, x, y)
        context.fillStyle = labelColor
        context.fillText(d.label, x, y)
      },
      defaultDrawNodeHover: (context, d, settings) => {
        const fontSize = Math.max(13, Math.min(26, d.size * 0.66))
        context.font = `${settings.labelWeight} ${fontSize}px ${settings.labelFont}`
        const PADDING = 4
        if (typeof d.label === "string" && d.label) {
          const textWidth = context.measureText(d.label).width
          const boxWidth = Math.round(textWidth + 8)
          const boxHeight = Math.round(fontSize + 2 * PADDING)
          const radius = Math.max(d.size, fontSize / 2) + PADDING
          const angleRadian = Math.asin(boxHeight / 2 / radius)
          const xDelta = Math.sqrt(
            Math.abs(radius * radius - (boxHeight / 2) * (boxHeight / 2))
          )
          context.fillStyle = hoverBg
          context.shadowOffsetX = 0
          context.shadowOffsetY = 1
          context.shadowBlur = 8
          context.shadowColor = "rgba(0,0,0,0.5)"
          context.beginPath()
          context.moveTo(d.x + xDelta, d.y + boxHeight / 2)
          context.lineTo(d.x + radius + boxWidth, d.y + boxHeight / 2)
          context.lineTo(d.x + radius + boxWidth, d.y - boxHeight / 2)
          context.lineTo(d.x + xDelta, d.y - boxHeight / 2)
          context.arc(d.x, d.y, radius, angleRadian, -angleRadian)
          context.closePath()
          context.fill()
          context.shadowOffsetY = 0
          context.shadowBlur = 0
          context.fillStyle = hoverFg
          context.fillText(d.label, d.x + radius + 3, d.y + fontSize / 3)
        } else {
          context.fillStyle = hoverBg
          context.beginPath()
          context.arc(d.x, d.y, d.size + PADDING, 0, Math.PI * 2)
          context.closePath()
          context.fill()
        }
      },
    })

    // --- Progressive level of detail -----------------------------------------
    baseRatio = sigma.getCamera().ratio || 1
    progressiveActive = count > PROGRESSIVE_MIN_NODES
    visibleCount = progressiveActive
      ? computeVisibleCount(baseRatio, baseRatio, count)
      : count
    setProgressiveOn(progressiveActive)
    setVisibleNodes(progressiveActive ? visibleCount : count)

    if (progressiveActive) {
      const camera = sigma.getCamera()
      const mySigma = sigma
      let lodTimer: ReturnType<typeof setTimeout> | undefined
      // Recompute the visible set only after the camera settles, so zooming
      // doesn't pop batches of nodes in and out mid-gesture (a jumpy feel).
      camera.on("updated", () => {
        if (sigma !== mySigma) return
        if (lodTimer) clearTimeout(lodTimer)
        lodTimer = setTimeout(() => {
          lodTimer = undefined
          if (sigma !== mySigma) return
          const next = computeVisibleCount(camera.ratio, baseRatio, count)
          if (next !== visibleCount) {
            visibleCount = next
            setVisibleNodes(next)
            mySigma.refresh()
          }
        }, 150)
      })
    }

    const matchesSearch = (node: string) =>
      !searchTerm ||
      String(graph.getNodeAttribute(node, "label") ?? "")
        .toLowerCase()
        .includes(searchTerm)

    sigma.setSetting("nodeReducer", (node, attrs) => {
      const res = { ...attrs }
      const hiddenByZoom = progressiveActive && rankOf(node) >= visibleCount

      if (searchTerm) {
        if (matchesSearch(node)) {
          res.highlighted = true
          res.forceLabel = true
          res.hidden = false
          res.color = hiColorOf(node)
          res.zIndex = 1
          return res
        }
        if (hiddenByZoom) {
          res.hidden = true
          return res
        }
        return dimNode(res, attrs.size as number | undefined)
      }
      if (hoveredNode) {
        if (node === hoveredNode || graph.areNeighbors(node, hoveredNode)) {
          res.zIndex = 1
          res.hidden = false
          // Bring the hovered node + its neighbors up to full region color, and
          // label the whole neighborhood (not just the hovered node).
          res.color = hiColorOf(node)
          res.forceLabel = true
          if (node === hoveredNode) res.highlighted = true
          return res
        }
        if (hiddenByZoom) {
          res.hidden = true
          return res
        }
        return dimNode(res, attrs.size as number | undefined)
      }
      // Open subject: persistent spotlight on it + its neighbors (focus + context).
      if (selectedNodeId && graph.hasNode(selectedNodeId)) {
        if (
          node === selectedNodeId ||
          graph.areNeighbors(node, selectedNodeId)
        ) {
          res.zIndex = 1
          res.hidden = false
          res.color = hiColorOf(node)
          // Label the whole highlighted neighborhood, not just the open node.
          res.forceLabel = true
          if (node === selectedNodeId) res.highlighted = true
          return res
        }
        if (hiddenByZoom) {
          res.hidden = true
          return res
        }
        return dimNode(res, attrs.size as number | undefined)
      }
      // Territory hover: light up every node in the hovered cluster (full color +
      // labels), dim everything else — a whole-cluster spotlight.
      if (hoveredRegion != null) {
        if (regionOf(node) === hoveredRegion) {
          res.zIndex = 1
          res.hidden = false
          res.color = hiColorOf(node)
          res.forceLabel = true
          return res
        }
        if (hiddenByZoom) {
          res.hidden = true
          return res
        }
        return dimNode(res, attrs.size as number | undefined)
      }
      if (hiddenByZoom) {
        res.hidden = true
        return res
      }
      if (small) {
        res.color = hiColorOf(node)
        res.forceLabel = true
        res.size = compactViewport
          ? Math.max(((attrs.size as number | undefined) ?? 6) * 2.4, 18)
          : Math.max(((attrs.size as number | undefined) ?? 6) * 1.8, 12)
        res.zIndex = 1
        return res
      }
      // Resting: clustered dots recede into their colored territory (the blob now
      // carries region identity); the unclustered long tail dims further so the
      // named clusters read as foreground.
      if (regionOf(node) < 0)
        return dimNode(res, attrs.size as number | undefined)
      return restNode(res, attrs.size as number | undefined)
    })

    sigma.setSetting("edgeReducer", (edge, attrs) => {
      const res = { ...attrs }
      const passesType =
        edgeFilterValue === "all" ||
        graph.getEdgeAttribute(edge, "edgeType") === edgeFilterValue

      if (hoveredNode) {
        if (!graph.hasExtremity(edge, hoveredNode) || !passesType) {
          res.hidden = true
        } else {
          res.color = typedEdgeColor(edge)
          res.size = Math.max(((attrs.size as number) ?? 1) * 1.6, 1.4)
          res.zIndex = 1
        }
        return res
      }
      if (!passesType) {
        res.hidden = true
        return res
      }
      // Open subject: only its own connections stay drawn, and they're
      // emphasized — bolder color + noticeably thicker — so the clicked subject's
      // links stand out as its own little neighborhood.
      if (selectedNodeId && graph.hasNode(selectedNodeId)) {
        if (!graph.hasExtremity(edge, selectedNodeId)) res.hidden = true
        else {
          res.color = typedEdgeColor(edge, true)
          res.size = Math.max(((attrs.size as number) ?? 1) * 2.4, 2.2)
          res.zIndex = 1
        }
        return res
      }
      // Territory hover: reveal the hovered cluster's internal links so its
      // structure shows, while the rest of the map's edges stay hidden.
      if (hoveredRegion != null) {
        const inRegion =
          regionOf(graph.source(edge)) === hoveredRegion &&
          regionOf(graph.target(edge)) === hoveredRegion
        if (!inRegion) {
          res.hidden = true
          return res
        }
        res.color = typedEdgeColor(edge)
        res.size = Math.max(((attrs.size as number) ?? 1) * 1.4, 1.2)
        res.zIndex = 1
        return res
      }
      if (
        progressiveActive &&
        (rankOf(graph.source(edge)) >= visibleCount ||
          rankOf(graph.target(edge)) >= visibleCount)
      ) {
        res.hidden = true
        return res
      }
      if (searchTerm) {
        res.color = EDGE_FADED
        return res
      }
      if (small) {
        res.color = typedEdgeColor(edge)
        res.size = Math.max(((attrs.size as number) ?? 1) * 2.4, 2)
        res.zIndex = 1
        return res
      }
      // Resting view (no hover/selection/search). Picking a single edge type counts
      // as an explicit "reveal that type" and falls through to the default style.
      if (edgeFilterValue === "all") {
        // Radial mode: a cluster's internal edges are painted the region color so
        // the web fuses into the solid blob, and only the *unique* link between two
        // clusters shows as a distinct line. Everything else (bundled cross-links,
        // edges touching unclustered/long-tail nodes) hides to keep the map calm.
        if (mode === "radial") {
          if (graph.getEdgeAttribute(edge, "intraRegion")) {
            res.color =
              (graph.getEdgeAttribute(edge, "mergeColor") as string) ??
              EDGE_FADED
            res.size = Math.max(((attrs.size as number) ?? 1) * 1.5, 1.2)
            res.zIndex = 0
            return res
          }
          if (graph.getEdgeAttribute(edge, "uniqueCross")) {
            res.color = typedEdgeColor(edge)
            res.zIndex = 0
            return res
          }
        }
        // Force mode (and any non-merged edge in radial): the territory blob-net
        // carries the structure, so the default map shows no loose edges.
        res.hidden = true
        return res
      }
      return res
    })

    sigma.on("clickNode", ({ node }) => {
      const subject = graphData()?.nodes.find((n) => n.id === node)
      if (subject) setSelected(subject)
    })
    sigma.on("enterNode", ({ node }) => {
      hoveredNode = node
      el.style.cursor = "pointer"
      sigma?.refresh()
    })
    sigma.on("leaveNode", () => {
      hoveredNode = undefined
      el.style.cursor = "default"
      sigma?.refresh()
    })
    // A background click closes the open subject only. The subject search is
    // a visible toolbar field the user typed into; it stays until they clear it.
    sigma.on("clickStage", () => {
      if (selected()) setSelected(null)
    })

    // --- Territory blob-net ---------------------------------------------------
    // Build the contiguous cluster regions (one organic blob per topic, with
    // shared Voronoi borders between neighbors) once from the laid-out positions.
    // Color per region rank, looked up while drawing the translucent fills.
    regionColors = model.regions.map((r) => r.color)
    regionCoherence = model.regions.map((r) => r.coherence)
    const territoryPoints: { x: number; y: number; region: number }[] = []
    graph.forEachNode((node, attrs) => {
      const region = (attrs.region as number | undefined) ?? -1
      if (region < 0) return
      territoryPoints.push({
        x: attrs.x as number,
        y: attrs.y as number,
        region,
      })
    })
    territory = buildTerritory({
      points: territoryPoints,
      smoothing: TERRITORY_SMOOTHING[mode],
      reach: TERRITORY_REACH[mode],
      chaikinPasses: TERRITORY_CHAIKIN[mode],
      // Radial clusters are disc-shaped, so clip each region to a circle for a
      // clean "bubbles" look; Organic mode keeps its free-form node-hugging blobs.
      circular: mode === "radial",
      circleMargin: TERRITORY_CIRCLE_MARGIN,
    })

    // Redraw the blob-net onto the overlay canvas, applying the live camera
    // transform so it tracks pan/zoom without re-tessellating. Fill/stroke alphas
    // shift with state: calm at rest, the hovered cluster brightens, and the
    // whole net recedes while a node is open or a search is active (so the
    // node-level spotlight reads clearly).
    drawTerritory = () => {
      const canvas = overlayEl()
      if (!canvas || !sigma) return
      const ctx = canvas.getContext("2d")
      if (!ctx) return
      const dpr = window.devicePixelRatio || 1
      const w = el.clientWidth
      const h = el.clientHeight
      const bw = Math.round(w * dpr)
      const bh = Math.round(h * dpr)
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw
        canvas.height = bh
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (!territory) return

      // Affine graph->viewport from three projected reference points (no camera
      // rotation is used in this view, so this fully captures pan + zoom).
      const o = sigma.graphToViewport({ x: 0, y: 0 })
      const ux = sigma.graphToViewport({ x: 1, y: 0 })
      const uy = sigma.graphToViewport({ x: 0, y: 1 })
      const a = ux.x - o.x
      const b = ux.y - o.y
      const c = uy.x - o.x
      const d = uy.y - o.y
      const scale = Math.hypot(a, b) || 1
      ctx.setTransform(a * dpr, b * dpr, c * dpr, d * dpr, o.x * dpr, o.y * dpr)
      ctx.lineJoin = "round"
      ctx.lineCap = "round"

      const focused = !!searchTerm || !!selectedNodeId
      // One fill pass per region: same-region cells share a color, so a single
      // fill merges them into one contiguous blob.
      for (const [region, polys] of territory.fills) {
        const color = regionColors[region]
        if (!color) continue
        let alpha = TERRITORY_FILL_ALPHA
        if (focused) alpha = TERRITORY_FILL_ALPHA_FOCUS
        else if (hoveredRegion != null)
          alpha =
            region === hoveredRegion
              ? TERRITORY_FILL_ALPHA_HOVER
              : TERRITORY_FILL_ALPHA_DIM
        // Tone down loose / emerging regions, but never the one being hovered so the
        // hover affordance stays crisp.
        if (
          (regionCoherence[region] ?? 1) < REGION_TENTATIVE_COHERENCE &&
          region !== hoveredRegion
        )
          alpha *= TERRITORY_TENTATIVE_FILL_FACTOR
        ctx.fillStyle = hexToRgba(color, alpha)
        ctx.beginPath()
        for (const poly of polys) {
          ctx.moveTo(poly[0][0], poly[0][1])
          for (let i = 1; i < poly.length; i++)
            ctx.lineTo(poly[i][0], poly[i][1])
          ctx.closePath()
        }
        ctx.fill()
      }

      const lineFactor = focused ? 0.4 : 1
      // One subtle stroke around every region loop: this both frames each blob
      // and draws the shared "net" border where two territories meet.
      ctx.strokeStyle = darkBg
        ? `rgba(255,255,255,${0.16 * lineFactor})`
        : `rgba(15,23,42,${0.16 * lineFactor})`
      ctx.lineWidth = TERRITORY_NET_WIDTH_PX / scale
      ctx.beginPath()
      for (const loop of territory.strokeLoops) {
        ctx.moveTo(loop[0][0], loop[0][1])
        for (let i = 1; i < loop.length; i++) ctx.lineTo(loop[i][0], loop[i][1])
        ctx.closePath()
      }
      ctx.stroke()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
    }

    // Territory hover: map the pointer to a graph-space point and ask the
    // territory which cluster owns it, lighting that whole cluster up. Throttled
    // to one hit-test per frame; only refreshes when the owned cluster changes.
    let movePending = false
    let lastX = 0
    let lastY = 0
    const onMove = (ev: MouseEvent) => {
      lastX = ev.clientX
      lastY = ev.clientY
      if (movePending) return
      movePending = true
      requestAnimationFrame(() => {
        movePending = false
        if (!sigma || !territory) return
        const rect = el.getBoundingClientRect()
        const g = sigma.viewportToGraph({
          x: lastX - rect.left,
          y: lastY - rect.top,
        })
        const r = territory.regionAt(g.x, g.y)
        if (r !== hoveredRegion) {
          hoveredRegion = r
          sigma.refresh()
        }
      })
    }
    const onLeave = () => {
      if (hoveredRegion != null) {
        hoveredRegion = undefined
        sigma?.refresh()
      }
    }
    el.addEventListener("mousemove", onMove, { capture: true, passive: true })
    el.addEventListener("mouseleave", onLeave)
    teardownTerritory = () => {
      el.removeEventListener("mousemove", onMove, { capture: true })
      el.removeEventListener("mouseleave", onLeave)
    }

    // Floating region names: anchor each displayed region on the *outside* rim of
    // its territory (facing away from the map center), then project to viewport
    // pixels every camera frame so the name tracks pan/zoom. Falls back to the
    // members' centroid when no territory anchor exists. Capped to the largest
    // regions (regions are size-sorted) so a many-cluster map stays legible — the
    // smaller regions still get colored nets and legend entries.
    const anchors = model.regions
      .slice(0, MAX_FLOATING_LABELS)
      .map((r) => {
        const outer = territory?.labelAnchors.get(r.rank)
        let gx: number
        let gy: number
        if (outer) {
          gx = outer[0]
          gy = outer[1]
        } else {
          let sx = 0
          let sy = 0
          let n = 0
          for (const id of r.memberIds) {
            if (!graph.hasNode(id)) continue
            sx += graph.getNodeAttribute(id, "x") as number
            sy += graph.getNodeAttribute(id, "y") as number
            n++
          }
          if (n === 0) return null
          gx = sx / n
          gy = sy / n
        }
        if (!r.label) return null
        return {
          id: r.id,
          label: r.label,
          color: r.color,
          tentative: r.coherence < REGION_TENTATIVE_COHERENCE,
          gx,
          gy,
        }
      })
      .filter((a): a is NonNullable<typeof a> => a !== null)

    // The camera that shows the whole map inside the unobstructed part of the
    // stage. Used on open and by "Reset view" instead of Sigma's own reset,
    // which ignores the floating controls and everything drawn past a node's
    // center (DITTO-3827). Recomputed each time so a resize is respected.
    computeFitCamera = () => {
      if (!sigma || el.clientWidth === 0 || el.clientHeight === 0) return null
      const mySigma = sigma
      const reference = { x: 0.5, y: 0.5, ratio: 1, angle: 0 }
      const project = (x: number, y: number) =>
        mySigma.graphToViewport({ x, y }, { cameraState: reference })
      const points: FitPoint[] = []
      graph.forEachNode((_node, attrs) => {
        const p = project(attrs.x as number, attrs.y as number)
        const r = ((attrs.size as number | undefined) ?? 6) + 6
        points.push({ x: p.x, y: p.y, rx: r, ry: r })
      })
      if (territory) {
        for (const polys of territory.fills.values()) {
          for (const poly of polys) {
            for (const [x, y] of poly) {
              const p = project(x, y)
              points.push({ x: p.x, y: p.y, rx: 2, ry: 2 })
            }
          }
        }
      }
      for (const a of anchors) {
        const p = project(a.gx, a.gy)
        // Pill width estimate for text-sm with padding; it is centered on the
        // anchor, so half of it reaches past each side.
        points.push({
          x: p.x,
          y: p.y,
          rx: Math.min(140, a.label.length * 3.8 + 14),
          ry: 18,
        })
      }
      const stage = el.parentElement ?? el
      const fit = fitToSafeArea(
        points,
        el.clientWidth,
        el.clientHeight,
        overlayInsets(stage, compactViewport ? 12 : 20)
      )
      if (!fit) return null
      const ratio = Math.min(4, Math.max(0.08, 1 / fit.scale))
      const framed = mySigma.viewportToFramedGraph(fit.center, {
        cameraState: reference,
      })
      const centered = { x: framed.x, y: framed.y, ratio, angle: 0 }
      const atTarget = mySigma.viewportToFramedGraph(fit.target, {
        cameraState: centered,
      })
      return {
        x: framed.x + (framed.x - atTarget.x),
        y: framed.y + (framed.y - atTarget.y),
        ratio,
        angle: 0,
      }
    }
    // Every caller moves the camera to the fit it gets (open, Reset view), so
    // level of detail counts zoom from that view, even after a resize changed it.
    const fitCamera = computeFitCamera
    computeFitCamera = () => {
      const state = fitCamera()
      if (state) baseRatio = state.ratio
      return state
    }
    const initialCamera = computeFitCamera()
    if (initialCamera) sigma.getCamera().setState(initialCamera)

    const syncRegionLabels = () => {
      if (!sigma) return
      setRegionLabels(
        anchors.map((a) => {
          const p = sigma!.graphToViewport({ x: a.gx, y: a.gy })
          return { ...a, x: p.x, y: p.y }
        })
      )
    }
    syncRegionLabels()
    drawTerritory()
    // afterRender fires on the initial autoscale fit, every camera frame (so the
    // names + blob-net track zoom/pan animations smoothly), and on resize — but
    // not while idle, so there's no continuous cost at rest.
    sigma.on("afterRender", () => {
      syncRegionLabels()
      drawTerritory?.()
    })
  }

  // (Re)mount the Sigma graph whenever data, container, or layout changes.
  createEffect(
    () => ({
      model: graphModel(),
      view: viewMode(),
      compact: props.compactSmallGraph,
      el: containerEl(),
      mode: layoutMode(),
    }),
    ({ model, view, compact, el, mode }) => {
      if (view === "list") {
        destroySigma()
        return
      }
      if (compact && model && model.count <= 6) {
        destroySigma()
        return
      }

      if (!el || !model) return
      const frame = requestAnimationFrame(() => {
        if (viewMode() === "map" && containerEl() === el)
          mountGraph(el, model, mode)
      })
      return () => cancelAnimationFrame(frame)
    }
  )

  const zoom = (dir: "in" | "out" | "reset") => {
    const camera = sigma?.getCamera()
    if (!camera) return
    if (dir === "in") camera.animatedZoom(1.5)
    else if (dir === "out") camera.animatedUnzoom(1.5)
    else {
      const duration = prefersReducedMotion() ? 0 : 300
      const fit = computeFitCamera?.()
      if (fit) camera.animate(fit, { duration })
      else camera.animatedReset({ duration })
    }
  }

  // The map draws a bounded set of subjects (one cluster, or the strongest
  // ones), so "Find a subject" over its nodes alone misses subjects the graph
  // has: an account merge brought in subjects with one memory each that no
  // view drew (DITTO-2918). Ask the server too, across the whole graph, and
  // offer what the map lacks.
  const [offMapFound, setOffMapFound] = createSignal<{
    query: string
    kg: string
    nodes: GraphNode[]
  }>()
  let offMapSeq = 0
  createEffect(
    () => ({ q: query().trim(), kg: activeKgID() }),
    ({ q, kg }) => {
      const seq = ++offMapSeq
      if (q.length < 2 || kg === undefined) {
        setOffMapFound(undefined)
        return
      }
      const timer = window.setTimeout(() => {
        void searchSubjects({ query: q, topK: 6, minSimilarity: 0.3, kg })
          .then((res) => {
            if (seq !== offMapSeq) return
            setOffMapFound({
              query: q,
              kg,
              nodes: (res.ok?.results ?? []).map((subject) => ({
                id: subject.id,
                title: subject.subjectText,
                description: subject.description ?? "",
                pairCount: subject.pairCount ?? 0,
                isKey: subject.isKeySubject ?? false,
              })),
            })
          })
          .catch(() => {
            // A failed search offers nothing rather than an older answer.
            if (seq === offMapSeq) setOffMapFound(undefined)
          })
      }, OFF_MAP_SEARCH_DELAY_MS)
      return () => window.clearTimeout(timer)
    }
  )
  const offMapMatches = createMemo((): GraphNode[] => {
    const found = offMapFound()
    if (!found || found.query !== query().trim() || found.kg !== activeKgID())
      return []
    const onMap = new Set((graphData()?.nodes ?? []).map((n) => n.id))
    return found.nodes.filter((n) => !onMap.has(n.id))
  })

  const filteredNodes = createMemo(() => {
    const payload = graphData()
    if (!payload) return [] as GraphNode[]
    const q = query().trim().toLowerCase()
    return payload.nodes
      .filter((n) => !q || n.title.toLowerCase().includes(q))
      .sort((a, b) => b.pairCount - a.pairCount)
  })

  const renderedEdgeCount = createMemo(() => {
    const payload = graphData()
    if (!payload) return 0
    return payload.edges.filter((e) => !isWeakSemanticEdge(e)).length
  })

  // Subjects present in the graph but still ingesting (edges not built yet).
  const pendingNodeCount = createMemo(
    () => graphData()?.nodes.filter((n) => n.pending).length ?? 0
  )
  const usesCompactGraph = createMemo(() => {
    const nodeCount = graphData()?.nodes.length ?? 0
    return props.compactSmallGraph === true && nodeCount > 0 && nodeCount <= 6
  })

  // Live search → refresh reducers.
  createEffect(
    () => query().trim().toLowerCase(),
    (value) => {
      searchTerm = value
      sigma?.refresh()
    }
  )
  // Live edge-type filter.
  createEffect(edgeFilter, (value) => {
    edgeFilterValue = value
    sigma?.refresh()
  })
  // Open subject → refresh the spotlight, and bring the node into view ONLY when
  // it isn't already comfortably on screen. Clicking a visible node must not move
  // the camera (it used to always animate, starting from wherever the last
  // auto-center left it — a jump). Deferred a frame so the panel has opened and
  // the canvas resized before we measure.
  createEffect(selected, (sel) => {
    selectedNodeId = sel?.id
    if (!sigma) return
    sigma.refresh()
    if (!sel) return
    const id = sel.id
    requestAnimationFrame(() => {
      if (!sigma || selected()?.id !== id) return
      const g = sigma.getGraph()
      if (!g.hasNode(id)) return
      const vp = sigma.graphToViewport({
        x: g.getNodeAttribute(id, "x") as number,
        y: g.getNodeAttribute(id, "y") as number,
      })
      const { width, height } = sigma.getDimensions()
      const margin = Math.min(80, width * 0.15)
      const onScreen =
        vp.x >= margin &&
        vp.x <= width - margin &&
        vp.y >= margin &&
        vp.y <= height - margin
      if (onScreen) return
      const disp = sigma.getNodeDisplayData(id)
      if (disp)
        sigma
          .getCamera()
          .animate(
            { x: disp.x, y: disp.y },
            { duration: prefersReducedMotion() ? 0 : 350 }
          )
    })
  })

  // Connections from the open subject, strongest first — the discoverability hop
  // list in the reading panel, each with its relevance value. A pair can have
  // both a semantic and a co-occurrence edge; we keep the more relevant one.
  const selectedNeighbors = createMemo<NeighborLink[]>(() => {
    const model = graphModel()
    const sel = selected()
    const payload = graphData()
    if (!model || !sel || !payload || !model.graph.hasNode(sel.id)) return []
    const g = model.graph
    const byId = new Map(payload.nodes.map((n) => [n.id, n]))
    const best = new Map<string, NeighborLink>()
    g.forEachEdge(sel.id, (_e, attrs, s, t) => {
      const otherId = s === sel.id ? t : s
      const node = byId.get(otherId)
      if (!node) return
      let link = best.get(otherId)
      if (!link) {
        link = { node, score: 0 }
        best.set(otherId, link)
      }
      const weight = (attrs.relWeight as number) ?? 0
      if ((attrs.edgeType as string) === "semantic") {
        link.semantic = Math.max(link.semantic ?? 0, weight)
      } else {
        const pairCount = (attrs.pairCount as number) ?? 0
        if (pairCount > 0) link.shared = Math.max(link.shared ?? 0, pairCount)
      }
      // Rank semantic-linked pairs first (similarity is the stronger relevance
      // signal), breaking ties by shared-memory count.
      link.score = (link.semantic ?? 0) * 1000 + (link.shared ?? 0)
    })
    return [...best.values()].sort((a, b) => b.score - a.score).slice(0, 12)
  })

  // Hand off to the full Subjects tab (deep detail, edit, linked memories).
  const openFullSubject = (s: GraphNode) => {
    requestSubjectView({
      id: s.id,
      name: s.title,
      description: s.description,
      pairCount: s.pairCount,
    })
  }

  // Spotlight a topic region from the legend — drives the very same cluster
  // highlight (node fill + territory blob) as hovering the cluster on the canvas,
  // since the reducers and territory draw both read `hoveredRegion` (region rank).
  const spotlightRegion = (rank: number | undefined) => {
    if (hoveredRegion === rank) return
    hoveredRegion = rank
    sigma?.refresh()
  }

  // Clicking a region in the legend centers the camera on its representative
  // (most central) subject, so the spotlighted cluster is also framed in view.
  const focusRegion = (region: RegionSummary) => {
    if (!sigma) return
    const pos = sigma.getNodeDisplayData(region.repId)
    if (!pos) return
    sigma
      .getCamera()
      .animate(
        { x: pos.x, y: pos.y, ratio: 0.5 },
        { duration: prefersReducedMotion() ? 0 : 400 }
      )
  }

  return (
    <div class="memory-map flex h-full min-h-0 flex-col">
      {/* Toolbar */}
      <div class="memory-view-toolbar flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-2">
        <label class="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border px-3 focus-within:ring-2 focus-within:ring-ring">
          <Search
            class="h-4 w-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
            placeholder={t(msg("Find a subject"))}
            aria-label={t(msg("Find a memory subject"))}
            class="h-11 w-full min-w-0 bg-transparent text-base text-foreground outline-none sm:text-sm"
          />
        </label>
        <div
          class="flex shrink-0 rounded-lg border border-border p-0.5"
          role="group"
          aria-label={t(msg("Memory view"))}
        >
          <button
            type="button"
            ref={(element) => {
              listViewButton = element
            }}
            aria-pressed={viewMode() === "list" ? "true" : "false"}
            aria-label={t(msg("List view"))}
            onClick={() => setViewMode("list")}
            class="flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted aria-pressed:bg-muted aria-pressed:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <List class="h-4 w-4" />
          </button>
          <button
            type="button"
            ref={(element) => {
              mapViewButton = element
            }}
            aria-pressed={viewMode() === "map" ? "true" : "false"}
            aria-label={t(msg("Map view"))}
            onClick={() => setViewMode("map")}
            class="flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted aria-pressed:bg-muted aria-pressed:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Network class="h-4 w-4" />
          </button>
        </div>
        <Show when={(graphData()?.nodes.length ?? 0) > 0}>
          <span class="hidden items-center gap-2 whitespace-nowrap text-xs text-muted-foreground md:flex">
            <span>
              <Show
                when={graphData()?.hasMoreSubjects}
                fallback={
                  <>
                    <Plural
                      n={graphData()!.nodes.length}
                      one="1 subject"
                      other="{n} subjects"
                    />
                    {" · "}
                    <Plural
                      n={renderedEdgeCount()}
                      one="1 link"
                      other="{n} links"
                    />
                  </>
                }
              >
                <T>
                  Showing top <Var>{graphData()!.nodes.length}</Var> subjects
                </T>
              </Show>
            </span>
            <Show when={pendingNodeCount() > 0}>
              <span
                class="flex items-center gap-1 rounded-full bg-sky-500/10 px-1.5 py-0.5 font-medium text-sky-600 dark:text-sky-400"
                title={t(
                  msg(
                    "Subjects whose connections are still being built into your atlas"
                  )
                )}
              >
                <span
                  class="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500"
                  aria-hidden="true"
                />
                <T>
                  <Var>{pendingNodeCount()}</Var> ingesting
                </T>
              </span>
            </Show>
          </span>
        </Show>
      </div>
      <Show when={offMapMatches().length > 0}>
        <div
          class="shrink-0 border-b border-border bg-background px-3 py-2"
          data-testid="memory-map-off-map-matches"
        >
          <p class="mb-1.5 text-xs text-muted-foreground">
            {t(msg("More matches not shown on the map"))}
          </p>
          <ul class="m-0 flex list-none flex-wrap gap-2 p-0">
            <For each={offMapMatches()}>
              {(node) => (
                <li>
                  <button
                    type="button"
                    onClick={(event) =>
                      openSubjectFromList(node, event.currentTarget)
                    }
                    aria-pressed={selected()?.id === node.id ? "true" : "false"}
                    class="min-h-11 rounded-full border border-border px-3 text-sm text-foreground hover:bg-muted aria-pressed:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-8"
                  >
                    {node.title}
                  </button>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>

      <div class="relative min-h-0 flex-1">
        <Switch>
          <Match when={data.state === "pending"}>
            <div class="flex h-full items-center justify-center text-muted-foreground">
              <Loader2 class="h-5 w-5 animate-spin" />
            </div>
          </Match>

          <Match when={data.error}>
            <div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
              <T>Couldn't load your memory atlas.</T>
              <button
                type="button"
                onClick={() => void refetch()}
                class="rounded-md border border-border px-3 py-1.5 text-foreground hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
              >
                <T>Try again</T>
              </button>
            </div>
          </Match>

          <Match
            when={memoryCount.loading && (graphData()?.nodes.length ?? 0) === 0}
          >
            <div class="flex h-full items-center justify-center text-muted-foreground">
              <Loader2 class="h-5 w-5 animate-spin" />
            </div>
          </Match>

          <Match when={(graphData()?.nodes.length ?? 0) === 0}>
            <div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <Network class="h-10 w-10 text-primary/60" />
              <p class="max-w-sm text-sm text-muted-foreground">
                <Show
                  when={memoryCount.count > 0}
                  fallback={
                    <T>
                      Your memory atlas is empty for now. As you chat with Ditto
                      or import memories, subjects and their connections will
                      appear here.
                    </T>
                  }
                >
                  <T>
                    Your memories are saved. Their topics will appear here when
                    they are ready. This view checks for updates automatically.
                  </T>
                </Show>
              </p>
            </div>
          </Match>

          <Match when={usesCompactGraph() && viewMode() === "map"}>
            <section class="memory-seed-map" aria-label="Memory graph subjects">
              <div class="memory-seed-copy">
                <span aria-hidden="true">
                  <BrandIcon name="graph" />
                </span>
                <h2>
                  {renderedEdgeCount() > 0
                    ? `${graphData()!.nodes.length} subjects · ${renderedEdgeCount()} connections`
                    : `${graphData()!.nodes.length} ${
                        graphData()!.nodes.length === 1 ? "subject" : "subjects"
                      } ready to connect`}
                </h2>
                <p>
                  {renderedEdgeCount() > 0
                    ? "Your graph is small but active. Open a subject to inspect the memories behind it."
                    : "Ditto has saved these subjects. Connections appear here as shared context builds across your memories."}
                </p>
              </div>
              <div
                class={[
                  "memory-seed-nodes",
                  {
                    "is-connected-pair":
                      graphData()!.nodes.length === 2 &&
                      renderedEdgeCount() > 0,
                  },
                ]}
                role="group"
                aria-label="Memory graph subjects"
              >
                <For each={filteredNodes()}>
                  {(node) => (
                    <button
                      type="button"
                      class="memory-seed-node"
                      onClick={() => openFullSubject(node)}
                      aria-label={`Open memory subject: ${node.title}`}
                    >
                      <span class="memory-seed-dot" aria-hidden="true" />
                      <span>
                        <strong>{node.title}</strong>
                        <small>
                          {node.pairCount}{" "}
                          {node.pairCount === 1 ? "memory" : "memories"}
                        </small>
                      </span>
                      <BrandIcon name="forward" />
                    </button>
                  )}
                </For>
              </div>
            </section>
          </Match>

          {/* Graph view */}
          <Match
            when={
              (graphData()?.nodes.length ?? 0) > 0 &&
              (!usesCompactGraph() || viewMode() === "list")
            }
          >
            <div class="memory-map-stage relative flex h-full">
              <Show when={viewMode() === "list"}>
                <div class="native-bottom-reachability-scroll min-w-0 flex-1 overflow-y-auto px-3 py-2">
                  <Show
                    when={filteredNodes().length > 0}
                    fallback={
                      <div class="flex flex-col items-center gap-3 px-4 py-10 text-center">
                        <p class="text-sm text-muted-foreground">
                          {t(msg("No matching subjects"))}
                        </p>
                        <button
                          type="button"
                          onClick={() => setQuery("")}
                          class="min-h-11 rounded-lg border border-border px-4 text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {t(msg("Clear search"))}
                        </button>
                      </div>
                    }
                  >
                    <ul
                      class="m-0 list-none p-0"
                      aria-label={t(msg("Memory subjects"))}
                    >
                      <For each={filteredNodes()}>
                        {(node) => (
                          <li class="border-b border-border/60 last:border-b-0">
                            <button
                              type="button"
                              onClick={(event) =>
                                openSubjectFromList(node, event.currentTarget)
                              }
                              aria-pressed={
                                selected()?.id === node.id ? "true" : "false"
                              }
                              class="flex min-h-16 w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-muted aria-pressed:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <span class="min-w-0 flex-1">
                                <strong class="block break-words text-sm font-medium text-foreground">
                                  {node.title}
                                </strong>
                                <span class="mt-1 block text-xs text-muted-foreground">
                                  <Plural
                                    n={node.pairCount}
                                    one="1 memory"
                                    other="{n} memories"
                                  />
                                </span>
                              </span>
                              <ArrowRight
                                class="h-4 w-4 shrink-0 text-muted-foreground"
                                aria-hidden="true"
                              />
                            </button>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </div>
              </Show>
              <div
                class="memory-canvas-stage relative h-full min-w-0 flex-1"
                style={{ display: viewMode() === "map" ? undefined : "none" }}
              >
                {/* Cluster blob-net overlay. Sits behind the Sigma canvas (both
                    are positioned, so DOM order decides z): the translucent
                    territory fills show through Sigma's transparent canvas, with
                    the node dots + edges drawn on top. */}
                <canvas
                  ref={setOverlayEl}
                  aria-hidden="true"
                  class="pointer-events-none absolute inset-0 h-full w-full"
                />
                <div
                  ref={setContainerEl}
                  role="application"
                  aria-label={t(
                    msg(
                      "Interactive memory graph grouped into topic regions. The most-connected subjects show first; zoom in to reveal more. Use List view for an accessible, keyboard-navigable list."
                    )
                  )}
                  class="relative h-full w-full"
                />
                {/* Floating region names (cluster labels), tracking the camera.
                    Hidden while focused on a subject or searching, to cut noise. */}
                <Show when={!selected() && !query().trim()}>
                  <div
                    aria-hidden="true"
                    class="pointer-events-none absolute inset-0 overflow-hidden"
                  >
                    <For each={regionLabels()}>
                      {(r) => (
                        <span
                          class={cn(
                            "absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-border/50 bg-background/80 px-2.5 py-1 text-sm tracking-wide shadow-md backdrop-blur-sm",
                            // Loose / emerging regions read softer: lighter weight,
                            // italic, and slightly transparent.
                            r.tentative
                              ? "font-medium italic opacity-70"
                              : "font-bold"
                          )}
                          style={{
                            left: `${r.x}px`,
                            top: `${r.y}px`,
                            color: r.color,
                          }}
                          title={
                            r.tentative ? t(msg("Emerging topic")) : undefined
                          }
                        >
                          {r.label}
                        </span>
                      )}
                    </For>
                  </div>
                </Show>
                {/* Top-left controls: edge filter + layout toggle */}
                <div
                  data-map-overlay="top"
                  class="memory-map-controls absolute left-3 top-3 flex flex-col gap-1.5"
                >
                  <div
                    role="group"
                    aria-label={t(msg("Filter connections"))}
                    class="flex items-center gap-0.5 rounded-md border border-border bg-background/90 p-0.5 text-xs shadow-sm backdrop-blur"
                  >
                    <For each={EDGE_FILTERS}>
                      {(f) => (
                        <button
                          type="button"
                          onClick={() => setEdgeFilter(f.id)}
                          aria-pressed={
                            edgeFilter() === f.id ? "true" : "false"
                          }
                          title={
                            f.id === "semantic"
                              ? t(
                                  msg(
                                    "Links between subjects with similar meaning"
                                  )
                                )
                              : f.id === "cooccur"
                                ? t(
                                    msg(
                                      "Links between subjects that share memories"
                                    )
                                  )
                                : t(msg("Show all connections"))
                          }
                          class={cn(
                            "flex min-h-11 items-center justify-center rounded px-3 py-1 transition-colors",
                            edgeFilter() === f.id
                              ? "bg-muted text-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {t(f.label)}
                        </button>
                      )}
                    </For>
                  </div>
                  <div
                    role="group"
                    aria-label={t(msg("Layout"))}
                    class="flex items-center gap-0.5 rounded-md border border-border bg-background/90 p-0.5 text-xs shadow-sm backdrop-blur"
                  >
                    <button
                      type="button"
                      onClick={() => setLayoutMode("radial")}
                      aria-pressed={
                        layoutMode() === "radial" ? "true" : "false"
                      }
                      title={t(
                        msg("Clustered layout, grouped by topic region")
                      )}
                      class={cn(
                        "memory-layout-option",
                        "flex min-h-11 items-center gap-1 rounded px-3 py-1 transition-colors",
                        layoutMode() === "radial"
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <Orbit class="h-3 w-3" />
                      <span>
                        <T>Clustered</T>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayoutMode("force")}
                      aria-pressed={layoutMode() === "force" ? "true" : "false"}
                      title={t(msg("Organic (force-directed) layout"))}
                      class={cn(
                        "memory-layout-option",
                        "flex min-h-11 items-center gap-1 rounded px-3 py-1 transition-colors",
                        layoutMode() === "force"
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <Workflow class="h-3 w-3" />
                      <span>
                        <T>Organic</T>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setLayoutMode((current) =>
                          current === "radial" ? "force" : "radial"
                        )
                      }
                      aria-label={
                        layoutMode() === "radial"
                          ? t(msg("Switch to organic layout"))
                          : t(msg("Switch to clustered layout"))
                      }
                      title={
                        layoutMode() === "radial"
                          ? t(msg("Switch to organic layout"))
                          : t(msg("Switch to clustered layout"))
                      }
                      class="memory-layout-cycle min-h-11 items-center justify-center gap-1.5 rounded px-2 text-foreground transition-colors hover:bg-muted"
                    >
                      <Show
                        when={layoutMode() === "radial"}
                        fallback={<Workflow class="h-3.5 w-3.5" />}
                      >
                        <Orbit class="h-3.5 w-3.5" />
                      </Show>
                      <span>
                        {layoutMode() === "radial"
                          ? t(msg("Clustered"))
                          : t(msg("Organic"))}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Top-right: progressive level-of-detail hint */}
                <Show when={progressiveOn() && !query().trim()}>
                  <div
                    aria-live="polite"
                    data-map-overlay="top"
                    class="pointer-events-none absolute right-3 top-3 rounded-md border border-border bg-background/90 px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur"
                  >
                    <T>
                      Showing top <Var>{visibleNodes().toLocaleString()}</Var>{" "}
                      of <Var>{graphData()!.nodes.length.toLocaleString()}</Var>{" "}
                      · zoom in for more
                    </T>
                  </div>
                </Show>

                {/* Collapsible legend. The wrapper is click-through except for
                    its interactive controls. */}
                <div
                  data-map-overlay="bottom"
                  class="memory-map-legend pointer-events-none absolute bottom-3 left-3 flex flex-col items-start gap-1.5"
                >
                  <button
                    type="button"
                    onClick={() => setLegendOpen((v) => !v)}
                    aria-expanded={legendOpen() ? "true" : "false"}
                    aria-controls="memory-map-legend"
                    class="pointer-events-auto flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-background/90 px-2.5 py-1 text-[11px] font-medium text-muted-foreground shadow-sm backdrop-blur transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                  >
                    <Info class="h-3.5 w-3.5" aria-hidden="true" />
                    <T>Legend</T>
                    <ChevronDown
                      class={cn(
                        "h-3.5 w-3.5 transition-transform duration-200 ease-out",
                        legendOpen() && "rotate-180"
                      )}
                      aria-hidden="true"
                    />
                  </button>

                  <div
                    id="memory-map-legend"
                    class={cn(
                      "flex-col gap-1 rounded-md border border-border bg-background/80 px-2.5 py-1.5 text-[10px] text-muted-foreground shadow-sm backdrop-blur",
                      legendOpen() ? "flex" : "hidden"
                    )}
                  >
                    <div class="flex items-center gap-1.5">
                      <span class="inline-block h-2.5 w-2.5 rounded-full bg-primary/70 ring-2 ring-amber-400" />
                      <T>Key subject</T>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <span
                        class="inline-block h-[2px] w-4 rounded"
                        style={{ "background-color": SEMANTIC_SWATCH }}
                      />
                      <T>Similar meaning</T>{" "}
                      <span class="opacity-70">
                        <T>(on select)</T>
                      </span>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <span
                        class="inline-block h-[2px] w-4 rounded"
                        style={{ "background-color": COOCCUR_SWATCH }}
                      />
                      <T>Shared memories</T>{" "}
                      <span class="opacity-70">
                        <T>(on select)</T>
                      </span>
                    </div>
                    <Show
                      when={(graphModel()?.regions.length ?? 0) > 0}
                      fallback={
                        <div class="flex items-center gap-1.5">
                          <span class="inline-block h-2 w-2 rounded-full bg-muted-foreground/70" />
                          <T>Color = topic region · size = connections</T>
                        </div>
                      }
                    >
                      <ul class="pointer-events-auto mt-0.5 flex max-h-[40vh] max-w-[200px] flex-col gap-0.5 overflow-y-auto border-t border-border/60 pt-1">
                        <li class="text-[9px] font-semibold uppercase tracking-wide opacity-70">
                          <T>Topic regions · size = connections</T>
                        </li>
                        <For each={graphModel()!.regions}>
                          {(r) => (
                            <li>
                              <button
                                type="button"
                                onMouseEnter={() => spotlightRegion(r.rank)}
                                onMouseLeave={() => spotlightRegion(undefined)}
                                onFocus={() => spotlightRegion(r.rank)}
                                onBlur={() => spotlightRegion(undefined)}
                                onClick={() => focusRegion(r)}
                                title={t(
                                  msg("Highlight the “{{label}}” cluster"),
                                  { label: r.label }
                                )}
                                class="pointer-events-auto flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left transition-colors hover:bg-muted focus:outline-none focus:ring-1 focus:ring-primary/40"
                              >
                                <span
                                  class="inline-block h-2 w-2 shrink-0 rounded-full"
                                  style={{ "background-color": r.color }}
                                  aria-hidden="true"
                                />
                                <span class="truncate">{r.label}</span>
                              </button>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                  </div>
                </div>

                {/* Bottom-right: zoom controls */}
                <div class="memory-map-zoom absolute bottom-3 right-3 flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => zoom("in")}
                    aria-label={t(msg("Zoom in"))}
                    class="flex h-11 w-11 items-center justify-center rounded-md border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground"
                  >
                    <Plus class="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => zoom("out")}
                    aria-label={t(msg("Zoom out"))}
                    class="flex h-11 w-11 items-center justify-center rounded-md border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground"
                  >
                    <Minus class="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => zoom("reset")}
                    aria-label={t(msg("Reset view"))}
                    class="flex h-11 w-11 items-center justify-center rounded-md border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground"
                  >
                    <Maximize2 class="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Reading panel: subject name + description in place, with a
                  hop list and a link to the full Subjects tab. */}
              <Show when={selected()}>
                {(s) => (
                  <aside
                    ref={(element) => {
                      subjectPanel = element
                    }}
                    aria-label={t(msg("Subject details"))}
                    tabindex="-1"
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault()
                        closeSubject()
                      }
                    }}
                    class="memory-subject-panel flex w-[260px] shrink-0 flex-col border-l border-border bg-background sm:w-[300px]"
                  >
                    <div class="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
                      <div class="flex min-w-0 items-start gap-2">
                        <span
                          class="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{
                            "background-color": nodeColorOf(s().id, s().title),
                          }}
                        />
                        <div class="min-w-0">
                          <h3 class="break-words text-sm font-semibold leading-snug text-foreground">
                            {s().title}
                          </h3>
                          <p class="mt-0.5 text-xs text-muted-foreground">
                            <Plural
                              n={s().pairCount}
                              one="1 memory"
                              other="{n} memories"
                            />
                            <Show when={s().isKey}>
                              {" · "}
                              <T>key subject</T>
                            </Show>
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={closeSubject}
                        aria-label={t(msg("Close details"))}
                        class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                      >
                        <X class="h-4 w-4" />
                      </button>
                    </div>

                    <div class="native-bottom-reachability-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
                      <Show
                        when={displaySubjectDescription(s().description)}
                        fallback={
                          <p class="text-sm italic text-muted-foreground">
                            <T>No description yet.</T>
                          </p>
                        }
                      >
                        <p class="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
                          {displaySubjectDescription(s().description)}
                        </p>
                      </Show>

                      <Show when={selectedNeighbors().length > 0}>
                        <div class="mt-4">
                          <h4 class="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                            <T>Connected</T>
                          </h4>
                          <p class="mb-2 text-[11px] leading-snug text-muted-foreground">
                            <T>
                              Relevance is each link's strength — semantic
                              similarity (how close two subjects' meanings are),
                              or shared memories (how often they're tagged
                              together). Higher means more related.
                            </T>
                          </p>
                          <ul class="flex flex-col gap-0.5">
                            <For each={selectedNeighbors()}>
                              {(link) => (
                                <li>
                                  <button
                                    type="button"
                                    onClick={() => setSelected(link.node)}
                                    class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
                                  >
                                    <span
                                      class="h-2 w-2 shrink-0 rounded-full"
                                      style={{
                                        "background-color": nodeColorOf(
                                          link.node.id,
                                          link.node.title
                                        ),
                                      }}
                                    />
                                    <span class="min-w-0 flex-1 truncate text-foreground">
                                      {link.node.title}
                                    </span>
                                    <span class="flex shrink-0 items-center gap-1">
                                      <Show when={link.semantic != null}>
                                        <span
                                          class="rounded bg-muted px-1 py-0.5 text-[10px] tabular-nums"
                                          style={{ color: SEMANTIC_SWATCH }}
                                          title={t(msg("Semantic similarity"))}
                                        >
                                          {Math.round(link.semantic! * 100)}%
                                        </span>
                                      </Show>
                                      <Show when={link.shared}>
                                        <span
                                          class="rounded bg-muted px-1 py-0.5 text-[10px] tabular-nums"
                                          style={{ color: COOCCUR_SWATCH }}
                                          title={t(msg("Shared memories"))}
                                        >
                                          <T>
                                            <Var>{link.shared}</Var> shared
                                          </T>
                                        </span>
                                      </Show>
                                    </span>
                                  </button>
                                </li>
                              )}
                            </For>
                          </ul>
                        </div>
                      </Show>
                    </div>

                    <div class="border-t border-border p-3">
                      <button
                        type="button"
                        onClick={() => openFullSubject(s())}
                        class="flex w-full items-center justify-center gap-1.5 rounded-md bg-muted px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted/80 focus:outline-none focus:ring-2 focus:ring-primary/35"
                      >
                        <T>View full subject</T>
                        <ArrowRight class="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </aside>
                )}
              </Show>
            </div>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

export default MemoryMapView
