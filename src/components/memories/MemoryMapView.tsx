import {
  type Component,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import Graph from "graphology"
import Sigma from "sigma"
import forceAtlas2 from "graphology-layout-forceatlas2"
import noverlap from "graphology-layout-noverlap"
import { NodeBorderProgram } from "@sigma/node-border"
import EdgeCurveProgram, {
  DEFAULT_EDGE_CURVATURE,
  indexParallelEdgesIndex,
} from "@sigma/edge-curve"
import {
  ArrowRight,
  CalendarRange,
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
import { getKGGraph, type GraphNode, type KGGraph } from "@/api/kg"
import { setActiveSubject, setMemoriesTab } from "@/hooks/useHomeScreen"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"
import {
  colorForName,
  isDarkColor,
  REGION_PALETTE_SIZE,
  variedRegionColor,
} from "./map/colors"
import {
  assignCommunities,
  assignPendingCommunity,
  groupByCommunity,
  rankRegions,
} from "./map/clustering"
import { assignRadialByCluster } from "./map/radialLayout"
import { assignTimeline, type TimelineScale } from "./map/timelineLayout"

type LayoutMode = "force" | "radial" | "timeline"
type EdgeFilter = "all" | "semantic" | "cooccur"

const EDGE_FILTERS: { id: EdgeFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "semantic", label: "Similar" },
  { id: "cooccur", label: "Shared" },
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
// Cap on how many topic regions we color; matches the colorblind-safe palette so
// colors never wrap into near-duplicates. The long tail renders neutral so named
// regions read as foreground and the canvas stays calm.
const MAX_REGIONS = REGION_PALETTE_SIZE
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

const DAY_MS = 86_400_000
// Evenly spaced axis ticks across the time domain, labeled at a granularity that
// suits the span (year-only for multi-year ranges, month+year otherwise).
function timelineTicks(
  t0: number,
  t1: number,
  n = 6
): { t: number; label: string }[] {
  if (!(t1 > t0)) return []
  const spanDays = (t1 - t0) / DAY_MS
  const fmt = new Intl.DateTimeFormat(
    undefined,
    spanDays > 730 ? { year: "numeric" } : { month: "short", year: "numeric" }
  )
  const ticks: { t: number; label: string }[] = []
  for (let i = 0; i < n; i++) {
    const t = t0 + ((t1 - t0) * i) / (n - 1)
    ticks.push({ t, label: fmt.format(new Date(t)) })
  }
  return ticks
}

interface GraphModel {
  graph: Graph
  groups: Map<number, string[]>
  count: number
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

const MemoryMapView: Component = () => {
  const [data] = createResource<KGGraph>(() =>
    getKGGraph({ limit: 2000, maxEdges: 8000, minWeight: 0.02 }).then((res) => {
      if (res.err) throw res.err
      return res.ok ?? { nodes: [], edges: [] }
    })
  )
  const [layoutMode, setLayoutMode] = createSignal<LayoutMode>("radial")
  const [query, setQuery] = createSignal("")
  const [edgeFilter, setEdgeFilter] = createSignal<EdgeFilter>("all")
  const [containerEl, setContainerEl] = createSignal<HTMLDivElement>()
  // Canvas painted over the Sigma layers in timeline mode: the time axis and
  // each subject's firstSeen→lastSeen whisker.
  const [timelineCanvasEl, setTimelineCanvasEl] =
    createSignal<HTMLCanvasElement>()
  const [progressiveOn, setProgressiveOn] = createSignal(false)
  const [visibleNodes, setVisibleNodes] = createSignal(0)
  // The subject shown in the reading panel (right rail). Clicking a node opens
  // it in place rather than navigating away from the map.
  const [selected, setSelected] = createSignal<GraphNode | null>(null)
  const prefersReducedMotion = useReducedMotion()

  let sigma: Sigma | undefined
  let hoveredNode: string | undefined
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
  // Time domain → graph-x mapping for the active timeline layout (null in other
  // layouts, or when no subject has a usable timestamp). Read by the canvas
  // overlay to place the axis + whiskers; persists across Sigma re-mounts.
  let timelineScale: TimelineScale | null = null

  const destroySigma = () => {
    sigma?.kill()
    sigma = undefined
  }
  onCleanup(destroySigma)

  // Single source of truth for the clustered graph: built once per data change.
  const graphModel = createMemo<GraphModel | null>(() => {
    const payload = data()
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
        // Memory time span (ms) for the timeline layout; NaN when undated.
        tFirst: n.firstSeen ? Date.parse(n.firstSeen) : NaN,
        tLast: n.lastSeen ? Date.parse(n.lastSeen) : NaN,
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

    // Detect topic regions and paint nodes by region (or neutral for the tail).
    // rankRegions is called for its side effect: tagging each node with its
    // region rank + color, which drives the node fill below.
    assignCommunities(graph)
    // Pending subjects (edges not built yet) have no links, so Louvain would
    // scatter them into the unclustered blob; pull them into one dedicated
    // holding cluster so the layout parks them apart from the topic regions.
    assignPendingCommunity(graph)
    const groups = groupByCommunity(graph)
    rankRegions(graph, groups, MAX_REGIONS, (id) =>
      String(graph.getNodeAttribute(id, "label") ?? "")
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

    // A fresh model means the cached layout is stale.
    laidOutGraph = undefined
    return { graph, groups, count }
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

    const dense = count > 400
    const huge = count > 900

    // Lay out only if this (graph, layout) hasn't been computed yet.
    if (laidOutGraph !== graph || laidOutMode !== mode) {
      if (mode === "radial") {
        assignRadialByCluster(graph, groups)
      } else if (mode === "timeline") {
        timelineScale = assignTimeline(graph, groups)
        // No dated subjects → fall back to clustered so the view isn't blank.
        if (!timelineScale) assignRadialByCluster(graph, groups)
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
      labelDensity: huge ? 0.12 : dense ? 0.2 : 0.35,
      labelGridCellSize: 200,
      labelRenderedSizeThreshold: huge ? 16 : dense ? 13 : 10,
      labelColor: { color: labelColor },
      labelWeight: "600",
      defaultNodeColor: DEFAULT_NODE_COLOR,
      minEdgeThickness: 0.4,
      // Skip drawing edges during pan/zoom so interaction stays smooth on large
      // maps (1000+ subjects) — they snap back as soon as the camera settles.
      hideEdgesOnMove: true,
      minCameraRatio: 0.08,
      maxCameraRatio: 4,
      defaultDrawNodeLabel: (context, d, settings) => {
        if (!d.label) return
        const fontSize = Math.max(13, Math.min(26, d.size * 0.66))
        context.font = `${settings.labelWeight} ${fontSize}px ${settings.labelFont}`
        const x = d.x + d.size + 4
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

    // --- Timeline axis + whiskers (canvas over the Sigma layers) --------------
    // Draws each visible, dated subject's firstSeen→lastSeen span and a bottom
    // time axis, kept in sync with the camera. LOD-gated like the nodes so a
    // dense corpus doesn't paint thousands of bars at rest.
    const drawTimeline = () => {
      const canvas = timelineCanvasEl()
      if (!canvas || !sigma || !timelineScale) return
      const ctx = canvas.getContext("2d")
      if (!ctx) return
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (w === 0 || h === 0) return
      const dpr = window.devicePixelRatio || 1
      if (
        canvas.width !== Math.round(w * dpr) ||
        canvas.height !== Math.round(h * dpr)
      ) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)

      // Whiskers for visible, dated subjects.
      ctx.lineCap = "round"
      graph.forEachNode((node, attrs) => {
        if (attrs.dated !== true) return
        if (progressiveActive && rankOf(node) >= visibleCount) return
        const ny = attrs.y as number
        const p1 = sigma!.graphToViewport({ x: attrs.gxFirst as number, y: ny })
        const p2 = sigma!.graphToViewport({ x: attrs.gxLast as number, y: ny })
        if (p1.y < -24 || p1.y > h + 24) return
        if ((p1.x < -24 && p2.x < -24) || (p1.x > w + 24 && p2.x > w + 24))
          return
        const emphasized = node === hoveredNode || node === selectedNodeId
        ctx.strokeStyle = emphasized ? hiColorOf(node) : (attrs.color as string)
        ctx.globalAlpha = emphasized ? 0.95 : 0.4
        ctx.lineWidth = emphasized ? 3 : 1.5
        ctx.beginPath()
        ctx.moveTo(p1.x, p1.y)
        ctx.lineTo(p2.x, p2.y)
        ctx.stroke()
      })
      ctx.globalAlpha = 1

      // Bottom time axis: a fixed screen-space ruler whose tick x-positions
      // track the data through the camera transform.
      const ts = timelineScale
      const axisY = h - 22
      const scaleGX = (t: number) =>
        ts.x0 + ((t - ts.t0) / (ts.t1 - ts.t0)) * (ts.x1 - ts.x0)
      ctx.strokeStyle = "rgba(148,163,184,0.3)"
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, axisY)
      ctx.lineTo(w, axisY)
      ctx.stroke()
      ctx.font = "600 11px ui-sans-serif, system-ui, sans-serif"
      ctx.textAlign = "center"
      ctx.textBaseline = "top"
      ctx.lineJoin = "round"
      for (const tk of timelineTicks(ts.t0, ts.t1)) {
        const sx = sigma!.graphToViewport({ x: scaleGX(tk.t), y: 0 }).x
        if (sx < 8 || sx > w - 8) continue
        ctx.strokeStyle = "rgba(148,163,184,0.45)"
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(sx, axisY - 4)
        ctx.lineTo(sx, axisY + 4)
        ctx.stroke()
        ctx.lineWidth = 3
        ctx.strokeStyle = haloColor
        ctx.strokeText(tk.label, sx, axisY + 6)
        ctx.fillStyle = labelColor
        ctx.fillText(tk.label, sx, axisY + 6)
      }
    }
    if (mode === "timeline") sigma.on("afterRender", drawTimeline)

    const matchesSearch = (node: string) =>
      !searchTerm ||
      String(graph.getNodeAttribute(node, "label") ?? "")
        .toLowerCase()
        .includes(searchTerm)

    sigma.setSetting("nodeReducer", (node, attrs) => {
      const res = { ...attrs }
      const hiddenByZoom = progressiveActive && rankOf(node) >= visibleCount
      // Timeline: undated subjects sit in the left gutter; recede them so the
      // dated timeline reads as the foreground.
      if (mode === "timeline" && attrs.dated === false) res.color = dimNodeColor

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
      if (hiddenByZoom) res.hidden = true
      return res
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
      // Resting view (no hover/selection/search): draw only each subject's
      // strongest few links so the default isn't a wall of crossings. Picking a
      // single edge type counts as an explicit "reveal that type".
      if (
        edgeFilterValue === "all" &&
        !graph.getEdgeAttribute(edge, "restingVisible")
      ) {
        res.hidden = true
        return res
      }
      return res
    })

    sigma.on("clickNode", ({ node }) => {
      const subject = data()?.nodes.find((n) => n.id === node)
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
    sigma.on("clickStage", () => {
      if (query()) setQuery("")
      if (selected()) setSelected(null)
    })
  }

  // (Re)mount the Sigma graph whenever data, container, or layout changes.
  createEffect(() => {
    const el = containerEl()
    const model = graphModel()
    const mode = layoutMode()
    if (!el || !model) return
    requestAnimationFrame(() => {
      if (containerEl() === el) mountGraph(el, model, mode)
    })
  })

  const zoom = (dir: "in" | "out" | "reset") => {
    const camera = sigma?.getCamera()
    if (!camera) return
    if (dir === "in") camera.animatedZoom(1.5)
    else if (dir === "out") camera.animatedUnzoom(1.5)
    else camera.animatedReset({ duration: prefersReducedMotion() ? 0 : 300 })
  }

  const filteredNodes = createMemo(() => {
    const payload = data()
    if (!payload) return [] as GraphNode[]
    const q = query().trim().toLowerCase()
    return payload.nodes
      .filter((n) => !q || n.title.toLowerCase().includes(q))
      .sort((a, b) => b.pairCount - a.pairCount)
  })

  const renderedEdgeCount = createMemo(() => {
    const payload = data()
    if (!payload) return 0
    return payload.edges.filter((e) => !isWeakSemanticEdge(e)).length
  })

  // Subjects present in the graph but still ingesting (edges not built yet).
  const pendingNodeCount = createMemo(
    () => data()?.nodes.filter((n) => n.pending).length ?? 0
  )

  // Live search → refresh reducers.
  createEffect(() => {
    searchTerm = query().trim().toLowerCase()
    sigma?.refresh()
  })
  // Live edge-type filter.
  createEffect(() => {
    edgeFilterValue = edgeFilter()
    sigma?.refresh()
  })
  // Open subject → refresh the spotlight, and bring the node into view ONLY when
  // it isn't already comfortably on screen. Clicking a visible node must not move
  // the camera (it used to always animate, starting from wherever the last
  // auto-center left it — a jump). Deferred a frame so the panel has opened and
  // the canvas resized before we measure.
  createEffect(() => {
    const sel = selected()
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
    const payload = data()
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
    setActiveSubject({
      id: s.id,
      name: s.title,
      description: s.description,
      pairCount: s.pairCount,
    })
    setMemoriesTab("subjects")
  }

  const focusTopMatch = () => {
    const top = filteredNodes()[0]
    if (!sigma || !top) return
    const pos = sigma.getNodeDisplayData(top.id)
    if (!pos) return
    sigma
      .getCamera()
      .animate(
        { x: pos.x, y: pos.y, ratio: 0.45 },
        { duration: prefersReducedMotion() ? 0 : 400 }
      )
  }

  return (
    <div class="flex h-full min-h-0 flex-col">
      {/* Toolbar */}
      <div class="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <div class="relative max-w-xs flex-1">
          <Search class="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") focusTopMatch()
            }}
            placeholder="Search subjects…"
            aria-label="Search subjects"
            class="h-8 w-full rounded-md border border-border bg-background pl-7 pr-16 text-sm focus:outline-none focus:ring-2 focus:ring-primary/35"
          />
          <Show when={query().trim()}>
            <span class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
              {filteredNodes().length}{" "}
              {filteredNodes().length === 1 ? "match" : "matches"}
            </span>
          </Show>
        </div>
        <div class="flex-1" />
        <Show when={(data()?.nodes.length ?? 0) > 0}>
          <span class="hidden items-center gap-2 whitespace-nowrap text-xs text-muted-foreground md:flex">
            <span>
              {data()!.nodes.length} subjects · {renderedEdgeCount()} links
            </span>
            <Show when={pendingNodeCount() > 0}>
              <span
                class="flex items-center gap-1 rounded-full bg-sky-500/10 px-1.5 py-0.5 font-medium text-sky-600 dark:text-sky-400"
                title="Subjects whose connections are still being built into your atlas"
              >
                <span
                  class="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500"
                  aria-hidden="true"
                />
                {pendingNodeCount()} ingesting
              </span>
            </Show>
          </span>
        </Show>
      </div>

      <div class="relative min-h-0 flex-1">
        <Switch>
          <Match when={data.loading}>
            <div class="flex h-full items-center justify-center text-muted-foreground">
              <Loader2 class="h-5 w-5 animate-spin" />
            </div>
          </Match>

          <Match when={data.error}>
            <div class="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
              Couldn't load your memory atlas.
            </div>
          </Match>

          <Match when={(data()?.nodes.length ?? 0) === 0}>
            <div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <Network class="h-10 w-10 text-primary/60" />
              <p class="max-w-sm text-sm text-muted-foreground">
                Your memory atlas is empty for now. As you chat with Ditto or
                import memories, subjects and their connections will appear
                here.
              </p>
            </div>
          </Match>

          {/* Graph view */}
          <Match when={(data()?.nodes.length ?? 0) > 0}>
            <div class="flex h-full">
              <div class="relative h-full min-w-0 flex-1">
                <div
                  ref={setContainerEl}
                  role="application"
                  aria-label="Interactive memory graph grouped into topic regions. The most-connected subjects show first; zoom in to reveal more. Use the Subjects tab for an accessible, keyboard-navigable list."
                  class="h-full w-full"
                />
                {/* Timeline axis + span whiskers; only mounted (and drawn) in
                    timeline layout. */}
                <Show when={layoutMode() === "timeline"}>
                  <canvas
                    ref={setTimelineCanvasEl}
                    class="pointer-events-none absolute inset-0 h-full w-full"
                    aria-hidden="true"
                  />
                </Show>
                {/* Top-left controls: edge filter + layout toggle */}
                <div class="absolute left-3 top-3 flex flex-col gap-1.5">
                  <div
                    role="group"
                    aria-label="Filter connections"
                    class="flex items-center gap-0.5 rounded-md border border-border bg-background/90 p-0.5 text-xs shadow-sm backdrop-blur"
                  >
                    <For each={EDGE_FILTERS}>
                      {(f) => (
                        <button
                          type="button"
                          onClick={() => setEdgeFilter(f.id)}
                          aria-pressed={edgeFilter() === f.id}
                          title={
                            f.id === "semantic"
                              ? "Links between subjects with similar meaning"
                              : f.id === "cooccur"
                                ? "Links between subjects that share memories"
                                : "Show all connections"
                          }
                          class={cn(
                            "flex min-h-11 items-center justify-center rounded px-3 py-1 transition-colors",
                            edgeFilter() === f.id
                              ? "bg-muted text-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {f.label}
                        </button>
                      )}
                    </For>
                  </div>
                  <div
                    role="group"
                    aria-label="Layout"
                    class="flex items-center gap-0.5 rounded-md border border-border bg-background/90 p-0.5 text-xs shadow-sm backdrop-blur"
                  >
                    <button
                      type="button"
                      onClick={() => setLayoutMode("radial")}
                      aria-pressed={layoutMode() === "radial"}
                      title="Clustered layout, grouped by topic region"
                      class={cn(
                        "flex min-h-11 items-center gap-1 rounded px-3 py-1 transition-colors",
                        layoutMode() === "radial"
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <Orbit class="h-3 w-3" />
                      Clustered
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayoutMode("force")}
                      aria-pressed={layoutMode() === "force"}
                      title="Organic (force-directed) layout"
                      class={cn(
                        "flex min-h-11 items-center gap-1 rounded px-3 py-1 transition-colors",
                        layoutMode() === "force"
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <Workflow class="h-3 w-3" />
                      Organic
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayoutMode("timeline")}
                      aria-pressed={layoutMode() === "timeline"}
                      title="Timeline layout, by when memories were made"
                      class={cn(
                        "flex items-center gap-1 rounded px-2 py-1 transition-colors",
                        layoutMode() === "timeline"
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <CalendarRange class="h-3 w-3" />
                      Timeline
                    </button>
                  </div>
                </div>

                {/* Top-right: progressive level-of-detail hint */}
                <Show when={progressiveOn() && !query().trim()}>
                  <div
                    aria-live="polite"
                    class="pointer-events-none absolute right-3 top-3 rounded-md border border-border bg-background/90 px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur"
                  >
                    Showing top {visibleNodes().toLocaleString()} of{" "}
                    {data()!.nodes.length.toLocaleString()} · zoom in for more
                  </div>
                </Show>

                {/* Legend */}
                <div class="pointer-events-none absolute bottom-3 left-3 flex flex-col gap-1 rounded-md border border-border bg-background/80 px-2.5 py-1.5 text-[10px] text-muted-foreground shadow-sm backdrop-blur">
                  <div class="flex items-center gap-1.5">
                    <span class="inline-block h-2.5 w-2.5 rounded-full bg-primary/70 ring-2 ring-amber-400" />
                    Key subject
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span
                      class="inline-block h-[2px] w-4 rounded"
                      style={{ "background-color": SEMANTIC_SWATCH }}
                    />
                    Similar meaning <span class="opacity-70">(on select)</span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span
                      class="inline-block h-[2px] w-4 rounded"
                      style={{ "background-color": COOCCUR_SWATCH }}
                    />
                    Shared memories <span class="opacity-70">(on select)</span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span class="inline-block h-2 w-2 rounded-full bg-muted-foreground/70" />
                    Color = topic region · size = connections
                  </div>
                  <Show when={layoutMode() === "timeline"}>
                    <div class="flex items-center gap-1.5">
                      <span class="inline-block h-[2px] w-4 rounded bg-muted-foreground/70" />
                      Bar = active span · left → right = time
                    </div>
                  </Show>
                </div>

                {/* Bottom-right: zoom controls */}
                <div class="absolute bottom-3 right-3 flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => zoom("in")}
                    aria-label="Zoom in"
                    class="flex h-11 w-11 items-center justify-center rounded-md border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground"
                  >
                    <Plus class="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => zoom("out")}
                    aria-label="Zoom out"
                    class="flex h-11 w-11 items-center justify-center rounded-md border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground"
                  >
                    <Minus class="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => zoom("reset")}
                    aria-label="Reset view"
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
                    aria-label="Subject details"
                    tabindex="-1"
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setSelected(null)
                    }}
                    class="flex w-[260px] shrink-0 flex-col border-l border-border bg-background sm:w-[300px]"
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
                            {s().pairCount.toLocaleString()}{" "}
                            {s().pairCount === 1 ? "memory" : "memories"}
                            <Show when={s().isKey}> · key subject</Show>
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelected(null)}
                        aria-label="Close details"
                        class="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                      >
                        <X class="h-4 w-4" />
                      </button>
                    </div>

                    <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                      <Show
                        when={s().description}
                        fallback={
                          <p class="text-sm italic text-muted-foreground">
                            No description yet.
                          </p>
                        }
                      >
                        <p class="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
                          {s().description}
                        </p>
                      </Show>

                      <Show when={selectedNeighbors().length > 0}>
                        <div class="mt-4">
                          <h4 class="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                            Connected
                          </h4>
                          <p class="mb-2 text-[11px] leading-snug text-muted-foreground">
                            Relevance is each link's strength — semantic
                            similarity (how close two subjects' meanings are),
                            or shared memories (how often they're tagged
                            together). Higher means more related.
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
                                          title="Semantic similarity"
                                        >
                                          {Math.round(link.semantic! * 100)}%
                                        </span>
                                      </Show>
                                      <Show when={link.shared}>
                                        <span
                                          class="rounded bg-muted px-1 py-0.5 text-[10px] tabular-nums"
                                          style={{ color: COOCCUR_SWATCH }}
                                          title="Shared memories"
                                        >
                                          {link.shared} shared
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
                        View full subject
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
