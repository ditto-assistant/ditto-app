import { Component, createMemo, For, Show } from "solid-js"
import type { EdgeKind, NodeKind, StepCondition } from "@/api/recipes"

/**
 * RecipeGraphView renders a recipe as a directed graph — nodes (steps) joined by
 * typed edges — using a lightweight layered auto-layout (no external flow lib, so
 * it stays SolidJS-native). It is used read-only in the recipe/run detail views:
 * a linear recipe draws as a simple chain; routers branch, loop_back edges arc
 * back, fanout/subrecipe show as control nodes. When `highlight` is supplied
 * (run detail) the executed path is emphasized and loop iteration counts shown.
 */

export interface GraphNode {
  id: string
  name: string
  kind: NodeKind
}

export interface GraphEdge {
  id?: string
  fromStepId: string
  toStepId: string
  kind: EdgeKind
  guard?: StepCondition | null
  maxIterations?: number
}

export interface GraphHighlight {
  doneNodeIds?: Set<string>
  activeNodeIds?: Set<string>
  failedNodeIds?: Set<string>
  takenEdgeIds?: Set<string>
  iterations?: Record<string, number>
}

const NODE_W = 148
const NODE_H = 46
const COL_GAP = 56
const ROW_GAP = 26

// Kind → accent color (subtle, theme-neutral hues). Node fill/border come from
// theme vars so light/dark both read well.
const KIND_ACCENT: Record<NodeKind, string> = {
  agentic: "hsl(221 83% 60%)",
  script: "hsl(160 60% 45%)",
  router: "hsl(38 92% 55%)",
  fanout: "hsl(271 70% 62%)",
  subrecipe: "hsl(199 89% 55%)",
}

const KIND_LABEL: Record<NodeKind, string> = {
  agentic: "AI",
  script: "Code",
  router: "Route",
  fanout: "Fan out",
  subrecipe: "Sub-recipe",
}

interface Placed {
  node: GraphNode
  x: number
  y: number
  layer: number
}

// layout assigns each node a layer (longest path over non-loop_back edges) and a
// row within that layer, then absolute coordinates.
function layout(nodes: GraphNode[], edges: GraphEdge[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const forward = edges.filter((e) => e.kind !== "loop_back")
  const incoming = new Map<string, number>()
  nodes.forEach((n) => incoming.set(n.id, 0))
  forward.forEach((e) => {
    if (byId.has(e.toStepId))
      incoming.set(e.toStepId, (incoming.get(e.toStepId) ?? 0) + 1)
  })

  // Longest-path layering via relaxation (forward edges form a DAG).
  const layer = new Map<string, number>()
  nodes.forEach((n) => layer.set(n.id, 0))
  for (let iter = 0; iter < nodes.length; iter++) {
    let changed = false
    for (const e of forward) {
      const a = layer.get(e.fromStepId) ?? 0
      const b = layer.get(e.toStepId) ?? 0
      if (b < a + 1) {
        layer.set(e.toStepId, a + 1)
        changed = true
      }
    }
    if (!changed) break
  }

  // Group by layer, preserving node (position) order for stable rows.
  const layers = new Map<number, GraphNode[]>()
  for (const n of nodes) {
    const l = layer.get(n.id) ?? 0
    if (!layers.has(l)) layers.set(l, [])
    layers.get(l)!.push(n)
  }
  const placed: Placed[] = []
  let maxRows = 0
  for (const [l, group] of [...layers.entries()].sort((a, b) => a[0] - b[0])) {
    group.forEach((node, row) => {
      placed.push({
        node,
        layer: l,
        x: l * (NODE_W + COL_GAP),
        y: row * (NODE_H + ROW_GAP),
      })
    })
    maxRows = Math.max(maxRows, group.length)
  }
  const maxLayer = Math.max(0, ...placed.map((p) => p.layer))
  const width = (maxLayer + 1) * NODE_W + maxLayer * COL_GAP
  const height = Math.max(NODE_H, maxRows * NODE_H + (maxRows - 1) * ROW_GAP)
  return { placed, width, height }
}

export const RecipeGraphView: Component<{
  nodes: GraphNode[]
  edges: GraphEdge[]
  highlight?: GraphHighlight
  onNodeClick?: (id: string) => void
}> = (props) => {
  const model = createMemo(() => {
    const { placed, width, height } = layout(props.nodes, props.edges)
    const pos = new Map(placed.map((p) => [p.node.id, p]))
    return { placed, pos, width, height }
  })

  const hasHighlight = () => !!props.highlight

  const edgePath = (e: GraphEdge) => {
    const from = model().pos.get(e.fromStepId)
    const to = model().pos.get(e.toStepId)
    if (!from || !to) return ""
    if (e.kind === "loop_back") {
      // Arc back over the top from the source's top to the target's top.
      const x1 = from.x + NODE_W / 2
      const y1 = from.y
      const x2 = to.x + NODE_W / 2
      const y2 = to.y
      const lift = 34 + Math.abs(from.layer - to.layer) * 10
      return `M ${x1} ${y1} C ${x1} ${y1 - lift}, ${x2} ${y2 - lift}, ${x2} ${y2}`
    }
    const x1 = from.x + NODE_W
    const y1 = from.y + NODE_H / 2
    const x2 = to.x
    const y2 = to.y + NODE_H / 2
    const mx = (x1 + x2) / 2
    return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`
  }

  const edgeTaken = (e: GraphEdge) =>
    !!(e.id && props.highlight?.takenEdgeIds?.has(e.id))

  const edgeColor = (e: GraphEdge) => {
    if (edgeTaken(e)) return "hsl(var(--primary))"
    if (e.kind === "loop_back") return "hsl(38 92% 55%)"
    if (e.kind === "branch") return "hsl(271 70% 62%)"
    if (e.kind === "parallel") return "hsl(160 60% 45%)"
    return "hsl(var(--muted-foreground))"
  }

  const edgeDim = (e: GraphEdge) => hasHighlight() && !edgeTaken(e)

  const nodeState = (id: string) => {
    const h = props.highlight
    if (!h) return "idle"
    if (h.failedNodeIds?.has(id)) return "failed"
    if (h.activeNodeIds?.has(id)) return "active"
    if (h.doneNodeIds?.has(id)) return "done"
    return "pending"
  }

  return (
    <div class="overflow-auto rounded-md border border-border bg-muted/20 p-4">
      <Show
        when={props.nodes.length > 0}
        fallback={
          <p class="text-xs text-muted-foreground">No steps to display.</p>
        }
      >
        <svg
          width={model().width + 8}
          height={model().height + 48}
          viewBox={`-4 -40 ${model().width + 8} ${model().height + 48}`}
          class="max-w-none"
        >
          <defs>
            <marker
              id="rg-arrow"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
            </marker>
          </defs>

          {/* Edges under nodes */}
          <For each={props.edges}>
            {(e) => (
              <g opacity={edgeDim(e) ? 0.28 : 1}>
                <path
                  d={edgePath(e)}
                  fill="none"
                  stroke={edgeColor(e)}
                  stroke-width={edgeTaken(e) ? 2.5 : 1.5}
                  stroke-dasharray={
                    e.kind === "branch" || e.kind === "loop_back"
                      ? "5 4"
                      : undefined
                  }
                  marker-end="url(#rg-arrow)"
                />
                <Show when={e.kind === "loop_back" && e.maxIterations}>
                  <EdgeLabel
                    path={edgePath(e)}
                    text={`↺ ≤${e.maxIterations}`}
                    color={edgeColor(e)}
                  />
                </Show>
                <Show when={e.guard?.key}>
                  <EdgeLabel
                    path={edgePath(e)}
                    text={guardText(e.guard!)}
                    color={edgeColor(e)}
                  />
                </Show>
              </g>
            )}
          </For>

          {/* Nodes */}
          <For each={model().placed}>
            {(p) => {
              const st = nodeState(p.node.id)
              const iters = props.highlight?.iterations?.[p.node.id] ?? 0
              return (
                <g
                  transform={`translate(${p.x}, ${p.y})`}
                  class={props.onNodeClick ? "cursor-pointer" : undefined}
                  onClick={() => props.onNodeClick?.(p.node.id)}
                >
                  <rect
                    width={NODE_W}
                    height={NODE_H}
                    rx="8"
                    fill="hsl(var(--background))"
                    stroke={
                      st === "done"
                        ? "hsl(var(--primary))"
                        : st === "failed"
                          ? "hsl(var(--destructive))"
                          : "hsl(var(--border))"
                    }
                    stroke-width={st === "active" ? 2.5 : 1.5}
                    opacity={st === "pending" ? 0.55 : 1}
                  />
                  {/* Kind accent stripe */}
                  <rect
                    width="5"
                    height={NODE_H}
                    rx="2.5"
                    fill={KIND_ACCENT[p.node.kind]}
                  />
                  <text
                    x="14"
                    y="19"
                    font-size="9"
                    fill={KIND_ACCENT[p.node.kind]}
                    font-weight="600"
                    style="text-transform:uppercase;letter-spacing:0.04em"
                  >
                    {KIND_LABEL[p.node.kind]}
                  </text>
                  <text
                    x="14"
                    y="34"
                    font-size="12"
                    fill="hsl(var(--foreground))"
                    font-weight="500"
                  >
                    {truncate(p.node.name, 18)}
                  </text>
                  <Show when={iters > 1}>
                    <g transform={`translate(${NODE_W - 30}, 8)`}>
                      <rect
                        width="24"
                        height="16"
                        rx="8"
                        fill="hsl(38 92% 55%)"
                      />
                      <text
                        x="12"
                        y="12"
                        font-size="9"
                        fill="white"
                        text-anchor="middle"
                        font-weight="600"
                      >
                        ×{iters}
                      </text>
                    </g>
                  </Show>
                </g>
              )
            }}
          </For>
        </svg>
      </Show>
      <Legend />
    </div>
  )
}

const EdgeLabel: Component<{ path: string; text: string; color: string }> = (
  props
) => {
  // Rough midpoint of the path's start/end (parsed from the M..C command).
  const mid = createMemo(() => {
    const nums = props.path.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? []
    if (nums.length < 2) return { x: 0, y: 0 }
    const x1 = nums[0]
    const y1 = nums[1]
    const x2 = nums[nums.length - 2]
    const y2 = nums[nums.length - 1]
    return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 4 }
  })
  return (
    <text
      x={mid().x}
      y={mid().y}
      font-size="9"
      fill={props.color}
      text-anchor="middle"
      font-weight="600"
    >
      {props.text}
    </text>
  )
}

const Legend: Component = () => (
  <div class="mt-3 flex flex-wrap gap-3 text-[10px] text-muted-foreground">
    <span class="flex items-center gap-1">
      <span
        class="inline-block h-2 w-2 rounded-sm"
        style={{ background: KIND_ACCENT.agentic }}
      />
      AI step
    </span>
    <span class="flex items-center gap-1">
      <span
        class="inline-block h-2 w-2 rounded-sm"
        style={{ background: KIND_ACCENT.script }}
      />
      Code
    </span>
    <span class="flex items-center gap-1">
      <span
        class="inline-block h-2 w-2 rounded-sm"
        style={{ background: KIND_ACCENT.router }}
      />
      Route
    </span>
    <span class="flex items-center gap-1">
      <span
        class="inline-block h-2 w-2 rounded-sm"
        style={{ background: KIND_ACCENT.fanout }}
      />
      Fan out
    </span>
    <span class="flex items-center gap-1">
      <span
        class="inline-block h-2 w-2 rounded-sm"
        style={{ background: KIND_ACCENT.subrecipe }}
      />
      Sub-recipe
    </span>
  </div>
)

function guardText(g: StepCondition): string {
  const valueless = ["exists", "not_exists", "truthy", "falsy"]
  if (valueless.includes(g.op)) return `${g.key} ${g.op}`
  return `${g.key} ${g.op} ${g.value}`.trim()
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s
}
