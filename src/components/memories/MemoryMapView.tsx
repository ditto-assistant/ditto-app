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
import {
  ArrowRight,
  Grid3x3,
  Layers,
  List as ListIcon,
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
import {
  activeSubjectData,
  setActiveSubject,
  setMemoriesTab,
} from "@/hooks/useHomeScreen"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"
import {
  colorForName,
  isDarkColor,
  legibleLabelColor,
  mutedRegionColor,
} from "./map/colors"
import {
  assignCommunities,
  computeRegionShapes,
  groupByCommunity,
  rankRegions,
  type RegionShape,
  type RegionSummary,
  smoothClosedPath,
} from "./map/clustering"
import { assignRadialByCluster } from "./map/radialLayout"
import ClusterBubbleView from "./ClusterBubbleView"
import SubjectMatrixView from "./SubjectMatrixView"

type ViewMode = "graph" | "clusters" | "matrix" | "list"
type LayoutMode = "force" | "radial"
type EdgeFilter = "all" | "semantic" | "cooccur"

const EDGE_FILTERS: { id: EdgeFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "semantic", label: "Similar" },
  { id: "cooccur", label: "Shared" },
]

const DEFAULT_NODE_COLOR = "#6366f1"
const EDGE_SEMANTIC = "rgba(129,140,248,0.14)"
const EDGE_COOCCUR = "rgba(148,163,184,0.12)"
const DIM_COLOR = "rgba(148,163,184,0.18)"
const EDGE_FADED = "rgba(148,163,184,0.07)"
// Key subjects get a bright amber ring so they stand out against region colors.
const KEY_BORDER_COLOR = "#f59e0b"
// Cap on how many topic regions we color + draw hulls for; matches the curated
// palette size. The long tail renders neutral so named regions read as
// foreground and the canvas stays calm.
const MAX_REGIONS = 12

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

// Node size scales (near-linearly) with connection count (graph degree).
function nodeSize(connections: number): number {
  return Math.min(60, 5 + connections * 2.6)
}

const SVGNS = "http://www.w3.org/2000/svg"

interface GraphModel {
  graph: Graph
  groups: Map<number, string[]>
  regions: RegionSummary[]
  count: number
}

// One overlay item per drawn region: a soft blob path + a centered label, kept
// in sync with the camera on every frame.
interface OverlayItem {
  path: SVGPathElement
  text: SVGTextElement
  shape: RegionShape
}

const MemoryMapView: Component = () => {
  const [data] = createResource<KGGraph>(() =>
    getKGGraph({ limit: 2000, maxEdges: 8000, minWeight: 0.02 }).then((res) => {
      if (res.err) throw res.err
      return res.ok ?? { nodes: [], edges: [] }
    })
  )
  const [viewMode, setViewMode] = createSignal<ViewMode>("graph")
  const initialLayoutMode = (): LayoutMode => {
    if (typeof localStorage === "undefined") return "radial"
    const saved = localStorage.getItem("ditto-memories-layout-mode")
    return saved === "force" || saved === "radial" ? saved : "radial"
  }
  const [layoutMode, setLayoutMode] =
    createSignal<LayoutMode>(initialLayoutMode())

  createEffect(() => {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("ditto-memories-layout-mode", layoutMode())
    }
  })
  const [query, setQuery] = createSignal("")
  const [edgeFilter, setEdgeFilter] = createSignal<EdgeFilter>("all")
  const [clusterFocus, setClusterFocus] = createSignal<number | null>(null)
  const [containerEl, setContainerEl] = createSignal<HTMLDivElement>()
  const [overlayEl, setOverlayEl] = createSignal<SVGSVGElement>()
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
  let clusterFocusValue: number | null = null
  // Track which (graph, layout) we've already laid out, so re-mounting (e.g.
  // returning from list view) doesn't needlessly re-run the layout.
  let laidOutGraph: Graph | undefined
  let laidOutMode: LayoutMode | undefined

  const destroySigma = () => {
    sigma?.kill()
    sigma = undefined
  }
  onCleanup(destroySigma)

  // Single source of truth for the clustered graph: built once per data change,
  // shared by the graph, clusters, and matrix views so colors/regions are
  // consistent across them.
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
        // Key subjects render with the bordered program for a standout ring.
        ...(n.isKey ? { type: "border", borderColor: KEY_BORDER_COLOR } : {}),
      })
    })

    for (const e of payload.edges) {
      if (!graph.hasNode(e.src) || !graph.hasNode(e.dst)) continue
      if (isWeakSemanticEdge(e)) continue
      graph.addUndirectedEdge(e.src, e.dst, {
        size: 0.3 + e.weight * 0.9,
        color: e.type === "semantic" ? EDGE_SEMANTIC : EDGE_COOCCUR,
        edgeType: e.type,
        weight: 1 + e.weight,
        // Raw link strength used by clustering only — semantic similarity is the
        // cleaner topical signal, so co-occurrence is down-weighted. Strong links
        // drive communities; weak ones barely count (vs. the layout `weight`,
        // which keeps a +1 floor so every edge still pulls in the layout).
        clusterWeight: e.type === "semantic" ? e.weight : e.weight * 0.5,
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
    assignCommunities(graph)
    const groups = groupByCommunity(graph)
    const regions = rankRegions(graph, groups, MAX_REGIONS, (id) =>
      String(graph.getNodeAttribute(id, "label") ?? "")
    )
    // A fresh model means the cached layout is stale.
    laidOutGraph = undefined
    return { graph, groups, regions, count }
  })

  const regions = createMemo(() => graphModel()?.regions ?? [])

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
    const { graph, groups, regions: modelRegions, count } = model

    const dense = count > 400
    const huge = count > 900

    // Lay out only if this (graph, layout) hasn't been computed yet.
    if (laidOutGraph !== graph || laidOutMode !== mode) {
      if (mode === "radial") {
        assignRadialByCluster(graph, groups)
      } else if (graph.order > 0) {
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
            linLogMode: true,
            outboundAttractionDistribution: true,
            adjustSizes: true,
            edgeWeightInfluence: 1,
            // Lower gravity + higher repulsion spreads the topic regions apart
            // so they read as separate islands instead of one packed blob.
            gravity: 0.35,
            scalingRatio: 12,
            slowDown: 2,
            barnesHutOptimize: graph.order > 200,
          },
        })
        if (!huge) {
          // Push overlapping nodes apart so labels have room to breathe.
          noverlap.assign(graph, {
            maxIterations: 120,
            settings: { margin: 7, ratio: 1, expansion: 1.1, gridSize: 20 },
          })
        }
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
    const labelColorCache = new Map<string, string>()
    const labelColorFor = (dotHex: string): string => {
      let c = labelColorCache.get(dotHex)
      if (!c) {
        c = legibleLabelColor(dotHex, darkBg)
        labelColorCache.set(dotHex, c)
      }
      return c
    }

    // Resting node fill: a calm, muted tone of the region color so the layout
    // reads as a quiet landscape rather than a saturated rainbow. The full
    // region color is reserved for focus/hover/search (focus + context).
    graph.forEachNode((node) => {
      const rc = graph.getNodeAttribute(node, "regionColor") as string
      graph.setNodeAttribute(node, "color", mutedRegionColor(rc, darkBg))
    })

    const rankOf = (node: string) =>
      (graph.getNodeAttribute(node, "rank") as number | undefined) ?? 0
    const regionOf = (node: string) =>
      (graph.getNodeAttribute(node, "region") as number | undefined) ?? -1
    const regionColorOf = (node: string) =>
      (graph.getNodeAttribute(node, "regionColor") as string | undefined) ??
      DEFAULT_NODE_COLOR

    let baseRatio = 1
    let visibleCount = Infinity
    let progressiveActive = false

    sigma = new Sigma(graph, el, {
      renderLabels: true,
      nodeProgramClasses: { border: NodeBorderProgram },
      // Sparse, well-spaced labels: a larger grid cell + lower density mean
      // Sigma draws fewer, non-overlapping labels (biggest/most-connected win),
      // revealing the rest on hover or zoom rather than stacking them.
      labelDensity: huge ? 0.12 : dense ? 0.2 : 0.35,
      labelGridCellSize: 200,
      labelRenderedSizeThreshold: huge ? 16 : dense ? 13 : 10,
      labelColor: { color: labelColor },
      labelWeight: "600",
      defaultNodeColor: DEFAULT_NODE_COLOR,
      minEdgeThickness: 0.5,
      minCameraRatio: 0.08,
      maxCameraRatio: 4,
      defaultDrawNodeLabel: (context, d, settings) => {
        if (!d.label) return
        const fontSize = Math.max(10, Math.min(22, d.size * 0.62))
        context.font = `${settings.labelWeight} ${fontSize}px ${settings.labelFont}`
        const x = d.x + d.size + 4
        const y = d.y + fontSize / 3
        // Neutral label text over a background halo. Region identity is carried
        // by the soft blobs + colored region names, so node text stays calm and
        // readable instead of adding 1000+ tinted strings to the canvas.
        context.lineJoin = "round"
        context.lineWidth = 3
        context.strokeStyle = haloColor
        context.strokeText(d.label, x, y)
        context.fillStyle = labelColor
        context.fillText(d.label, x, y)
      },
      defaultDrawNodeHover: (context, d, settings) => {
        const fontSize = Math.max(11, Math.min(22, d.size * 0.62))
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

    // --- Region overlay (soft blobs + labels) ---------------------------------
    const shapes = computeRegionShapes(graph, modelRegions)
    const overlay = overlayEl()
    const overlayItems: OverlayItem[] = []
    if (overlay) {
      overlay.replaceChildren()
      for (const shape of shapes) {
        if (shape.hull.length < 3) continue
        const region = modelRegions[shape.rank]
        if (!region) continue
        const path = document.createElementNS(SVGNS, "path")
        path.setAttribute("fill", region.color)
        path.setAttribute("stroke", region.color)
        path.setAttribute("stroke-width", "2")
        path.setAttribute("stroke-opacity", "0.35")
        path.setAttribute("stroke-linejoin", "round")
        const text = document.createElementNS(SVGNS, "text")
        text.setAttribute("text-anchor", "middle")
        text.setAttribute("paint-order", "stroke")
        text.setAttribute("stroke", haloColor)
        text.setAttribute("stroke-width", "3")
        text.setAttribute("stroke-linejoin", "round")
        text.setAttribute("fill", labelColorFor(region.color))
        text.setAttribute("font-weight", "700")
        text.style.letterSpacing = "0.04em"
        // One concise core label per region. Two-term names ran long and stacked
        // on top of each other; the single most-central subject keeps regions
        // legible (full term list still lives in the Regions view).
        text.textContent = region.label
        // Click a region name to focus it on the map.
        const rank = shape.rank
        text.style.pointerEvents = "auto"
        text.style.cursor = "pointer"
        text.addEventListener("click", () =>
          setClusterFocus(clusterFocus() === rank ? null : rank)
        )
        overlay.append(path)
        overlay.append(text)
        overlayItems.push({ path, text, shape })
      }
    }

    // Keep the overlay aligned with the camera, and drive semantic zoom: regions
    // dominate when zoomed out (overview) and recede as the user zooms in.
    const updateOverlay = () => {
      if (!sigma || overlayItems.length === 0) return
      const ratio = sigma.getCamera().ratio
      const zf = Math.max(1, baseRatio / Math.max(ratio, 1e-4))
      const out = Math.min(1, Math.max(0, (zf - 1) / 1.5)) // 0 = fit, 1 = zoomed in
      const fillOpacity = (0.16 - 0.11 * out).toFixed(3)
      const labelOpacity = (1 - 0.7 * out).toFixed(3)
      const fontPx = (16 - 6 * out).toFixed(1)
      for (const it of overlayItems) {
        const vpts = it.shape.hull.map((p) => sigma!.graphToViewport(p))
        it.path.setAttribute("d", smoothClosedPath(vpts))
        it.path.setAttribute("fill-opacity", fillOpacity)
        const c = sigma.graphToViewport(it.shape.centroid)
        it.text.setAttribute("x", c.x.toFixed(1))
        it.text.setAttribute("y", c.y.toFixed(1))
        it.text.setAttribute("font-size", fontPx)
        it.text.setAttribute("opacity", labelOpacity)
      }
    }
    sigma.on("afterRender", updateOverlay)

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
      let rafPending = false
      camera.on("updated", () => {
        if (rafPending || !sigma) return
        rafPending = true
        requestAnimationFrame(() => {
          rafPending = false
          if (!sigma) return
          const next = computeVisibleCount(camera.ratio, baseRatio, count)
          if (next !== visibleCount) {
            visibleCount = next
            setVisibleNodes(next)
            sigma.refresh()
          }
        })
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
          res.color = regionColorOf(node)
          res.zIndex = 1
          return res
        }
        if (hiddenByZoom) {
          res.hidden = true
          return res
        }
        res.color = DIM_COLOR
        res.label = ""
        return res
      }
      if (hoveredNode) {
        if (node === hoveredNode || graph.areNeighbors(node, hoveredNode)) {
          res.zIndex = 1
          res.hidden = false
          // Bring the hovered node + its neighbors up to full region color.
          res.color = regionColorOf(node)
          if (node === hoveredNode) {
            res.highlighted = true
            res.forceLabel = true
          }
          return res
        }
        if (hiddenByZoom) {
          res.hidden = true
          return res
        }
        res.color = DIM_COLOR
        res.label = ""
        return res
      }
      // Open subject: persistent spotlight on it + its neighbors (focus + context).
      if (selectedNodeId && graph.hasNode(selectedNodeId)) {
        if (
          node === selectedNodeId ||
          graph.areNeighbors(node, selectedNodeId)
        ) {
          res.zIndex = 1
          res.hidden = false
          res.color = regionColorOf(node)
          if (node === selectedNodeId) {
            res.highlighted = true
            res.forceLabel = true
          }
          return res
        }
        if (hiddenByZoom) {
          res.hidden = true
          return res
        }
        res.color = DIM_COLOR
        res.label = ""
        return res
      }
      // Region focus: spotlight one region (full color), dim the rest.
      if (clusterFocusValue !== null) {
        if (regionOf(node) === clusterFocusValue) {
          res.hidden = false
          res.color = regionColorOf(node)
          return res
        }
        res.color = DIM_COLOR
        res.label = ""
        if (hiddenByZoom) res.hidden = true
        return res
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
        if (!graph.hasExtremity(edge, hoveredNode) || !passesType)
          res.hidden = true
        return res
      }
      if (!passesType) {
        res.hidden = true
        return res
      }
      // Open subject: only its own connections stay drawn.
      if (selectedNodeId && graph.hasNode(selectedNodeId)) {
        if (!graph.hasExtremity(edge, selectedNodeId)) res.hidden = true
        return res
      }
      if (clusterFocusValue !== null) {
        const src = graph.source(edge)
        const dst = graph.target(edge)
        if (
          regionOf(src) !== clusterFocusValue ||
          regionOf(dst) !== clusterFocusValue
        ) {
          res.hidden = true
          return res
        }
      }
      if (
        progressiveActive &&
        (rankOf(graph.source(edge)) >= visibleCount ||
          rankOf(graph.target(edge)) >= visibleCount)
      ) {
        res.hidden = true
        return res
      }
      if (searchTerm) res.color = EDGE_FADED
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
      if (clusterFocus() !== null) setClusterFocus(null)
      if (selected()) setSelected(null)
    })

    // Apply an already-selected region focus (e.g. arriving from the bubble view).
    if (clusterFocusValue !== null) focusRegion(clusterFocusValue)
  }

  // Fit the camera to a region's full extent. Deferred one frame so Sigma has
  // normalized node coordinates (they're not ready synchronously right after the
  // graph mounts — focusing then sent the camera into empty space). Fitting the
  // members' bounding box (not a single rep node at a fixed zoom) keeps the whole
  // region in view even when it's spatially spread.
  const focusRegion = (rank: number) => {
    const region = regions()[rank]
    if (!sigma || !region) return
    requestAnimationFrame(() => {
      if (!sigma) return
      const g = sigma.getGraph()
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      let n = 0
      for (const id of region.memberIds) {
        if (!g.hasNode(id)) continue
        const p = sigma.getNodeDisplayData(id)
        if (!p) continue
        minX = Math.min(minX, p.x)
        maxX = Math.max(maxX, p.x)
        minY = Math.min(minY, p.y)
        maxY = Math.max(maxY, p.y)
        n++
      }
      if (n === 0) return
      const span = Math.max(maxX - minX, maxY - minY, 0.08)
      sigma.getCamera().animate(
        {
          x: (minX + maxX) / 2,
          y: (minY + maxY) / 2,
          ratio: Math.min(2, Math.max(0.12, span * 1.5)),
        },
        { duration: prefersReducedMotion() ? 0 : 500 }
      )
    })
  }

  // (Re)mount the Sigma graph whenever data, container, or layout changes.
  createEffect(() => {
    const el = containerEl()
    const model = graphModel()
    const mode = layoutMode()
    if (viewMode() !== "graph" || !el || !model) return
    requestAnimationFrame(() => {
      if (containerEl() === el && viewMode() === "graph")
        mountGraph(el, model, mode)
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
  // Live region focus.
  createEffect(() => {
    const focus = clusterFocus()
    clusterFocusValue = focus
    if (sigma) {
      sigma.refresh()
      if (focus !== null) focusRegion(focus)
    }
  })
  // Open subject → refresh the spotlight and bring the node into view (matters
  // when hopping to a neighbor that's off-screen or dimmed).
  createEffect(() => {
    const sel = selected()
    selectedNodeId = sel?.id
    if (!sigma) return
    sigma.refresh()
    if (!sel) return
    const pos = sigma.getNodeDisplayData(sel.id)
    if (pos)
      sigma
        .getCamera()
        .animate(
          { x: pos.x, y: pos.y },
          { duration: prefersReducedMotion() ? 0 : 350 }
        )
  })

  // Neighbors of the open subject, richest-connected first — the discoverability
  // hop list in the reading panel.
  const selectedNeighbors = createMemo<GraphNode[]>(() => {
    const model = graphModel()
    const sel = selected()
    const payload = data()
    if (!model || !sel || !payload || !model.graph.hasNode(sel.id)) return []
    const byId = new Map(payload.nodes.map((n) => [n.id, n]))
    return model.graph
      .neighbors(sel.id)
      .map((id) => byId.get(id))
      .filter((n): n is GraphNode => !!n)
      .sort((a, b) => model.graph.degree(b.id) - model.graph.degree(a.id))
      .slice(0, 10)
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

  const focusedRegionLabel = createMemo(() => {
    const f = clusterFocus()
    return f === null ? "" : (regions()[f]?.label ?? "")
  })

  // Switch view, tearing down the WebGL graph when leaving it.
  const selectView = (mode: ViewMode) => {
    if (mode !== "graph") {
      destroySigma()
      setSelected(null)
    }
    setViewMode(mode)
  }

  const VIEW_TABS: {
    id: ViewMode
    label: string
    icon: Component<{ class?: string }>
  }[] = [
    { id: "graph", label: "Graph", icon: Network },
    { id: "clusters", label: "Regions", icon: Layers },
    { id: "matrix", label: "Grid", icon: Grid3x3 },
    { id: "list", label: "List", icon: ListIcon },
  ]

  return (
    <div class="flex h-full min-h-0 flex-col">
      {/* Toolbar */}
      <div class="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <Show when={viewMode() === "graph" || viewMode() === "list"}>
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
        </Show>
        <div class="flex-1" />
        <Show when={(data()?.nodes.length ?? 0) > 0}>
          <span class="hidden whitespace-nowrap text-xs text-muted-foreground md:block">
            {data()!.nodes.length} subjects · {renderedEdgeCount()} links
          </span>
        </Show>
        <div
          role="tablist"
          aria-label="Map display mode"
          class="flex items-center gap-1 rounded-md bg-muted/60 p-0.5"
        >
          <For each={VIEW_TABS}>
            {(tab) => (
              <button
                type="button"
                role="tab"
                aria-selected={viewMode() === tab.id}
                aria-label={`${tab.label} view`}
                title={`${tab.label} view`}
                onClick={() => selectView(tab.id)}
                class={cn(
                  "flex h-7 w-7 items-center justify-center rounded transition-colors",
                  viewMode() === tab.id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <tab.icon class="h-4 w-4" />
              </button>
            )}
          </For>
        </div>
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
              Couldn't load your memory map.
            </div>
          </Match>

          <Match when={(data()?.nodes.length ?? 0) === 0}>
            <div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <Network class="h-10 w-10 text-primary/60" />
              <p class="max-w-sm text-sm text-muted-foreground">
                Your memory map is empty for now. As you chat with Ditto or
                import memories, subjects and their connections will appear
                here.
              </p>
            </div>
          </Match>

          {/* Graph view */}
          <Match when={viewMode() === "graph"}>
            <div class="flex h-full">
              <div class="relative h-full min-w-0 flex-1">
                <div
                  ref={setContainerEl}
                  role="application"
                  aria-label="Interactive memory graph grouped into topic regions. The most-connected subjects show first; zoom in to reveal more. Switch to list view for an accessible, keyboard-navigable version."
                  class="h-full w-full"
                />
                <svg
                  ref={setOverlayEl}
                  class="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                  aria-hidden="true"
                />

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
                            "rounded px-2 py-1 transition-colors",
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
                      onClick={() => setLayoutMode("force")}
                      aria-pressed={layoutMode() === "force"}
                      title="Organic (force-directed) layout"
                      class={cn(
                        "flex items-center gap-1 rounded px-2 py-1 transition-colors",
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
                      onClick={() => setLayoutMode("radial")}
                      aria-pressed={layoutMode() === "radial"}
                      title="Radial layout, grouped by topic region"
                      class={cn(
                        "flex items-center gap-1 rounded px-2 py-1 transition-colors",
                        layoutMode() === "radial"
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <Orbit class="h-3 w-3" />
                      Radial
                    </button>
                  </div>
                </div>

                {/* Top-right: focus chip or progressive hint */}
                <Show
                  when={clusterFocus() !== null}
                  fallback={
                    <Show when={progressiveOn() && !query().trim()}>
                      <div
                        aria-live="polite"
                        class="pointer-events-none absolute right-3 top-3 rounded-md border border-border bg-background/90 px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur"
                      >
                        Showing top {visibleNodes().toLocaleString()} of{" "}
                        {data()!.nodes.length.toLocaleString()} · zoom in for
                        more
                      </div>
                    </Show>
                  }
                >
                  <button
                    type="button"
                    onClick={() => setClusterFocus(null)}
                    class="absolute right-3 top-3 flex items-center gap-1.5 rounded-md border border-border bg-background/90 px-2.5 py-1 text-[11px] text-foreground shadow-sm backdrop-blur hover:bg-muted"
                  >
                    <span
                      class="inline-block h-2.5 w-2.5 rounded-full"
                      style={{
                        "background-color":
                          regions()[clusterFocus()!]?.color ??
                          DEFAULT_NODE_COLOR,
                      }}
                    />
                    Region: {focusedRegionLabel()}
                    <X class="h-3 w-3" />
                  </button>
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
                      style={{ "background-color": "rgb(129,140,248)" }}
                    />
                    Similar meaning
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span
                      class="inline-block h-[2px] w-4 rounded"
                      style={{ "background-color": "rgb(148,163,184)" }}
                    />
                    Shared memories
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span class="inline-block h-2 w-2 rounded-full bg-muted-foreground/70" />
                    Color = topic region · size = connections
                  </div>
                </div>

                {/* Bottom-right: zoom controls */}
                <div class="absolute bottom-3 right-3 flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => zoom("in")}
                    aria-label="Zoom in"
                    class="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground"
                  >
                    <Plus class="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => zoom("out")}
                    aria-label="Zoom out"
                    class="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground"
                  >
                    <Minus class="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => zoom("reset")}
                    aria-label="Reset view"
                    class="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground"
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
                          <h4 class="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                            Connected
                          </h4>
                          <ul class="flex flex-col gap-0.5">
                            <For each={selectedNeighbors()}>
                              {(n) => (
                                <li>
                                  <button
                                    type="button"
                                    onClick={() => setSelected(n)}
                                    class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
                                  >
                                    <span
                                      class="h-2 w-2 shrink-0 rounded-full"
                                      style={{
                                        "background-color": nodeColorOf(
                                          n.id,
                                          n.title
                                        ),
                                      }}
                                    />
                                    <span class="truncate text-foreground">
                                      {n.title}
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

          {/* Clusters (regions) bubble view */}
          <Match when={viewMode() === "clusters"}>
            <ClusterBubbleView
              regions={regions()}
              totalSubjects={data()?.nodes.length ?? 0}
              onSelectRegion={(rank) => {
                setClusterFocus(rank)
                setLayoutMode("force")
                setViewMode("graph")
              }}
            />
          </Match>

          {/* Adjacency-matrix lens */}
          <Match when={viewMode() === "matrix"}>
            <SubjectMatrixView
              data={data()!}
              focusId={activeSubjectData()?.id}
              onSelectSubject={(id, name) => {
                setActiveSubject({ id, name })
                setMemoriesTab("subjects")
              }}
            />
          </Match>

          {/* List view (accessible fallback) */}
          <Match when={viewMode() === "list"}>
            <ul class="h-full overflow-y-auto p-2">
              <For each={filteredNodes()}>
                {(node) => (
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSubject({
                          id: node.id,
                          name: node.title,
                          description: node.description,
                          pairCount: node.pairCount,
                        })
                        setMemoriesTab("subjects")
                      }}
                      class="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
                    >
                      <span class="flex items-center gap-2 truncate">
                        <span
                          class="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{
                            "background-color": nodeColorOf(
                              node.id,
                              node.title
                            ),
                          }}
                        />
                        <span class="truncate text-foreground">
                          {node.title}
                        </span>
                      </span>
                      <span class="shrink-0 text-xs text-muted-foreground">
                        {node.pairCount.toLocaleString()}
                      </span>
                    </button>
                  </li>
                )}
              </For>
              <Show when={filteredNodes().length === 0}>
                <li class="px-3 py-6 text-center text-sm text-muted-foreground">
                  No subjects match "{query()}".
                </li>
              </Show>
            </ul>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

export default MemoryMapView
