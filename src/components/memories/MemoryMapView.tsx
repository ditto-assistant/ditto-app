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
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"

type ViewMode = "graph" | "list"

// Stable, theme-agnostic palette for coloring nodes by their dominant source.
const SOURCE_PALETTE = [
  "#6366f1", // indigo
  "#10b981", // emerald
  "#f59e0b", // amber
  "#ec4899", // pink
  "#06b6d4", // cyan
  "#a855f7", // purple
  "#ef4444", // red
  "#84cc16", // lime
]
const KEY_NODE_COLOR = "#f5b301"
const EDGE_SEMANTIC = "rgba(99,102,241,0.35)"
const EDGE_COOCCUR = "rgba(148,163,184,0.35)"
const DIM_COLOR = "rgba(148,163,184,0.18)"
const EDGE_FADED = "rgba(148,163,184,0.1)"

function dominantSource(node: GraphNode): string {
  const mix = node.sourceMix
  if (!mix) return ""
  let best = ""
  let bestCount = -1
  for (const [src, count] of Object.entries(mix)) {
    if (count > bestCount) {
      bestCount = count
      best = src
    }
  }
  return best
}

function colorForSource(source: string): string {
  if (!source) return SOURCE_PALETTE[0]
  let hash = 0
  for (let i = 0; i < source.length; i++) {
    hash = (hash * 31 + source.charCodeAt(i)) >>> 0
  }
  return SOURCE_PALETTE[hash % SOURCE_PALETTE.length]
}

function nodeSize(pairCount: number): number {
  // Larger, more tappable nodes: a generous floor so even single-memory
  // subjects are easy to see/click, scaling up with linked-memory count.
  return Math.min(40, 9 + Math.sqrt(Math.max(0, pairCount)) * 4)
}

const MemoryMapView: Component = () => {
  const [data] = createResource<KGGraph>(() =>
    getKGGraph().then((res) => {
      if (res.err) throw res.err
      return res.ok ?? { nodes: [], edges: [] }
    })
  )
  const [viewMode, setViewMode] = createSignal<ViewMode>("graph")
  const [query, setQuery] = createSignal("")
  const [containerEl, setContainerEl] = createSignal<HTMLDivElement>()
  const prefersReducedMotion = useReducedMotion()

  let sigma: Sigma | undefined
  let hoveredNode: string | undefined
  // Lowercased active search term, read by the Sigma reducers (which run
  // outside Solid's reactive scope, so we refresh manually on change).
  let searchTerm = ""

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
        size: nodeSize(n.pairCount),
        x: Math.cos(angle),
        y: Math.sin(angle),
        color: n.isKey ? KEY_NODE_COLOR : colorForSource(dominantSource(n)),
      })
    })

    for (const e of payload.edges) {
      if (!graph.hasNode(e.src) || !graph.hasNode(e.dst)) continue
      graph.addUndirectedEdge(e.src, e.dst, {
        size: 0.5 + e.weight * 2,
        color: e.type === "semantic" ? EDGE_SEMANTIC : EDGE_COOCCUR,
      })
    }

    if (graph.order > 0) {
      forceAtlas2.assign(graph, {
        iterations: prefersReducedMotion() ? 80 : 200,
        settings: {
          ...forceAtlas2.inferSettings(graph),
          // Keep the now-larger nodes from overlapping, and give the layout
          // more room to breathe so clusters are legible.
          adjustSizes: true,
          scalingRatio: 12,
          barnesHutOptimize: graph.order > 200,
        },
      })
    }

    sigma = new Sigma(graph, el, {
      renderLabels: true,
      labelDensity: 1,
      labelGridCellSize: 70,
      labelRenderedSizeThreshold: 4,
      labelColor: { color: "#cbd5e1" },
      labelSize: 13,
      labelWeight: "600",
      defaultNodeColor: SOURCE_PALETTE[0],
      minCameraRatio: 0.08,
      maxCameraRatio: 4,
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
      requestSubjectView({
        id: node,
        name: (attrs.label as string) ?? orig?.title ?? "",
        description: orig?.description,
        pairCount: orig?.pairCount,
      })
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
                      onClick={() =>
                        requestSubjectView({
                          id: node.id,
                          name: node.title,
                          description: node.description,
                          pairCount: node.pairCount,
                        })
                      }
                      class="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
                    >
                      <span class="flex items-center gap-2 truncate">
                        <span
                          class="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{
                            "background-color": node.isKey
                              ? KEY_NODE_COLOR
                              : colorForSource(dominantSource(node)),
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
