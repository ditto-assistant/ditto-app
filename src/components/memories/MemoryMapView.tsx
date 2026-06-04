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
import {
  List as ListIcon,
  Loader2,
  Maximize2,
  Minus,
  Network,
  Plus,
  Search,
} from "lucide-solid"
import { getKGGraph, type GraphNode, type KGGraph } from "@/api/kg"
import { setActiveSubject, setMemoriesTab } from "@/hooks/useHomeScreen"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"

type ViewMode = "graph" | "list"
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

// Convert HSL (h 0-360, s/l 0-100) to a hex string Sigma's renderer accepts.
function hslToHex(h: number, s: number, l: number): string {
  const ll = l / 100
  const a = (s * Math.min(ll, 1 - ll)) / 100
  const channel = (n: number) => {
    const k = (n + h / 30) % 12
    const c = ll - a * Math.max(Math.min(k - 3, 9 - k, 1), -1)
    return Math.round(255 * c)
      .toString(16)
      .padStart(2, "0")
  }
  return `#${channel(0)}${channel(8)}${channel(4)}`
}

// Resolve a Tailwind theme color to a canvas-safe `rgb(...)` string by probing
// a throwaway element inside the live (themed) DOM. This is robust to where the
// dark-mode class lives and avoids canvas's spotty support for the raw
// space-separated `hsl(...)` form that CSS variables hold.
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

// Deterministic, unique-ish color per subject name (stable hue from a hash).
function colorForName(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  }
  return hslToHex(hash % 360, 62, 60)
}

// Node size scales (near-linearly) with the number of connections (graph
// degree), so highly-connected hub subjects stand out strongly from leaves.
function nodeSize(connections: number): number {
  return Math.min(60, 5 + connections * 2.6)
}

const MemoryMapView: Component = () => {
  const [data] = createResource<KGGraph>(() =>
    // Request the full graph (up to the API cap); the renderer scales detail to
    // the node count, so large maps stay smooth and legible. minWeight is low
    // because cooccurrence weights (pair_count / sqrt(deg·deg)) are much smaller
    // than semantic-similarity weights for memory-heavy users — the default
    // 0.15 floor was pruning the "Shared" edges entirely.
    getKGGraph({ limit: 2000, maxEdges: 8000, minWeight: 0.02 }).then((res) => {
      if (res.err) throw res.err
      return res.ok ?? { nodes: [], edges: [] }
    })
  )
  const [viewMode, setViewMode] = createSignal<ViewMode>("graph")
  const [query, setQuery] = createSignal("")
  const [edgeFilter, setEdgeFilter] = createSignal<EdgeFilter>("all")
  const [containerEl, setContainerEl] = createSignal<HTMLDivElement>()
  const prefersReducedMotion = useReducedMotion()

  let sigma: Sigma | undefined
  let hoveredNode: string | undefined
  // Mutable mirrors read by the Sigma reducers (which run outside Solid's
  // reactive scope, so we refresh manually on change).
  let searchTerm = ""
  let edgeFilterValue: EdgeFilter = "all"

  const destroySigma = () => {
    sigma?.kill()
    sigma = undefined
  }
  onCleanup(destroySigma)

  // Build (or rebuild) the Sigma graph whenever the data or container changes.
  const mountGraph = (el: HTMLDivElement, payload: KGGraph) => {
    destroySigma()
    const graph = new Graph({ type: "undirected", multi: true })

    const count = payload.nodes.length
    payload.nodes.forEach((n, i) => {
      // Seed positions on a circle so forceAtlas2 has a non-degenerate start.
      const angle = (2 * Math.PI * i) / Math.max(1, count)
      graph.addNode(n.id, {
        label: n.title,
        size: 10, // provisional — set from degree once edges exist
        x: Math.cos(angle),
        y: Math.sin(angle),
        color: colorForName(n.title),
      })
    })

    for (const e of payload.edges) {
      if (!graph.hasNode(e.src) || !graph.hasNode(e.dst)) continue
      graph.addUndirectedEdge(e.src, e.dst, {
        size: 0.3 + e.weight * 0.9,
        color: e.type === "semantic" ? EDGE_SEMANTIC : EDGE_COOCCUR,
        edgeType: e.type,
        // Weight drives layout attraction: stronger co-occurrence / semantic
        // similarity pulls subjects together harder. Floored at 1 so no edge
        // pulls weaker than an unweighted one.
        weight: 1 + e.weight,
      })
    }

    // Level-of-detail: scale layout cost, node size, and label density to the
    // graph size so 1000+ subjects still render smoothly and legibly.
    const dense = count > 400
    const huge = count > 900
    const sizeScale = huge ? 0.5 : dense ? 0.7 : 1

    // Size each node by its connection count now that edges exist.
    graph.forEachNode((node) => {
      graph.setNodeAttribute(
        node,
        "size",
        nodeSize(graph.degree(node)) * sizeScale
      )
    })

    if (graph.order > 0) {
      forceAtlas2.assign(graph, {
        // Fewer iterations on big graphs keeps the (main-thread) layout snappy;
        // Barnes-Hut keeps each iteration ~O(n log n).
        iterations: huge
          ? 80
          : dense
            ? 150
            : prefersReducedMotion()
              ? 120
              : 320,
        // Respect edge weights so semantically-similar / co-occurring subjects
        // cluster proportionally to their connection strength.
        getEdgeWeight: "weight",
        settings: {
          ...forceAtlas2.inferSettings(graph),
          // linLog + outbound-attraction pull related subjects into tight,
          // visually-separated clusters; stronger gravity keeps the whole
          // graph grouped rather than drifting apart.
          linLogMode: true,
          outboundAttractionDistribution: true,
          adjustSizes: true,
          edgeWeightInfluence: 1,
          gravity: 0.8,
          scalingRatio: 5,
          slowDown: 2,
          barnesHutOptimize: graph.order > 200,
        },
      })
      // The anti-overlap pass is ~O(n²); only run it on smaller graphs. Big
      // graphs rely on forceAtlas2's adjustSizes for spacing instead.
      if (!dense) {
        noverlap.assign(graph, {
          maxIterations: 80,
          settings: { margin: 3, ratio: 1, expansion: 1.05, gridSize: 20 },
        })
      }
    }

    // Theme-aware colors (resolved from the live DOM) so labels and the hover
    // tooltip are legible in both light and dark mode.
    const labelColor = readCssColor(el, "text-foreground", "color", "#e2e8f0")
    const hoverBg = readCssColor(el, "bg-popover", "backgroundColor", "#0b1220")
    const hoverFg = readCssColor(el, "text-foreground", "color", "#e2e8f0")

    sigma = new Sigma(graph, el, {
      renderLabels: true,
      // Lower label density + larger grid cells let Sigma drop colliding
      // labels, so only non-overlapping labels are drawn at a given zoom.
      labelDensity: huge ? 0.2 : dense ? 0.35 : 0.5,
      labelGridCellSize: 120,
      labelRenderedSizeThreshold: huge ? 14 : dense ? 11 : 8,
      labelColor: { color: labelColor },
      labelWeight: "600",
      defaultNodeColor: DEFAULT_NODE_COLOR,
      // Thinner edges than Sigma's default minimum.
      minEdgeThickness: 0.5,
      minCameraRatio: 0.08,
      maxCameraRatio: 4,
      // Scale each label's font with the node's (degree-based) size, so more
      // connected subjects get larger text.
      defaultDrawNodeLabel: (context, data, settings) => {
        if (!data.label) return
        const fontSize = Math.max(9, Math.min(22, data.size * 0.62))
        context.fillStyle = settings.labelColor.color ?? labelColor
        context.font = `${settings.labelWeight} ${fontSize}px ${settings.labelFont}`
        context.fillText(
          data.label,
          data.x + data.size + 4,
          data.y + fontSize / 3
        )
      },
      // Theme-aware hover tooltip — Sigma's default draws a hard-coded white
      // box, which makes our light label text unreadable in dark mode.
      defaultDrawNodeHover: (context, data, settings) => {
        const fontSize = Math.max(11, Math.min(22, data.size * 0.62))
        context.font = `${settings.labelWeight} ${fontSize}px ${settings.labelFont}`
        const PADDING = 4
        if (typeof data.label === "string" && data.label) {
          const textWidth = context.measureText(data.label).width
          const boxWidth = Math.round(textWidth + 8)
          const boxHeight = Math.round(fontSize + 2 * PADDING)
          const radius = Math.max(data.size, fontSize / 2) + PADDING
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
          context.moveTo(data.x + xDelta, data.y + boxHeight / 2)
          context.lineTo(data.x + radius + boxWidth, data.y + boxHeight / 2)
          context.lineTo(data.x + radius + boxWidth, data.y - boxHeight / 2)
          context.lineTo(data.x + xDelta, data.y - boxHeight / 2)
          context.arc(data.x, data.y, radius, angleRadian, -angleRadian)
          context.closePath()
          context.fill()
          context.shadowOffsetY = 0
          context.shadowBlur = 0
          context.fillStyle = hoverFg
          context.fillText(
            data.label,
            data.x + radius + 3,
            data.y + fontSize / 3
          )
        } else {
          context.fillStyle = hoverBg
          context.beginPath()
          context.arc(data.x, data.y, data.size + PADDING, 0, Math.PI * 2)
          context.closePath()
          context.fill()
        }
      },
    })

    const matchesSearch = (node: string) =>
      !searchTerm ||
      String(graph.getNodeAttribute(node, "label") ?? "")
        .toLowerCase()
        .includes(searchTerm)

    // Focus logic: hover highlights a node + its neighbors; an active search
    // highlights matching nodes and dims the rest.
    sigma.setSetting("nodeReducer", (node, attrs) => {
      const res = { ...attrs }
      if (searchTerm) {
        if (matchesSearch(node)) {
          res.highlighted = true
          res.zIndex = 1
        } else {
          res.color = DIM_COLOR
          res.label = ""
        }
      }
      if (hoveredNode) {
        if (node === hoveredNode || graph.areNeighbors(node, hoveredNode)) {
          res.zIndex = 1
          if (node === hoveredNode) res.highlighted = true
        } else {
          res.color = DIM_COLOR
          res.label = ""
        }
      }
      return res
    })
    sigma.setSetting("edgeReducer", (edge, attrs) => {
      const res = { ...attrs }
      // Edge-type filter (semantic vs co-occurrence).
      if (
        edgeFilterValue !== "all" &&
        graph.getEdgeAttribute(edge, "edgeType") !== edgeFilterValue
      ) {
        res.hidden = true
        return res
      }
      if (hoveredNode) {
        if (!graph.hasExtremity(edge, hoveredNode)) res.hidden = true
        return res
      }
      // Fade edges while searching so highlighted nodes stand out.
      if (searchTerm) res.color = EDGE_FADED
      return res
    })

    sigma.on("clickNode", ({ node }) => {
      const attrs = graph.getNodeAttributes(node)
      const orig = payload.nodes.find((n) => n.id === node)
      // Open the subject inside the Memories "Subjects" subtab rather than
      // jumping to the standalone subject surface.
      setActiveSubject({
        id: node,
        name: (attrs.label as string) ?? orig?.title ?? "",
        description: orig?.description,
        pairCount: orig?.pairCount,
      })
      setMemoriesTab("subjects")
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
    // Clicking empty canvas clears an active search.
    sigma.on("clickStage", () => {
      if (query()) setQuery("")
    })
  }

  // (Re)mount the Sigma graph whenever the data, container, or view changes.
  // The container element is only in the DOM while the graph tab is active, so
  // switching to list view and back yields a fresh element and a remount.
  createEffect(() => {
    const el = containerEl()
    const payload = data()
    if (viewMode() !== "graph" || !el || !payload || payload.nodes.length === 0)
      return
    // Defer a frame so the flex container has measured dimensions.
    requestAnimationFrame(() => {
      if (containerEl() === el && viewMode() === "graph")
        mountGraph(el, payload)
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

  // Drive the graph from the search box: highlight/dim matches live (the Sigma
  // reducers read `searchTerm`, which isn't reactive, so refresh on change).
  createEffect(() => {
    searchTerm = query().trim().toLowerCase()
    sigma?.refresh()
  })

  // Apply the edge-type filter live.
  createEffect(() => {
    edgeFilterValue = edgeFilter()
    sigma?.refresh()
  })

  // Center the camera on the strongest matching subject (Enter, or the search
  // button) so the user is taken straight to it.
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
        <Show when={(data()?.nodes.length ?? 0) > 0}>
          <span class="hidden whitespace-nowrap text-xs text-muted-foreground md:block">
            {data()!.nodes.length} subjects · {data()!.edges.length} links
          </span>
        </Show>
        <div
          role="tablist"
          aria-label="Map display mode"
          class="flex items-center gap-1 rounded-md bg-muted/60 p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode() === "graph"}
            aria-label="Graph view"
            title="Graph view"
            onClick={() => setViewMode("graph")}
            class={cn(
              "flex h-7 w-7 items-center justify-center rounded transition-colors",
              viewMode() === "graph"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Network class="h-4 w-4" />
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode() === "list"}
            aria-label="List view"
            title="List view (accessible)"
            onClick={() => {
              destroySigma()
              setViewMode("list")
            }}
            class={cn(
              "flex h-7 w-7 items-center justify-center rounded transition-colors",
              viewMode() === "list"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <ListIcon class="h-4 w-4" />
          </button>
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
            <div
              ref={setContainerEl}
              role="application"
              aria-label="Interactive memory graph. Switch to list view for an accessible, keyboard-navigable version."
              class="h-full w-full"
            />

            {/* Edge-type filter */}
            <div
              role="group"
              aria-label="Filter connections"
              class="absolute left-3 top-3 flex items-center gap-0.5 rounded-md border border-border bg-background/90 p-0.5 text-xs shadow-sm backdrop-blur"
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

            {/* Legend */}
            <div class="pointer-events-none absolute bottom-3 left-3 flex flex-col gap-1 rounded-md border border-border bg-background/80 px-2.5 py-1.5 text-[10px] text-muted-foreground shadow-sm backdrop-blur">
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
                Size = connections
              </div>
            </div>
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
                            "background-color": colorForName(node.title),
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
