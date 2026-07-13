import {
  Code2,
  GitBranch,
  Layers,
  Plus,
  Sparkles,
  Workflow,
  X,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import {
  CONDITION_OPS,
  type ConditionOp,
  type EdgeKind,
  type NodeKind,
  type Recipe,
  type RecipeStep,
  type StepCondition,
  VALUELESS_CONDITION_OPS,
} from "@/api/recipes"
import {
  CANVAS_DIMS,
  type CanvasEdge,
  type CanvasNode,
  COMPACT_DIMS,
  layoutRecipe,
  type PlacedNode,
} from "./recipeCanvasLayout"
import { ContextKeyPicker } from "./ContextKeyPicker"

/**
 * RecipeCanvas is the single directed-graph surface behind the recipe editor
 * (and, later, the read-only detail + run views). It renders rich HTML node
 * cards absolutely positioned over one SVG edge layer, both driven by the
 * shared `layoutRecipe` pass. A linear recipe reads as a clean vertical spine;
 * routers branch into lanes, loop_back edges arc back.
 *
 * Editing is by direct manipulation: click a node to select it (the parent
 * opens the inspector), the "+" between nodes adds a step, and dragging a
 * node's out-port onto another node opens a small popover to pick the edge kind
 * (and a guard for branch/loop). This replaces the old from→to dropdown rows.
 */

// Node display model — the parent builds these from its form/recipe/run data so
// the canvas stays presentation-only and reusable across surfaces.
export interface CanvasNodeVM {
  key: string
  kind: NodeKind
  name: string
  summary?: string
  outputKey?: string
  ifLabel?: string
  costLabel?: string
  perItem?: boolean
}

export interface CanvasEdgeVM {
  id?: string
  from: string
  to: string
  kind: EdgeKind
  guardLabel?: string
  maxIterations?: number
  // Synthesized spine connector for a linear recipe (not a stored edge, so not
  // selectable/deletable — it just visualizes the implicit top-to-bottom flow).
  implicit?: boolean
}

// Executed-path overlay (run monitor). Matches RecipeGraphView's shape so the
// two can converge; node state matches by key, taken edges by id.
export interface CanvasHighlight {
  doneNodeIds?: Set<string>
  activeNodeIds?: Set<string>
  failedNodeIds?: Set<string>
  takenEdgeIds?: Set<string>
  iterations?: Record<string, number>
}

// Static data-flow model for the Context lens: what each node can read entering
// it, which of those keys it references, and the key it produces.
export interface NodeContext {
  available: string[]
  reads: string[]
  produces?: string
}
export interface CanvasContext {
  inputs: { name: string; type: string }[]
  nodes: Record<string, NodeContext>
  // outputKey -> the node key that produces it (for provenance links).
  producerOf: Record<string, string>
}

const CONTEXT_FOOTER_H = 30 // extra card height when the Context lens is on

// Kind accents mirror RecipeGraphView so the editor and the detail graph read
// identically. Fixed hues (theme-neutral); node fill/border come from theme.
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
const KIND_ICON: Record<
  NodeKind,
  Component<{ size?: number; class?: string }>
> = {
  agentic: Sparkles,
  script: Code2,
  router: GitBranch,
  fanout: Layers,
  subrecipe: Workflow,
}

const EDGE_KIND_LABEL: Record<EdgeKind, string> = {
  seq: "Next step",
  branch: "Branch if…",
  loop_back: "Loop back",
  parallel: "Parallel",
}

export const RecipeCanvas: Component<{
  nodes: CanvasNodeVM[]
  edges: CanvasEdgeVM[]
  selectedKey?: string | null
  density?: "canvas" | "compact"
  highlight?: CanvasHighlight
  readOnly?: boolean
  onSelect?: (key: string) => void
  onAddAfter?: (key: string | null) => void
  onConnect?: (
    from: string,
    to: string,
    kind: EdgeKind,
    guard: StepCondition | null,
    maxIterations: number
  ) => void
  onRemoveEdge?: (from: string, to: string) => void
  // Reorder a node to a new position index (linear spine only).
  onReorder?: (key: string, toIndex: number) => void
  // Edge selection (click an edge to edit it in the parent's inspector).
  selectedEdge?: string | null // "from>to"
  onSelectEdge?: (from: string, to: string) => void
  // Context keys available for the connect popover's guard (inputs.* + outputs).
  contextKeys?: string[]
  // Context lens: annotate nodes with their data-flow (reads/produces) and draw
  // provenance links for the selected node.
  context?: CanvasContext
  showContext?: boolean
}> = (props) => {
  const dims = () => {
    const base = props.density === "compact" ? COMPACT_DIMS : CANVAS_DIMS
    return props.showContext
      ? { ...base, nodeH: base.nodeH + CONTEXT_FOOTER_H }
      : base
  }

  const model = createMemo(() => {
    const nodes: CanvasNode[] = props.nodes.map((n) => ({
      key: n.key,
      kind: n.kind,
    }))
    const edges: CanvasEdge[] = props.edges
      .filter((e) => e.from && e.to)
      .map((e) => ({ from: e.from, to: e.to, kind: e.kind }))
    return layoutRecipe(nodes, edges, dims())
  })

  const vmByKey = createMemo(() => new Map(props.nodes.map((n) => [n.key, n])))

  // Edges to draw: the explicit typed edges, or — for a linear recipe with none
  // — synthesized seq connectors along the spine so the flow reads as connected.
  const renderEdges = createMemo<CanvasEdgeVM[]>(() => {
    if (props.edges.length) return props.edges
    const spine = model().spine
    const out: CanvasEdgeVM[] = []
    for (let i = 0; i < spine.length - 1; i++)
      out.push({
        from: spine[i],
        to: spine[i + 1],
        kind: "seq",
        implicit: true,
      })
    return out
  })

  // For each edge, its index + count among the edges leaving the same node — so
  // a router with several branches can stagger its labels vertically instead of
  // stacking them all at one point.
  const siblingOut = createMemo(() => {
    const groups = new Map<string, string[]>()
    for (const e of renderEdges()) {
      const arr = groups.get(e.from) ?? []
      arr.push(`${e.from}>${e.to}`)
      groups.set(e.from, arr)
    }
    const info = new Map<string, { index: number; count: number }>()
    for (const arr of groups.values())
      arr.forEach((k, i) => info.set(k, { index: i, count: arr.length }))
    return info
  })
  // Vertical nudge for an edge's label, centered around its group so N sibling
  // branches spread evenly (0 when a node has a single outgoing edge).
  const labelDY = (e: CanvasEdgeVM) => {
    const s = siblingOut().get(`${e.from}>${e.to}`)
    if (!s || s.count < 2) return 0
    return (s.index - (s.count - 1) / 2) * 16
  }

  // --- drag-to-connect state ---
  let canvasRef: HTMLDivElement | undefined
  const [dragFrom, setDragFrom] = createSignal<string | null>(null)
  const [dragPath, setDragPath] = createSignal("")
  const [hoverTarget, setHoverTarget] = createSignal<string | null>(null)
  // Pending connection awaiting an edge-kind choice in the popover.
  const [pending, setPending] = createSignal<{
    from: string
    to: string
    x: number
    y: number
  } | null>(null)

  // --- drag-to-reorder state (linear spine only) ---
  const [reorderKey, setReorderKey] = createSignal<string | null>(null)
  const [dropIndex, setDropIndex] = createSignal<number | null>(null)
  // Live ghost card following the pointer during a reorder or connect drag.
  const [ghost, setGhost] = createSignal<{ x: number; y: number } | null>(null)
  // A drag just fired, so the trailing click on the node must not select it.
  let clickSuppressed = false

  const seqPath = (a: PlacedNode, b: PlacedNode) => {
    const x1 = a.x + a.w / 2
    const y1 = a.y + a.h
    const x2 = b.x + b.w / 2
    const y2 = b.y
    const my = (y1 + y2) / 2
    return `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`
  }
  const loopPath = (a: PlacedNode, b: PlacedNode) => {
    const x1 = a.x + 6
    const y1 = a.y + a.h / 2
    const x2 = b.x + 6
    const y2 = b.y + b.h / 2
    const bend = Math.min(a.x, b.x) - 30
    return `M ${x1} ${y1} C ${bend} ${y1}, ${bend} ${y2}, ${x2} ${y2}`
  }
  const edgePath = (e: CanvasEdgeVM): string => {
    const a = model().placed.get(e.from)
    const b = model().placed.get(e.to)
    if (!a || !b) return ""
    return e.kind === "loop_back" ? loopPath(a, b) : seqPath(a, b)
  }

  const edgeTaken = (e: CanvasEdgeVM) =>
    !!(e.id && props.highlight?.takenEdgeIds?.has(e.id))
  const hasHighlight = () => !!props.highlight
  const edgeColor = (e: CanvasEdgeVM) => {
    if (edgeTaken(e)) return "var(--primary)"
    if (e.kind === "loop_back") return "hsl(38 92% 55%)"
    if (e.kind === "branch") return "hsl(271 70% 62%)"
    if (e.kind === "parallel") return "hsl(160 60% 45%)"
    return "var(--muted-foreground)"
  }

  const nodeState = (key: string) => {
    const h = props.highlight
    if (!h) return "idle"
    if (h.failedNodeIds?.has(key)) return "failed"
    if (h.activeNodeIds?.has(key)) return "active"
    if (h.doneNodeIds?.has(key)) return "done"
    return "pending"
  }

  // Midpoint of an edge, for the delete affordance and guard labels.
  const edgeMid = (e: CanvasEdgeVM) => {
    const a = model().placed.get(e.from)
    const b = model().placed.get(e.to)
    if (!a || !b) return { x: 0, y: 0 }
    if (e.kind === "loop_back") {
      return { x: Math.min(a.x, b.x) - 30, y: (a.y + b.y) / 2 + a.h / 2 }
    }
    return {
      x: (a.x + a.w / 2 + b.x + b.w / 2) / 2,
      y: (a.y + a.h + b.y) / 2,
    }
  }

  // --- connect drag handlers ---
  const nodeUnderPointer = (
    clientX: number,
    clientY: number
  ): string | null => {
    const els = document.elementsFromPoint(clientX, clientY)
    for (const el of els) {
      const key = (el as HTMLElement).dataset?.nodeKey
      if (key) return key
    }
    return null
  }

  const startConnect = (ev: PointerEvent, from: string) => {
    if (props.readOnly) return
    ev.preventDefault()
    ev.stopPropagation()
    setDragFrom(from)
    const target = ev.currentTarget as HTMLElement
    target.setPointerCapture(ev.pointerId)

    const move = (e: PointerEvent) => {
      const rect = canvasRef?.getBoundingClientRect()
      if (!rect) return
      const a = model().placed.get(from)
      if (!a) return
      const x1 = a.x + a.w / 2
      const y1 = a.y + a.h
      const x2 = e.clientX - rect.left
      const y2 = e.clientY - rect.top
      const my = (y1 + y2) / 2
      setDragPath(`M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`)
      const over = nodeUnderPointer(e.clientX, e.clientY)
      setHoverTarget(over && over !== from ? over : null)
    }
    const up = (e: PointerEvent) => {
      target.releasePointerCapture(ev.pointerId)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      const over = nodeUnderPointer(e.clientX, e.clientY)
      const rect = canvasRef?.getBoundingClientRect()
      setDragFrom(null)
      setDragPath("")
      setHoverTarget(null)
      if (over && over !== from && rect) {
        setPending({
          from,
          to: over,
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        })
      }
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  const confirmConnect = (
    kind: EdgeKind,
    guard: StepCondition | null,
    maxIterations: number
  ) => {
    const p = pending()
    if (p) props.onConnect?.(p.from, p.to, kind, guard, maxIterations)
    setPending(null)
  }

  // --- drag-to-reorder (linear spine) ---
  // Dragging a node vertically past the 5px threshold reorders its position; a
  // drop indicator shows where it will land. Below the threshold it's a click
  // (select). Only meaningful when the recipe is a linear chain.
  const startReorder = (ev: PointerEvent, key: string) => {
    if (props.readOnly || !props.onReorder) return
    const spine = model().spine
    if (spine.length < 2) return
    const startY = ev.clientY
    let dragging = false
    const move = (e: PointerEvent) => {
      if (!dragging && Math.abs(e.clientY - startY) < 5) return
      dragging = true
      setReorderKey(key)
      setGhost({ x: e.clientX, y: e.clientY })
      const rect = canvasRef?.getBoundingClientRect()
      if (!rect) return
      const y = e.clientY - rect.top
      let idx = spine.length
      for (let i = 0; i < spine.length; i++) {
        const p = model().placed.get(spine[i])
        if (p && y < p.y + p.h / 2) {
          idx = i
          break
        }
      }
      setDropIndex(idx)
    }
    const up = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      if (dragging) {
        clickSuppressed = true
        const di = dropIndex()
        const from = spine.indexOf(key)
        if (di != null && di !== from && di !== from + 1) {
          // Removing the item shifts later indices left by one.
          props.onReorder?.(key, di > from ? di - 1 : di)
        }
      }
      setReorderKey(null)
      setDropIndex(null)
      setGhost(null)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  // --- keyboard navigation ---
  // Arrow keys move selection to the spatially nearest node in that direction
  // (Enter/Space select via the button's native click). Non-pointer connect is
  // handled by the advanced Connections editor.
  const DIRS: Record<string, [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  }
  const arrowNav = (e: KeyboardEvent, key: string) => {
    const d = DIRS[e.key]
    if (!d) return
    e.preventDefault()
    const cur = model().placed.get(key)
    if (!cur) return
    let best: string | null = null
    let bestScore = Infinity
    for (const p of model().order) {
      if (p.key === key) continue
      const dx = p.x - cur.x
      const dy = p.y - cur.y
      const along = dx * d[0] + dy * d[1]
      if (along <= 0) continue // not in the requested direction
      const perp = Math.abs(dx * d[1] - dy * d[0])
      const score = along + perp * 2
      if (score < bestScore) {
        bestScore = score
        best = p.key
      }
    }
    if (best) {
      props.onSelect?.(best)
      const el = canvasRef?.querySelector<HTMLElement>(
        `[data-node-key="${best}"]`
      )
      el?.focus()
    }
  }

  // Y of the drop indicator line for the current dropIndex (between spine nodes).
  const dropLineY = (): number | null => {
    const di = dropIndex()
    const spine = model().spine
    if (di == null) return null
    if (di === 0) {
      const first = model().placed.get(spine[0])
      return first ? first.y - dims().gapY / 2 : null
    }
    const prev = model().placed.get(spine[di - 1])
    return prev ? prev.y + prev.h + dims().gapY / 2 : null
  }

  // Provenance links (Context lens): where the selected node's read keys come
  // from. Only for keys produced by another node (inputs.* show as chips).
  const provenanceLinks = createMemo(() => {
    const sel = props.selectedKey
    if (!props.showContext || !sel || !props.context) return []
    const nc = props.context.nodes[sel]
    if (!nc) return []
    const out: { from: string; to: string; key: string }[] = []
    for (const key of nc.reads) {
      const producer = props.context.producerOf[key]
      if (producer && producer !== sel)
        out.push({ from: producer, to: sel, key })
    }
    return out
  })
  // A gentle curve for a data-provenance link between two node cards.
  const dataPath = (fromKey: string, toKey: string): string => {
    const a = model().placed.get(fromKey)
    const b = model().placed.get(toKey)
    if (!a || !b) return ""
    const x1 = a.x + a.w - 10
    const y1 = a.y + a.h / 2
    const x2 = b.x + 10
    const y2 = b.y + b.h / 2
    const mx = (x1 + x2) / 2
    return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`
  }

  return (
    <div
      class="group/canvas relative overflow-auto rounded-lg border border-border bg-muted/20"
      style={{
        "background-image":
          "radial-gradient(circle at 1px 1px, color-mix(in oklch, var(--muted-foreground) 12%, transparent) 1px, transparent 0)",
        "background-size": "22px 22px",
      }}
    >
      <Show
        when={props.nodes.length > 0}
        fallback={
          <p class="p-6 text-xs text-muted-foreground">No steps yet.</p>
        }
      >
        <div
          ref={(el) => (canvasRef = el)}
          class="relative mx-auto"
          style={{
            width: `${model().width}px`,
            height: `${model().height}px`,
            "min-height": "340px",
          }}
        >
          {/* Edge layer */}
          <svg
            class="pointer-events-none absolute inset-0 overflow-visible"
            width={model().width}
            height={model().height}
            aria-hidden="true"
          >
            <defs>
              <marker
                id="rc-arrow"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
              </marker>
            </defs>
            <For each={renderEdges()}>
              {(e) => {
                const selected = () =>
                  !e.implicit && props.selectedEdge === `${e.from}>${e.to}`
                return (
                  <g
                    opacity={hasHighlight() && !edgeTaken(e) ? 0.25 : 1}
                    style={{ transition: "opacity .3s" }}
                  >
                    {/* Wide transparent hit area — click to select/edit a real
                        edge (implicit spine connectors aren't editable). */}
                    <Show
                      when={
                        !e.implicit && !props.readOnly && props.onSelectEdge
                      }
                    >
                      <path
                        d={edgePath(e)}
                        fill="none"
                        stroke="transparent"
                        stroke-width="16"
                        style={{
                          "pointer-events": "stroke",
                          cursor: "pointer",
                        }}
                        onClick={(ev) => {
                          ev.stopPropagation()
                          props.onSelectEdge?.(e.from, e.to)
                        }}
                      />
                    </Show>
                    <path
                      d={edgePath(e)}
                      fill="none"
                      stroke={selected() ? "var(--primary)" : edgeColor(e)}
                      stroke-width={edgeTaken(e) || selected() ? 3 : 1.75}
                      stroke-dasharray={
                        e.kind === "branch" || e.kind === "loop_back"
                          ? "6 5"
                          : undefined
                      }
                      marker-end="url(#rc-arrow)"
                      style={{ "pointer-events": "none" }}
                    />
                  </g>
                )
              }}
            </For>
            {/* Provenance links (Context lens) — where the selected node's
                inputs come from. Drawn under the nodes, subtle and dotted. */}
            <For each={provenanceLinks()}>
              {(l) => (
                <path
                  d={dataPath(l.from, l.to)}
                  fill="none"
                  stroke="hsl(199 89% 55%)"
                  stroke-width="1.5"
                  stroke-dasharray="1 4"
                  stroke-linecap="round"
                  opacity="0.8"
                  marker-end="url(#rc-arrow)"
                />
              )}
            </For>
          </svg>

          {/* Edge guard / loop labels — wrapping pills placed in the gap so a
              long condition stays readable and never bleeds sideways into a
              node (SVG <text> couldn't wrap or mask the line behind it). */}
          <For each={renderEdges()}>
            {(e) => (
              <Show when={e.guardLabel || e.kind === "loop_back"}>
                {(() => {
                  const m = edgeMid(e)
                  const isSel = () =>
                    !e.implicit && props.selectedEdge === `${e.from}>${e.to}`
                  const col = () => (isSel() ? "var(--primary)" : edgeColor(e))
                  const text =
                    (e.kind === "loop_back"
                      ? `↺ ≤${e.maxIterations || 1} `
                      : "") + (e.guardLabel ?? "")
                  return (
                    <div
                      class="pointer-events-none absolute z-[8] max-w-[9.5rem] -translate-x-1/2 -translate-y-1/2 break-words rounded-md border px-1.5 py-0.5 text-center text-[10px] font-semibold leading-tight shadow-sm"
                      style={{
                        left: `${m.x}px`,
                        top: `${m.y + labelDY(e)}px`,
                        color: col(),
                        "border-color": col(),
                        background:
                          "color-mix(in oklch, var(--card) 92%, transparent)",
                        opacity: hasHighlight() && !edgeTaken(e) ? "0.3" : "1",
                        transition: "opacity .3s",
                      }}
                      title={text.trim()}
                    >
                      {text.trim()}
                    </div>
                  )
                })()}
              </Show>
            )}
          </For>

          {/* Edge delete handles (editor only) */}
          <Show when={!props.readOnly && props.onRemoveEdge}>
            <For each={props.edges}>
              {(e) => {
                const m = () => edgeMid(e)
                return (
                  <button
                    type="button"
                    class="absolute z-10 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground opacity-0 shadow-sm transition-opacity hover:border-destructive hover:text-destructive focus-visible:opacity-100 group-hover/canvas:opacity-70 pointer-coarse:opacity-70"
                    style={{
                      left: `${m().x - 10}px`,
                      top: `${m().y - 10}px`,
                    }}
                    aria-label="Remove connection"
                    onClick={() => props.onRemoveEdge?.(e.from, e.to)}
                  >
                    <X size={12} />
                  </button>
                )
              }}
            </For>
          </Show>

          {/* Drop indicator while dragging a node to reorder */}
          <Show when={dropLineY() != null}>
            <div
              class="pointer-events-none absolute z-20 h-0.5 rounded-full bg-primary"
              style={{
                left: `${(model().placed.get(model().spine[0])?.x ?? 0) - 4}px`,
                top: `${dropLineY()!}px`,
                width: `${dims().nodeW + 8}px`,
              }}
            />
          </Show>

          {/* Nodes */}
          <For each={model().order}>
            {(p) => {
              const vm = () => vmByKey().get(p.key)
              const st = () => nodeState(p.key)
              const iters = () => props.highlight?.iterations?.[p.key] ?? 0
              return (
                <Show when={vm()}>
                  {(node) => (
                    <button
                      type="button"
                      data-node-key={p.key}
                      class="group/node absolute flex flex-col overflow-hidden rounded-xl border bg-background text-left shadow-sm transition-all hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      classList={{
                        "border-primary ring-2 ring-ring":
                          props.selectedKey === p.key,
                        "border-border": props.selectedKey !== p.key,
                        "border-primary/70": hoverTarget() === p.key,
                        "!border-emerald-500": st() === "done",
                        "!border-destructive": st() === "failed",
                        "!border-primary shadow-lg": st() === "active",
                        "opacity-60": st() === "pending",
                        "z-30 opacity-50 shadow-xl": reorderKey() === p.key,
                        "cursor-grab":
                          !props.readOnly &&
                          !!props.onReorder &&
                          model().spine.length > 1,
                      }}
                      style={{
                        left: `${p.x}px`,
                        top: `${p.y}px`,
                        width: `${p.w}px`,
                        "min-height": `${p.h}px`,
                        "touch-action": "none",
                      }}
                      onPointerDown={(ev) => startReorder(ev, p.key)}
                      onKeyDown={(ev) => arrowNav(ev, p.key)}
                      onClick={() => {
                        if (clickSuppressed) {
                          clickSuppressed = false
                          return
                        }
                        props.onSelect?.(p.key)
                      }}
                    >
                      {/* kind accent stripe */}
                      <span
                        class="absolute inset-y-0 left-0 w-1"
                        style={{ background: KIND_ACCENT[node().kind] }}
                      />
                      {/* loop iteration badge */}
                      <Show when={iters() > 1}>
                        <span class="absolute -right-2 -top-2 rounded-full bg-amber-500 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white shadow">
                          ×{iters()}
                        </span>
                      </Show>
                      <div
                        class="flex flex-col gap-0.5 py-2 pl-3.5 pr-3"
                        classList={{ "py-1.5": props.density === "compact" }}
                      >
                        <div class="flex items-center gap-1.5">
                          <span
                            class="flex items-center gap-1 font-mono text-[9.5px] font-bold uppercase tracking-wide"
                            style={{ color: KIND_ACCENT[node().kind] }}
                          >
                            {(() => {
                              const Icon = KIND_ICON[node().kind]
                              return <Icon size={12} />
                            })()}
                            {KIND_LABEL[node().kind]}
                          </span>
                          <Show when={node().costLabel}>
                            <span class="ml-auto font-mono text-[10px] tabular-nums text-muted-foreground">
                              {node().costLabel}
                            </span>
                          </Show>
                        </div>
                        <span class="truncate text-[13.5px] font-semibold leading-tight">
                          {node().name}
                        </span>
                        <Show
                          when={props.density !== "compact" && node().summary}
                        >
                          <span class="line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">
                            {node().summary}
                          </span>
                        </Show>
                        <Show
                          when={
                            props.density !== "compact" &&
                            (node().outputKey ||
                              node().ifLabel ||
                              node().perItem)
                          }
                        >
                          <div class="mt-0.5 flex flex-wrap gap-1">
                            <Show when={node().outputKey}>
                              <span class="rounded bg-emerald-500/15 px-1.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                                → {node().outputKey}
                              </span>
                            </Show>
                            <Show when={node().ifLabel}>
                              <span class="rounded bg-amber-500/15 px-1.5 font-mono text-[10px] text-amber-700 dark:text-amber-400">
                                if {node().ifLabel}
                              </span>
                            </Show>
                            <Show when={node().perItem}>
                              <span class="rounded bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
                                per item
                              </span>
                            </Show>
                          </div>
                        </Show>

                        {/* Context lens footer: what this step reads (incoming)
                            and the key it adds (context modification). */}
                        <Show when={props.showContext && props.context}>
                          {(() => {
                            const nc = () => props.context!.nodes[p.key]
                            const reads = () => new Set(nc()?.reads ?? [])
                            const avail = () => nc()?.available ?? []
                            const shown = () => avail().slice(0, 4)
                            const extra = () => avail().length - shown().length
                            return (
                              <div class="mt-1 flex flex-wrap items-center gap-1 border-t border-border/50 pt-1">
                                <Show
                                  when={avail().length > 0}
                                  fallback={
                                    <span class="text-[9.5px] italic text-muted-foreground">
                                      no inputs
                                    </span>
                                  }
                                >
                                  <For each={shown()}>
                                    {(k) => (
                                      <span
                                        class="rounded px-1 font-mono text-[9.5px]"
                                        classList={{
                                          "bg-sky-500/20 text-sky-700 dark:text-sky-300":
                                            reads().has(k),
                                          "bg-muted/70 text-muted-foreground":
                                            !reads().has(k),
                                        }}
                                        title={
                                          reads().has(k)
                                            ? `reads ${k}`
                                            : `available: ${k}`
                                        }
                                      >
                                        {k}
                                      </span>
                                    )}
                                  </For>
                                  <Show when={extra() > 0}>
                                    <span class="text-[9.5px] text-muted-foreground">
                                      +{extra()}
                                    </span>
                                  </Show>
                                </Show>
                                <Show when={nc()?.produces}>
                                  <span class="text-[9.5px] text-muted-foreground">
                                    →
                                  </span>
                                  <span class="rounded bg-emerald-500/20 px-1 font-mono text-[9.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                                    +{nc()!.produces}
                                  </span>
                                </Show>
                              </div>
                            )
                          })()}
                        </Show>
                      </div>
                    </button>
                  )}
                </Show>
              )
            }}
          </For>

          {/* Out-ports (drag to connect) — editor only */}
          <Show when={!props.readOnly && props.onConnect}>
            <For each={model().order}>
              {(p) => (
                <div
                  class="absolute z-20 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-crosshair touch-none rounded-full border-2 border-primary bg-background opacity-0 shadow-sm transition-all duration-150 group-hover/canvas:opacity-100 hover:scale-150 hover:!bg-primary hover:shadow-md pointer-coarse:h-4 pointer-coarse:w-4 pointer-coarse:opacity-100"
                  classList={{
                    "!opacity-100":
                      dragFrom() === p.key || props.selectedKey === p.key,
                  }}
                  style={{
                    // Centered exactly on the midpoint of the node's bottom edge.
                    left: `${p.x + p.w / 2}px`,
                    top: `${p.y + p.h}px`,
                  }}
                  title="Drag to another step to connect (branch, loop, or run in parallel)"
                  onPointerDown={(ev) => startConnect(ev, p.key)}
                />
              )}
            </For>
          </Show>

          {/* "+" add-between handles on the linear spine — editor only */}
          <Show when={!props.readOnly && props.onAddAfter}>
            <For each={spinePairs(model().spine)}>
              {([aKey]) => {
                const a = () => model().placed.get(aKey)
                return (
                  <Show when={a()}>
                    {(pa) => (
                      <button
                        type="button"
                        class="absolute z-10 flex -translate-x-1/2 items-center justify-center rounded-full border border-dashed border-border bg-background text-muted-foreground opacity-0 transition-all group-hover/canvas:opacity-80 pointer-coarse:opacity-80 hover:!border-solid hover:!border-primary hover:!bg-primary hover:!text-primary-foreground hover:!opacity-100 focus-visible:opacity-100"
                        style={{
                          left: `${pa().x + pa().w / 2}px`,
                          top: `${pa().y + pa().h + dims().gapY / 2 - 11}px`,
                          width: "22px",
                          height: "22px",
                        }}
                        aria-label="Add a step here"
                        onClick={() => props.onAddAfter?.(aKey)}
                      >
                        <Plus size={14} />
                      </button>
                    )}
                  </Show>
                )
              }}
            </For>
          </Show>

          {/* Live connect preview — drawn ABOVE the node cards (z-40) so the
              edge you're pulling stays visible even as it crosses over nodes. */}
          <Show when={dragPath()}>
            <svg
              class="pointer-events-none absolute inset-0 z-40 overflow-visible"
              width={model().width}
              height={model().height}
              aria-hidden="true"
            >
              <path
                d={dragPath()}
                fill="none"
                stroke="var(--primary)"
                stroke-width="2.5"
                stroke-dasharray="5 4"
                marker-end="url(#rc-arrow)"
              />
            </svg>
          </Show>

          {/* Connect popover — rendered inside the canvas so its absolute
              coordinates match the layout space the drop point was measured in
              (the canvas is centered via mx-auto within the scroll container). */}
          <Show when={pending()}>
            {(p) => (
              <ConnectPopover
                x={p().x}
                y={p().y}
                contextKeys={props.contextKeys ?? []}
                onCancel={() => setPending(null)}
                onConfirm={confirmConnect}
              />
            )}
          </Show>
        </div>
      </Show>

      {/* Live drag ghost — the actual card following the pointer while
          reordering, so the drag reads as moving the real element. */}
      <Show when={ghost() && reorderKey()}>
        {(_) => {
          const vm = () => vmByKey().get(reorderKey()!)
          return (
            <Show when={vm()}>
              {(node) => (
                <div
                  class="pointer-events-none fixed z-[60] flex flex-col gap-0.5 overflow-hidden rounded-xl border border-primary bg-background py-2 pl-3.5 pr-3 shadow-2xl"
                  style={{
                    left: `${ghost()!.x - 24}px`,
                    top: `${ghost()!.y - 16}px`,
                    width: `${dims().nodeW}px`,
                    transform: "rotate(-1.5deg)",
                  }}
                >
                  <span
                    class="absolute inset-y-0 left-0 w-1"
                    style={{ background: KIND_ACCENT[node().kind] }}
                  />
                  <span
                    class="font-mono text-[9.5px] font-bold uppercase tracking-wide"
                    style={{ color: KIND_ACCENT[node().kind] }}
                  >
                    {KIND_LABEL[node().kind]}
                  </span>
                  <span class="truncate text-[13.5px] font-semibold leading-tight">
                    {node().name}
                  </span>
                </div>
              )}
            </Show>
          )
        }}
      </Show>
    </div>
  )
}

// stepConditionLabel summarizes a step/guard condition for a chip or edge label.
function stepConditionLabel(c: StepCondition | null | undefined): string {
  if (!c || !c.key) return ""
  return VALUELESS_CONDITION_OPS.has(c.op)
    ? `${c.key} ${c.op}`
    : `${c.key} ${c.op} ${c.value}`.trim()
}

// recipeStepSummary is the one-line description shown on a node card.
function recipeStepSummary(s: RecipeStep): string {
  switch (s.kind) {
    case "agentic":
      return s.goal
    case "script":
      return s.script.split("\n").find((l) => l.trim()) ?? s.script
    case "router":
      return "Routes to the branches below"
    case "fanout":
      return s.control?.subGoal || "Runs a sub-goal over each item"
    case "subrecipe":
      return s.control?.recipeId
        ? `Calls recipe ${s.control.recipeId}`
        : "Calls another recipe"
    default:
      return ""
  }
}

// recipeToCanvasNodes / recipeToCanvasEdges build the read-only canvas VMs from a
// persisted recipe, so the detail + run views render the exact same canvas the
// editor does (edge ids are carried through so a run's taken-path highlights).
export function recipeToCanvasNodes(recipe: Recipe): CanvasNodeVM[] {
  return (recipe.steps ?? []).map((s) => ({
    key: s.id,
    kind: s.kind,
    name: s.name || "Untitled step",
    summary: recipeStepSummary(s),
    outputKey: s.outputKey || undefined,
    ifLabel: stepConditionLabel(s.condition) || undefined,
    perItem: s.kind === "fanout",
  }))
}

export function recipeToCanvasEdges(recipe: Recipe): CanvasEdgeVM[] {
  return (recipe.edges ?? []).map((e) => ({
    id: e.id || undefined,
    from: e.fromStepId,
    to: e.toStepId,
    kind: e.kind,
    guardLabel: stepConditionLabel(e.guard) || undefined,
    maxIterations: e.maxIterations || undefined,
  }))
}

// spinePairs returns consecutive [a, b] key pairs of the linear spine so an "+"
// handle can sit between each adjacent node.
function spinePairs(spine: string[]): [string, string][] {
  const out: [string, string][] = []
  for (let i = 0; i < spine.length - 1; i++) out.push([spine[i], spine[i + 1]])
  return out
}

const selectClass =
  "h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

// ConnectPopover picks the edge kind for a just-drawn connection, and — for
// branch/loop_back — a guard (and a loop cap). Confirming emits the edge.
const ConnectPopover: Component<{
  x: number
  y: number
  contextKeys: string[]
  onCancel: () => void
  onConfirm: (
    kind: EdgeKind,
    guard: StepCondition | null,
    maxIterations: number
  ) => void
}> = (props) => {
  const [kind, setKind] = createSignal<EdgeKind | null>(null)
  const [key, setKey] = createSignal("")
  const [op, setOp] = createSignal<ConditionOp>("truthy")
  const [value, setValue] = createSignal("")
  const [max, setMax] = createSignal(3)

  const needsGuard = () => kind() === "branch" || kind() === "loop_back"
  const buildGuard = (): StepCondition | null =>
    needsGuard() && key().trim()
      ? {
          key: key().trim(),
          op: op(),
          value: VALUELESS_CONDITION_OPS.has(op()) ? "" : value(),
          otherwise: "skip",
        }
      : null

  const pick = (k: EdgeKind) => {
    // seq/parallel need no guard — emit immediately.
    if (k === "seq" || k === "parallel") {
      props.onConfirm(k, null, 0)
      return
    }
    setKind(k)
  }

  return (
    <div
      class="absolute z-30 flex w-56 flex-col gap-1 rounded-xl border border-border-strong bg-popover p-2 shadow-xl"
      style={{
        left: `${Math.max(4, props.x)}px`,
        top: `${props.y}px`,
      }}
      role="menu"
    >
      <Show
        when={!kind()}
        fallback={
          <div class="flex flex-col gap-2 p-1">
            <p class="text-xs font-medium">
              {kind() === "loop_back"
                ? "Loop back while…"
                : "Take this branch if…"}
            </p>
            <ContextKeyPicker
              value={key()}
              keys={props.contextKeys}
              onChange={setKey}
              placeholder="context key (e.g. review.score)"
              class={selectClass + " w-full"}
            />
            <div class="flex gap-1">
              <select
                class={selectClass + " flex-1"}
                value={op()}
                onChange={(e) => setOp(e.currentTarget.value as ConditionOp)}
              >
                <For each={CONDITION_OPS}>
                  {(o) => <option value={o}>{o}</option>}
                </For>
              </select>
              <Show when={!VALUELESS_CONDITION_OPS.has(op())}>
                <input
                  class={selectClass + " w-20"}
                  placeholder="value"
                  value={value()}
                  onInput={(e) => setValue(e.currentTarget.value)}
                />
              </Show>
            </div>
            <Show when={kind() === "loop_back"}>
              <label class="flex items-center gap-1.5 text-xs text-muted-foreground">
                Max iterations
                <input
                  type="number"
                  class={selectClass + " w-16"}
                  value={max()}
                  onInput={(e) => setMax(Number(e.currentTarget.value) || 1)}
                />
              </label>
            </Show>
            <div class="flex gap-1">
              <button
                type="button"
                class="flex-1 rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                disabled={!key().trim()}
                onClick={() => props.onConfirm(kind()!, buildGuard(), max())}
              >
                Connect
              </button>
              <button
                type="button"
                class="rounded-md border border-border px-2 py-1.5 text-xs hover:bg-muted"
                onClick={props.onCancel}
              >
                Cancel
              </button>
            </div>
          </div>
        }
      >
        <p class="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
          Connect as…
        </p>
        <For each={["seq", "branch", "loop_back", "parallel"] as EdgeKind[]}>
          {(k) => (
            <button
              type="button"
              class="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
              onClick={() => pick(k)}
            >
              <span
                class="flex h-5 w-5 items-center justify-center rounded font-mono text-xs font-bold"
                style={{
                  background:
                    k === "branch" || k === "loop_back"
                      ? "hsl(38 92% 55% / 0.2)"
                      : k === "parallel"
                        ? "hsl(160 60% 45% / 0.2)"
                        : "color-mix(in oklch, var(--muted-foreground) 18%, transparent)",
                }}
              >
                {k === "seq"
                  ? "→"
                  : k === "branch"
                    ? "?"
                    : k === "loop_back"
                      ? "↺"
                      : "⇉"}
              </span>
              {EDGE_KIND_LABEL[k]}
            </button>
          )}
        </For>
        <button
          type="button"
          class="mt-0.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
          onClick={props.onCancel}
        >
          Cancel
        </button>
      </Show>
    </div>
  )
}
