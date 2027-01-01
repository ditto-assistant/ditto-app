import { calledWorkflowText } from "@/components/recipes/recipeLabels"
import { stepDescription } from "@/components/recipes/stepDescription"
import { goalWithInputLabels } from "@/components/workflows/workflowInputs"
import {
  CheckCircle2,
  Circle,
  CircleDot,
  Code2,
  GitBranch,
  Layers,
  MessageCircleQuestion,
  Plus,
  Scale,
  Sparkles,
  Workflow,
  X,
  XCircle,
} from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import type { JSX } from "@solidjs/web"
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
import { msg, T, useT, Var } from "@/i18n"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { toast } from "@/lib/toast"
import {
  canReach,
  CANVAS_DIMS,
  type CanvasEdge,
  type CanvasNode,
  COMPACT_DIMS,
  layoutRecipe,
  loopPath,
  loopRoutes,
  type PlacedNode,
  skipLanes,
  skipPath,
} from "./recipeCanvasLayout"
import { ContextKeyPicker } from "./ContextKeyPicker"
import {
  CONDITION_OP_LABELS,
  conditionText,
  conditionValueProblem,
} from "./conditionText"
import { UnknownKeyNote } from "./UnknownKeyNote"
import { routesExclusively } from "./recipeBranch"
import { checkSidewaysDrop } from "./recipeParallel"
import {
  type ConditionRead,
  parallelNote,
  planParallel,
  tiedNote,
} from "./recipeParallelPlan"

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
  // The full sentence behind a shortened costLabel, shown as its tooltip.
  costTitle?: string
  perItem?: boolean
}

export interface CanvasEdgeVM {
  id?: string
  from: string
  to: string
  kind: EdgeKind
  guardLabel?: string
  // Structured guard (optional) — when the parent supplies it, re-dragging an
  // existing connection can pre-fill the popover's key/op/value controls.
  guard?: StepCondition | null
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

// Room right of a lane for its label (max-w-[9.5rem]) and remove button.
const SKIP_LABEL_ROOM = 196
const SKIP_BUTTON_ROOM = 20
// Room left of a loop: the narrower label (max-w-[7rem]) and remove button of
// one that passes a step, or just the button.
const LOOP_LABEL_ROOM = 146
const LOOP_BUTTON_ROOM = 44

const CONTEXT_FOOTER_H = 30 // extra card height when the Context lens is on

// Kind accents mirror RecipeGraphView so the editor and the detail graph read
// identically. Fixed hues (theme-neutral); node fill/border come from theme.
const KIND_ACCENT: Record<NodeKind, string> = {
  agentic: "hsl(221 83% 60%)",
  script: "hsl(160 60% 45%)",
  router: "hsl(38 92% 55%)",
  fanout: "hsl(271 70% 62%)",
  subrecipe: "hsl(199 89% 55%)",
  ask: "hsl(330 70% 60%)",
  decision: "hsl(25 90% 56%)",
}
const KIND_LABEL: Record<NodeKind, string> = {
  agentic: msg("AI"),
  script: msg("Code"),
  router: msg("Route"),
  fanout: msg("Fan out"),
  subrecipe: msg("Sub-workflow"),
  ask: msg("Question"),
  decision: msg("Decision"),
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
  ask: MessageCircleQuestion,
  decision: Scale,
}

const EDGE_KIND_LABEL: Record<EdgeKind, string> = {
  seq: msg("Next step"),
  branch: msg("Branch if…"),
  loop_back: msg("Loop back"),
  parallel: msg("Parallel"),
}

const hasEdgeLabel = (e: CanvasEdgeVM) =>
  !!e.guardLabel || e.kind === "loop_back"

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
  // Drop a node onto another node's row to run them in parallel: the dragged
  // node forks from the target's predecessor and rejoins at its successor.
  onMakeParallel?: (draggedKey: string, targetKey: string) => void
  // Which steps' results the conditions check, so no move runs one too early.
  conditionReads?: ConditionRead[]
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
  const t = useT()
  // Below 1024px the Settings styles give every button a 44px touch target, so
  // the "+" between two cards needs the taller gap there, as on touch screens.
  const largeTargets = useMediaQuery("(max-width: 1023px), (pointer: coarse)")
  const isPhone = useMediaQuery("(max-width: 639px)")
  const listDims = () => ({
    ...COMPACT_DIMS,
    gapY: largeTargets() ? CANVAS_DIMS.gapY : COMPACT_DIMS.gapY,
    // The wide list card would run past the edge of a phone's canvas.
    nodeW: isPhone() ? CANVAS_DIMS.nodeW : COMPACT_DIMS.nodeW,
  })
  const dims = () => {
    const base = props.density === "compact" ? listDims() : CANVAS_DIMS
    const reserved = base.nodeH + (props.showContext ? CONTEXT_FOOTER_H : 0)
    // Cards share one height, so a card with more lines than the layout
    // reserves (a two-line goal, wrapped chips) makes room for all of them.
    return { ...base, nodeH: Math.max(reserved, contentH()) }
  }

  // The tallest card's content, plus its border. The content's own height never
  // depends on the card's, so measuring it can't feed back into itself.
  const [contentH, setContentH] = createSignal(0)
  const cardContents = new Set<HTMLElement>()
  const contentObserver =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(() => {
          let tallest = 0
          for (const el of cardContents) {
            if (el.isConnected) tallest = Math.max(tallest, el.offsetHeight)
            else {
              cardContents.delete(el)
              contentObserver?.unobserve(el)
            }
          }
          setContentH(tallest > 0 ? tallest + 2 : 0)
        })
  const watchCardContent = (el: HTMLElement) => {
    cardContents.add(el)
    contentObserver?.observe(el)
  }
  onCleanup(() => contentObserver?.disconnect())

  const model = createMemo(() => {
    const nodes: CanvasNode[] = props.nodes.map((n) => ({
      key: n.key,
      kind: n.kind,
    }))
    const edges: CanvasEdge[] = props.edges
      .filter((e) => e.from && e.to)
      .map((e) => ({ from: e.from, to: e.to, kind: e.kind }))
    // Loops run left of the cards, so the cards move right to make room.
    let gutter = 0
    for (const loop of loopRoutes(
      layoutRecipe(nodes, edges, dims()),
      edges
    ).values())
      gutter = Math.max(
        gutter,
        (loop.passes ? LOOP_LABEL_ROOM : LOOP_BUTTON_ROOM) - loop.x
      )
    const layout = layoutRecipe(nodes, edges, dims(), gutter)
    // Connections that pass a step run beside it; make room for them.
    const lanes = skipLanes(layout, edges)
    let width = layout.width
    for (const e of props.edges) {
      const lane = lanes.get(`${e.from}>${e.to}`)
      if (lane)
        width = Math.max(
          width,
          lane.x + (hasEdgeLabel(e) ? SKIP_LABEL_ROOM : SKIP_BUTTON_ROOM)
        )
    }
    return { ...layout, width, lanes, loops: loopRoutes(layout, edges) }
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

  // Stable identity for an edge VM so a keyed <For> reconciles by id instead of
  // by the freshly-allocated object reference (a background refetch / any store
  // write otherwise tears down and rebuilds every edge path + label). Not the
  // <Key> from @solid-primitives: its rows never see a changed item, so cards
  // kept their first position.
  const edgeKey = (e: CanvasEdgeVM) =>
    e.id ?? `${e.from}>${e.to}>${e.kind}${e.implicit ? ":i" : ""}`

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
  // Target node whose row the dragged node will join as a parallel step (drop
  // sideways onto a row); mutually exclusive with dropIndex (drop between rows to
  // reorder). Null when neither drop zone is active.
  const [parallelTarget, setParallelTarget] = createSignal<string | null>(null)

  // Why the dragged step can't go beside the target, shown before and after the
  // drop. Null when it can.
  const [parallelRefusal, setParallelRefusal] = createSignal<string | null>(
    null
  )
  const sidewaysDrop = (dragged: string, target: string) =>
    checkSidewaysDrop(
      renderEdges(),
      dragged,
      target,
      (key) => vmByKey().get(key)?.kind,
      props.conditionReads
    )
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
  const laneOf = (e: CanvasEdgeVM) =>
    e.kind === "loop_back" ? undefined : model().lanes.get(`${e.from}>${e.to}`)
  const loopOf = (e: CanvasEdgeVM) =>
    e.kind === "loop_back" ? model().loops.get(`${e.from}>${e.to}`) : undefined
  const edgePath = (e: CanvasEdgeVM): string => {
    const a = model().placed.get(e.from)
    const b = model().placed.get(e.to)
    if (!a || !b) return ""
    const loop = loopOf(e)
    if (loop) return loopPath(a, b, loop)
    const lane = laneOf(e)
    return lane ? skipPath(a, b, lane.x, dims().gapY) : seqPath(a, b)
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

  type RunState = "idle" | "failed" | "active" | "done" | "pending"
  const nodeState = (key: string): RunState => {
    const h = props.highlight
    if (!h) return "idle"
    if (h.failedNodeIds?.has(key)) return "failed"
    if (h.activeNodeIds?.has(key)) return "active"
    if (h.doneNodeIds?.has(key)) return "done"
    return "pending"
  }
  // Run-state conveyed by icon + text label, not color alone (a11y).
  const RUN_STATE_META: Record<
    Exclude<RunState, "idle">,
    { label: string; icon: Component<{ size?: number; class?: string }> }
  > = {
    done: { label: msg("Completed"), icon: CheckCircle2 },
    failed: { label: msg("Failed"), icon: XCircle },
    active: { label: msg("Running"), icon: CircleDot },
    pending: { label: msg("Pending"), icon: Circle },
  }

  // A spoken description of a node's connections for screen readers, wired via
  // aria-describedby so an SR user hears how the step is wired without needing
  // the (aria-hidden) SVG edge layer.
  const connectionsText = (key: string): string => {
    const nameOf = (k: string) => vmByKey().get(k)?.name || k
    // The drawn edges, so a linear workflow's implicit spine counts too.
    const outs = renderEdges().filter((e) => e.from === key)
    const ins = renderEdges().filter((e) => e.to === key)
    const parts: string[] = []
    for (const e of outs) {
      const verbTemplate =
        e.kind === "loop_back"
          ? msg("loops back to {{name}}")
          : e.kind === "branch"
            ? msg("branches to {{name}}")
            : e.kind === "parallel"
              ? msg("starts {{name}} alongside its other next steps")
              : msg("continues to {{name}}")
      parts.push(
        `${t(verbTemplate, { name: nameOf(e.to) })}${
          e.guardLabel
            ? ` ${t(msg("if {{guard}}"), { guard: e.guardLabel })}`
            : ""
        }`
      )
    }
    for (const e of ins)
      parts.push(t(msg("follows {{name}}"), { name: nameOf(e.from) }))
    if (parts.length) return parts.join("; ")
    // A lone step has nothing to connect to; "not yet connected" read as a fault.
    return props.nodes.length > 1 ? t(msg("not yet connected")) : ""
  }

  // Where an edge's delete button and label go. `side` marks one that runs
  // beside the steps: a loop on the left ("outside" when it passes a step, so its
  // label goes left of the line), or one that passes a step on the right.
  const edgeMid = (e: CanvasEdgeVM) => {
    const a = model().placed.get(e.from)
    const b = model().placed.get(e.to)
    if (!a || !b) return { x: 0, y: 0, side: undefined }
    const loop = loopOf(e)
    if (loop)
      return {
        x: loop.x,
        y: loop.labelY,
        side: loop.passes ? ("outside" as const) : ("left" as const),
      }
    const lane = laneOf(e)
    if (lane) return { x: lane.x, y: lane.labelY, side: "right" as const }
    return {
      x: (a.x + a.w / 2 + b.x + b.w / 2) / 2,
      y: (a.y + a.h + b.y) / 2,
      side: undefined,
    }
  }

  const nodeKeyOf = (p: PlacedNode) => p.key
  const canSelectEdge = (e: CanvasEdgeVM) =>
    !e.implicit && !props.readOnly && !!props.onSelectEdge
  const canRemoveEdges = () => !props.readOnly && !!props.onRemoveEdge
  const removeEdgeLabel = (e: CanvasEdgeVM) =>
    t(msg("Remove connection from {{from}} to {{to}}"), {
      from: vmByKey().get(e.from)?.name ?? e.from,
      to: vmByKey().get(e.to)?.name ?? e.to,
    })

  // A single active-drag teardown so an in-flight drag is always cleaned up on
  // unmount (window listeners would otherwise leak). Each drag registers its
  // teardown here; the teardown clears it.
  let activeDragTeardown: (() => void) | null = null
  onCleanup(() => activeDragTeardown?.())

  // Pure hit-test: which node box contains this canvas-space point. Replaces
  // document.elementsFromPoint (which forces a layout flush on every call) with
  // a scan over boxes the layout already computed.
  const nodeAtCanvasPoint = (cx: number, cy: number): string | null => {
    for (const p of model().order) {
      if (cx >= p.x && cx <= p.x + p.w && cy >= p.y && cy <= p.y + p.h)
        return p.key
    }
    return null
  }

  const startConnect = (ev: PointerEvent, from: string) => {
    if (props.readOnly) return
    ev.preventDefault()
    ev.stopPropagation()
    setDragFrom(from)
    const target = ev.currentTarget as HTMLElement
    const pointerId = ev.pointerId
    target.setPointerCapture(pointerId)

    // rAF-throttle the move handler so we do at most one path/hover update per
    // frame instead of one per (unbounded) pointermove event.
    let raf = 0
    let lastMove: PointerEvent | null = null
    const applyMove = () => {
      raf = 0
      const e = lastMove
      if (!e) return
      const rect = canvasRef?.getBoundingClientRect()
      const a = model().placed.get(from)
      if (!rect || !a) return
      const x1 = a.x + a.w / 2
      const y1 = a.y + a.h
      const cx = e.clientX - rect.left
      const cy = e.clientY - rect.top
      const my = (y1 + cy) / 2
      setDragPath(`M ${x1} ${y1} C ${x1} ${my}, ${cx} ${my}, ${cx} ${cy}`)
      const over = nodeAtCanvasPoint(cx, cy)
      setHoverTarget(over && over !== from ? over : null)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      lastMove = e
      if (!raf) raf = requestAnimationFrame(applyMove)
    }
    const teardown = () => {
      if (raf) cancelAnimationFrame(raf)
      try {
        target.releasePointerCapture(pointerId)
      } catch {
        /* pointer already released */
      }
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", cancel)
      activeDragTeardown = null
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      teardown()
      const rect = canvasRef?.getBoundingClientRect()
      const over = rect
        ? nodeAtCanvasPoint(e.clientX - rect.left, e.clientY - rect.top)
        : null
      setDragFrom(null)
      setDragPath("")
      setHoverTarget(null)
      if (over && over !== from && rect) {
        // Clamp the popover origin inside the scrollable canvas extent so it is
        // never opened off-screen on either axis.
        const px = Math.min(
          Math.max(4, e.clientX - rect.left),
          Math.max(4, model().width - 264)
        )
        const py = Math.min(
          Math.max(4, e.clientY - rect.top),
          Math.max(4, model().height - 260)
        )
        setPending({ from, to: over, x: px, y: py })
      }
    }
    const cancel = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      teardown()
      setDragFrom(null)
      setDragPath("")
      setHoverTarget(null)
    }
    activeDragTeardown = teardown
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", cancel)
  }

  const confirmConnect = (
    kind: EdgeKind,
    guard: StepCondition | null,
    maxIterations: number
  ) => {
    const p = pending()
    if (p) props.onConnect?.(p.from, p.to, kind, guard, maxIterations)
    setPending(null)
    if (p) focusNode(p.from)
  }
  // The popover's button is gone once it closes; go back to the step the
  // connection starts from instead of the top of the page.
  const focusNode = (key: string) =>
    queueMicrotask(() =>
      canvasRef
        ?.querySelector<HTMLElement>(`[data-node-key="${CSS.escape(key)}"]`)
        ?.focus({ preventScroll: true })
    )

  // --- drag-to-reorder (linear spine) ---
  // Dragging a node vertically past the 5px threshold reorders its position; a
  // drop indicator shows where it will land. Below the threshold it's a click
  // (select). Only meaningful when the recipe is a linear chain.
  const startReorder = (ev: PointerEvent, key: string) => {
    if (props.readOnly) return
    const spine = model().spine
    const canReorder = !!props.onReorder && spine.length >= 2
    const canParallel = !!props.onMakeParallel && model().order.length >= 2
    // Drag serves two drops: reorder (linear spine, drop between rows) and
    // make-parallel (drop sideways onto another row). Start if either applies.
    if (!canReorder && !canParallel) return
    const startY = ev.clientY
    const startX = ev.clientX
    const pointerId = ev.pointerId
    let dragging = false
    // Capture on the node button so move/up target it even off the canvas.
    const target = ev.currentTarget as HTMLElement
    try {
      target.setPointerCapture(pointerId)
    } catch {
      /* capture unsupported */
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      if (
        !dragging &&
        Math.abs(e.clientY - startY) < 5 &&
        Math.abs(e.clientX - startX) < 5
      )
        return
      dragging = true
      setReorderKey(key)
      setGhost({ x: e.clientX, y: e.clientY })
      const rect = canvasRef?.getBoundingClientRect()
      if (!rect) return
      const y = e.clientY - rect.top
      const x = e.clientX - rect.left
      // Prefer a make-parallel drop: pointer within a row's vertical band and to
      // the RIGHT of that row's node → the dragged node joins that row.
      if (canParallel) {
        let par: string | null = null
        let parX = -Infinity
        let refusal: string | null = null
        for (const p of model().order) {
          if (p.key === key) continue
          const inRow = y >= p.y && y <= p.y + p.h
          const besideRight = x > p.x + p.w * 0.75
          if (!inRow || !besideRight || p.x <= parX) continue
          const drop = sidewaysDrop(key, p.key)
          // Nothing to do beside this one (the first step, for example).
          if (!drop.ok && drop.reason === "never") continue
          par = p.key
          parX = p.x
          refusal = drop.ok
            ? null
            : tiedNote(vmByKey().get(drop.key)?.name || drop.key, t)
        }
        if (par) {
          setParallelTarget(par)
          setParallelRefusal(refusal)
          setDropIndex(null)
          return
        }
      }
      setParallelTarget(null)
      if (!canReorder) {
        setDropIndex(null)
        return
      }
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
    const teardown = () => {
      try {
        target.releasePointerCapture(pointerId)
      } catch {
        /* already released */
      }
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", cancel)
      activeDragTeardown = null
    }
    const finish = (commit: boolean) => {
      teardown()
      if (dragging) {
        // Suppress the trailing click on the source button. With no reliable
        // pointer-capture guarantee across browsers, reset on the next task so a
        // missed trailing click can't leave the flag stuck and swallow the next
        // node's click.
        clickSuppressed = true
        setTimeout(() => {
          clickSuppressed = false
        }, 0)
        if (commit) {
          const par = parallelTarget()
          const refusal = parallelRefusal()
          if (par && par !== key) {
            if (refusal) toast.info(refusal)
            else props.onMakeParallel?.(key, par)
          } else {
            const di = dropIndex()
            const from = spine.indexOf(key)
            if (di != null && di !== from && di !== from + 1) {
              // Removing the item shifts later indices left by one.
              props.onReorder?.(key, di > from ? di - 1 : di)
            }
          }
        }
      }
      setReorderKey(null)
      setDropIndex(null)
      setParallelTarget(null)
      setParallelRefusal(null)
      setGhost(null)
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      finish(true)
    }
    const cancel = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      finish(false)
    }
    activeDragTeardown = teardown
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", cancel)
  }

  // --- keyboard navigation ---
  // Arrow keys move FOCUS (roving tabindex) to the spatially nearest node in
  // that direction — they do not select, so the inspector isn't thrashed on
  // every hop. Enter/Space select via the button's native click. We only
  // preventDefault (swallowing page scroll) when a neighbor actually exists in
  // that direction.
  const DIRS: Record<string, [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  }
  const spatialNeighbor = (key: string, d: [number, number]): string | null => {
    const cur = model().placed.get(key)
    if (!cur) return null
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
    return best
  }
  const arrowNav = (e: KeyboardEvent, key: string) => {
    const d = DIRS[e.key]
    if (!d) return
    const best = spatialNeighbor(key, d)
    if (!best) return // no neighbor that way → let the arrow scroll the page
    e.preventDefault()
    const el = canvasRef?.querySelector<HTMLElement>(
      `[data-node-key="${best}"]`
    )
    el?.focus()
  }
  // Roving tabindex: exactly one node is in the tab order (the selected one, or
  // the first if nothing is selected), so Tab lands once and arrows move within.
  const rovingKey = createMemo(
    () => props.selectedKey ?? model().order[0]?.key ?? null
  )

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
          <p class="p-6 text-xs text-muted-foreground">
            <T>No steps yet.</T>
          </p>
        }
      >
        <div
          ref={(el) => (canvasRef = el)}
          class="relative mx-auto"
          role="list"
          aria-label={t(msg("Workflow steps"))}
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
            <For each={renderEdges()} keyed={edgeKey}>
              {(e) => {
                const selected = () =>
                  !e().implicit &&
                  props.selectedEdge === `${e().from}>${e().to}`
                return (
                  <g
                    opacity={hasHighlight() && !edgeTaken(e()) ? 0.25 : 1}
                    style={{ transition: "opacity .3s" }}
                  >
                    {/* Wide transparent hit area — click to select/edit a real
                        edge (implicit spine connectors aren't editable). */}
                    <Show when={canSelectEdge(e())}>
                      <path
                        d={edgePath(e())}
                        fill="none"
                        stroke="transparent"
                        stroke-width="16"
                        style={{
                          "pointer-events": "stroke",
                          cursor: "pointer",
                        }}
                        onClick={(ev) => {
                          ev.stopPropagation()
                          props.onSelectEdge?.(e().from, e().to)
                        }}
                      />
                    </Show>
                    <path
                      d={edgePath(e())}
                      fill="none"
                      stroke={selected() ? "var(--primary)" : edgeColor(e())}
                      stroke-width={edgeTaken(e()) || selected() ? 3 : 1.75}
                      stroke-dasharray={
                        e().kind === "branch" || e().kind === "loop_back"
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
          <For each={renderEdges()} keyed={edgeKey}>
            {(e) => (
              <Show when={hasEdgeLabel(e())}>
                {(() => {
                  const m = () => edgeMid(e())
                  const isSel = () =>
                    !e().implicit &&
                    props.selectedEdge === `${e().from}>${e().to}`
                  const col = () =>
                    isSel() ? "var(--primary)" : edgeColor(e())
                  const text = () =>
                    (e().kind === "loop_back"
                      ? `↺ ≤${e().maxIterations || 1} `
                      : "") + (e().guardLabel ?? "")
                  return (
                    <div
                      class={[
                        "pointer-events-none absolute z-[8] w-max",
                        {
                          // Loop labels sit at the bend in the left gutter, or
                          // left of the line when the loop passes a step, and
                          // the label of a connection that passes a step sits
                          // right of its line; both are left-aligned so they
                          // read outward into open space. In-gap labels are
                          // centered on the edge midpoint. The narrower loop
                          // label also stops short of the button on the
                          // connection down the middle.
                          "max-w-[8.5rem] -translate-y-1/2 text-left":
                            m().side === "left",
                          "-ml-1.5 max-w-[7rem] -translate-x-full -translate-y-1/2 text-left":
                            m().side === "outside",
                          "ml-1.5 max-w-[9.5rem] -translate-y-1/2 text-left":
                            m().side === "right",
                          "max-w-[9.5rem] -translate-x-1/2 -translate-y-1/2 text-center":
                            !m().side,
                        },
                      ]}
                      style={{
                        left: `${m().x}px`,
                        top: `${m().y + (m().side === "right" || m().side === "outside" ? 0 : labelDY(e()))}px`,
                      }}
                    >
                      <div
                        aria-hidden="true"
                        data-edge-label={`${e().from}>${e().to}`}
                        class={[
                          "break-words rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-tight shadow-sm",
                          {
                            "pointer-events-auto cursor-pointer":
                              canSelectEdge(e()),
                          },
                        ]}
                        onClick={() => {
                          if (canSelectEdge(e()))
                            props.onSelectEdge?.(e().from, e().to)
                        }}
                        style={{
                          color: col(),
                          "border-color": col(),
                          background:
                            "color-mix(in oklch, var(--card) 92%, transparent)",
                          opacity:
                            hasHighlight() && !edgeTaken(e()) ? "0.3" : "1",
                          transition: "opacity .3s",
                        }}
                        title={text().trim()}
                      >
                        {text().trim()}
                      </div>
                      {/* Beside the label, whose width isn't known up front. */}
                      <Show when={canRemoveEdges() && !e().implicit}>
                        <RemoveEdgeButton
                          class={`pointer-events-auto top-1/2 -translate-y-1/2 ${
                            m().side === "right"
                              ? "left-full ml-1"
                              : "right-full mr-1"
                          }`}
                          label={removeEdgeLabel(e())}
                          onClick={() => props.onRemoveEdge?.(e().from, e().to)}
                        />
                      </Show>
                    </div>
                  )
                })()}
              </Show>
            )}
          </For>

          {/* Screen-reader edge list — the SVG edge layer is aria-hidden, so
              this gives keyboard/SR users a way to select (edit) a connection's
              guard/loop cap. Visually hidden; visual users click the edge. */}
          <Show when={props.onSelectEdge}>
            <ul class="sr-only">
              <For each={props.edges}>
                {(e) => (
                  <li>
                    <button
                      type="button"
                      onClick={() => props.onSelectEdge?.(e.from, e.to)}
                    >
                      {`${t(
                        msg("Edit {{kind}} connection from {{from}} to {{to}}"),
                        {
                          kind: t(EDGE_KIND_LABEL[e.kind]),
                          from: vmByKey().get(e.from)?.name ?? e.from,
                          to: vmByKey().get(e.to)?.name ?? e.to,
                        }
                      )}${
                        e.guardLabel
                          ? ` ${t(msg("when {{guard}}"), { guard: e.guardLabel })}`
                          : ""
                      }`}
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>

          {/* Edge delete handles (editor only). A labelled edge has its own,
              beside the label. */}
          <Show when={canRemoveEdges()}>
            <For
              each={props.edges.filter((e) => !hasEdgeLabel(e))}
              keyed={edgeKey}
            >
              {(e) => {
                const m = () => edgeMid(e())
                return (
                  <RemoveEdgeButton
                    class="z-10"
                    style={{
                      left: `${m().x - 10}px`,
                      top: `${m().y - 10}px`,
                    }}
                    label={removeEdgeLabel(e())}
                    onClick={() => props.onRemoveEdge?.(e().from, e().to)}
                  />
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

          {/* Make-parallel placeholder: a dashed node outline in the target's
              row, showing where the dragged node will land as a parallel step. */}
          <Show when={parallelTarget()}>
            {(tk) => (
              <Show when={model().placed.get(tk())}>
                {(t) => (
                  <div
                    class={[
                      "pointer-events-none absolute z-20 flex items-center justify-center rounded-xl border-2 border-dashed",
                      parallelRefusal()
                        ? "border-border-strong bg-background px-3"
                        : "border-primary bg-primary/10",
                    ]}
                    style={{
                      left: `${t().x + dims().nodeW + dims().gapX}px`,
                      top: `${t().y}px`,
                      width: `${dims().nodeW}px`,
                      height: `${t().h}px`,
                    }}
                  >
                    <Show
                      when={parallelRefusal()}
                      fallback={
                        <span class="rounded bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
                          <T>Parallel step</T>
                        </span>
                      }
                    >
                      {(why) => (
                        <span class="min-w-0 break-words text-center text-xs text-muted-foreground">
                          {why()}
                        </span>
                      )}
                    </Show>
                  </div>
                )}
              </Show>
            )}
          </Show>

          {/* Nodes — keyed by stable node key so a store write / background
              refetch reuses each card's DOM instead of tearing the whole list
              down (which recreates every node + edge on every keystroke). */}
          <For each={model().order} keyed={nodeKeyOf}>
            {(p) => {
              const key = p().key // stable within this keyed <For> entry
              const vm = () => vmByKey().get(key)
              const st = () => nodeState(key)
              const iters = () => props.highlight?.iterations?.[key] ?? 0
              return (
                <Show when={vm()}>
                  {(node) => (
                    <button
                      type="button"
                      role="listitem"
                      data-node-key={key}
                      tabindex={rovingKey() === key ? 0 : -1}
                      aria-describedby={`rc-desc-${key}`}
                      aria-current={st() === "active" ? "step" : undefined}
                      class={[
                        "group/node absolute flex flex-col overflow-hidden rounded-xl border bg-background text-left shadow-sm transition-all hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        {
                          "border-primary ring-2 ring-ring":
                            props.selectedKey === key,
                          "border-border": props.selectedKey !== key,
                          "border-primary/70": hoverTarget() === key,
                          "!border-emerald-500": st() === "done",
                          "!border-destructive": st() === "failed",
                          "!border-primary shadow-lg": st() === "active",
                          "opacity-60": st() === "pending",
                          "z-30 opacity-50 shadow-xl": reorderKey() === key,
                          // Highlight the row being joined during a parallel drag.
                          "!border-primary ring-2 ring-primary/50":
                            parallelTarget() === key,
                          "cursor-grab":
                            !props.readOnly &&
                            model().order.length > 1 &&
                            (!!props.onReorder || !!props.onMakeParallel),
                        },
                      ]}
                      style={{
                        left: `${p().x}px`,
                        top: `${p().y}px`,
                        width: `${p().w}px`,
                        // Fixed height (not min-height) so the port/"+"/drop
                        // affordances — pinned at the layout height — always line
                        // up with the card edge. nodeH is at least the tallest
                        // card's content, so nothing is clipped.
                        height: `${p().h}px`,
                        // Only claim the touch gesture when the canvas is
                        // editable; a read-only run/detail view must stay
                        // vertically scrollable on touch.
                        "touch-action": props.readOnly ? undefined : "none",
                      }}
                      onPointerDown={(ev) => startReorder(ev, key)}
                      onKeyDown={(ev) => arrowNav(ev, key)}
                      onClick={() => {
                        if (clickSuppressed) {
                          clickSuppressed = false
                          return
                        }
                        props.onSelect?.(key)
                      }}
                    >
                      {/* SR-only wiring description (aria-describedby target). */}
                      <span id={`rc-desc-${key}`} class="sr-only">
                        {`${
                          connectionsText(key)
                            ? t(msg("{{kind}} step. {{connections}}."), {
                                kind: t(KIND_LABEL[node().kind]),
                                connections: connectionsText(key),
                              })
                            : t(msg("{{kind}} step."), {
                                kind: t(KIND_LABEL[node().kind]),
                              })
                        }${
                          st() !== "idle"
                            ? ` ${t(msg("Status: {{status}}."), {
                                status: t(
                                  RUN_STATE_META[
                                    st() as Exclude<RunState, "idle">
                                  ].label
                                ),
                              })}`
                            : ""
                        }`}
                      </span>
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
                        ref={watchCardContent}
                        class={[
                          "flex shrink-0 flex-col gap-0.5 py-2 pl-3.5 pr-3",
                          { "py-1.5": props.density === "compact" },
                        ]}
                      >
                        <div class="flex items-center gap-1.5">
                          <span
                            class="flex shrink-0 items-center gap-1 font-mono text-[9.5px] font-bold uppercase tracking-wide"
                            style={{ color: KIND_ACCENT[node().kind] }}
                          >
                            {(() => {
                              const Icon = KIND_ICON[node().kind]
                              return <Icon size={12} />
                            })()}
                            {t(KIND_LABEL[node().kind])}
                          </span>
                          {/* Run-state icon (not color alone) with an SR label. */}
                          <Show when={st() !== "idle"}>
                            {(() => {
                              const meta = () =>
                                RUN_STATE_META[
                                  st() as Exclude<RunState, "idle">
                                ]
                              const Icon = meta().icon
                              return (
                                <span
                                  class={[
                                    "flex items-center",
                                    {
                                      "text-emerald-500": st() === "done",
                                      "text-destructive": st() === "failed",
                                      "text-primary": st() === "active",
                                      "text-muted-foreground":
                                        st() === "pending",
                                    },
                                  ]}
                                  role="img"
                                  aria-label={t(meta().label)}
                                  title={t(meta().label)}
                                >
                                  <Icon size={13} />
                                </span>
                              )
                            })()}
                          </Show>
                          <Show when={node().costLabel}>
                            <span
                              class="ml-auto min-w-0 truncate font-mono text-[10px] tabular-nums text-muted-foreground"
                              title={node().costTitle}
                            >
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
                            ((!props.readOnly && node().outputKey) ||
                              node().ifLabel ||
                              node().perItem)
                          }
                        >
                          <div class="mt-0.5 flex flex-wrap gap-1">
                            <Show when={!props.readOnly && node().outputKey}>
                              <span class="rounded bg-emerald-500/15 px-1.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                                → {node().outputKey}
                              </span>
                            </Show>
                            <Show when={node().ifLabel}>
                              <span class="rounded bg-amber-500/15 px-1.5 font-mono text-[10px] text-amber-700 dark:text-amber-400">
                                <T>
                                  if <Var>{node().ifLabel}</Var>
                                </T>
                              </span>
                            </Show>
                            <Show when={node().perItem}>
                              <span class="rounded bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
                                <T>per item</T>
                              </span>
                            </Show>
                          </div>
                        </Show>

                        {/* Context lens footer: what this step reads (incoming)
                            and the key it adds (context modification). */}
                        <Show when={props.showContext && props.context}>
                          {(() => {
                            const nc = () => props.context!.nodes[key]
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
                                      <T>no inputs</T>
                                    </span>
                                  }
                                >
                                  <For each={shown()}>
                                    {(k) => (
                                      <span
                                        class={[
                                          "rounded px-1 font-mono text-[9.5px]",
                                          {
                                            "bg-sky-500/20 text-sky-700 dark:text-sky-300":
                                              reads().has(k),
                                            "bg-muted/70 text-muted-foreground":
                                              !reads().has(k),
                                          },
                                        ]}
                                        title={
                                          reads().has(k)
                                            ? t(msg("reads {{key}}"), {
                                                key: k,
                                              })
                                            : t(msg("available: {{key}}"), {
                                                key: k,
                                              })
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

          {/* Out-ports (drag to connect) — editor only. Sits just left of the
              bottom-edge midpoint so it doesn't overlap the "+" add-step target
              (which is offset to the right + below and wins the z-order). */}
          <Show when={!props.readOnly && props.onConnect}>
            <For each={model().order} keyed={nodeKeyOf}>
              {(p) => {
                const key = p().key
                return (
                  <div
                    class={[
                      "absolute z-20 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-crosshair touch-none rounded-full border-2 border-primary bg-background opacity-0 shadow-sm transition-all duration-150 group-hover/canvas:opacity-100 hover:scale-150 hover:!bg-primary hover:shadow-md pointer-coarse:h-4 pointer-coarse:w-4 pointer-coarse:opacity-100",
                      {
                        "!opacity-100":
                          dragFrom() === key || props.selectedKey === key,
                      },
                    ]}
                    style={{
                      // Nudged left of center so it clears the "+" click target.
                      left: `${p().x + p().w / 2 - 16}px`,
                      top: `${p().y + p().h}px`,
                    }}
                    title={t(
                      msg(
                        "Drag to another step to connect (branch, loop, or run in parallel)"
                      )
                    )}
                    onPointerDown={(ev) => startConnect(ev, key)}
                  />
                )
              }}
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
                        class="group/add absolute z-30 flex size-[22px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full opacity-0 transition-opacity group-hover/canvas:opacity-80 hover:!opacity-100 focus-visible:opacity-100 max-lg:size-11 pointer-coarse:size-11 pointer-coarse:opacity-80"
                        style={{
                          left: `${pa().x + pa().w / 2}px`,
                          // Middle of the gap, clear of the out-port and of
                          // the next card.
                          top: `${pa().y + pa().h + dims().gapY / 2}px`,
                        }}
                        aria-label={t(msg("Add a step here"))}
                        onClick={() => props.onAddAfter?.(aKey)}
                      >
                        <span class="flex size-[22px] items-center justify-center rounded-full border border-dashed border-border bg-background text-muted-foreground transition-colors group-hover/add:border-solid group-hover/add:border-primary group-hover/add:bg-primary group-hover/add:text-primary-foreground">
                          <Plus size={14} />
                        </span>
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
            {(p) => {
              // Is this pair already connected? Then we're editing an existing
              // connection — pre-select its kind/guard and re-title accordingly.
              const existing = () =>
                props.edges.find((e) => e.from === p().from && e.to === p().to)
              // Which forward edge kinds are safe: a forward edge to a node that
              // already reaches `from` would create a cycle, so offer only a
              // loop_back in that case.
              const wouldCycle = () => canReach(props.edges, p().to, p().from)
              // What Parallel would do here, worked out from the drawn edges so
              // a linear workflow's implicit chain counts too.
              const parallel = createMemo(() => {
                const { from, to } = p()
                const plan = planParallel<CanvasEdgeVM>(
                  renderEdges(),
                  from,
                  to,
                  (key) => vmByKey().get(key)?.kind,
                  (a, b, kind) => ({ from: a, to: b, kind }),
                  props.conditionReads
                )
                return {
                  offered: plan.ok || plan.reason !== "never",
                  enabled: plan.ok,
                  note: parallelNote(
                    plan,
                    from,
                    to,
                    (key) => vmByKey().get(key)?.name || key,
                    t
                  ),
                }
              })
              return (
                <ConnectPopover
                  x={p().x}
                  y={p().y}
                  contextKeys={props.contextKeys ?? []}
                  existing={existing()}
                  wouldCycle={wouldCycle()}
                  parallel={parallel()}
                  addsRouter={
                    !routesExclusively(vmByKey().get(p().from)?.kind ?? "")
                  }
                  onCancel={() => {
                    setPending(null)
                    focusNode(p().from)
                  }}
                  onDismiss={() => setPending(null)}
                  onConfirm={confirmConnect}
                />
              )
            }}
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
                    {t(KIND_LABEL[node().kind])}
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

type TranslateFn = ReturnType<typeof useT>

// recipeStepSummary is the one-line description shown on a node card.
function recipeStepSummary(
  s: RecipeStep,
  t: TranslateFn,
  inputs: Recipe["inputSchema"] = [],
  workflowName?: (id: string) => string | undefined
): string {
  switch (s.kind) {
    case "agentic":
      // Input references read as the input's name, not code.
      return goalWithInputLabels(stepDescription(s, t), inputs)
    case "script":
      return stepDescription(s, t)
    case "router":
      return t(msg("Routes to the branches below"))
    case "decision":
      // The question it asks; its branches are drawn below it.
      return goalWithInputLabels(stepDescription(s, t), inputs)
    case "fanout":
      return s.control?.subGoal || t(msg("Runs a sub-goal over each item"))
    case "subrecipe":
      return calledWorkflowText(s.control?.recipeId, t, workflowName)
    default:
      return ""
  }
}

// recipeToCanvasNodes / recipeToCanvasEdges build the read-only canvas VMs from a
// persisted recipe, so the detail + run views render the exact same canvas the
// editor does (edge ids are carried through so a run's taken-path highlights).
export function recipeToCanvasNodes(
  recipe: Recipe,
  t: TranslateFn,
  workflowName?: (id: string) => string | undefined
): CanvasNodeVM[] {
  return (recipe.steps ?? []).map((s) => ({
    key: s.id,
    kind: s.kind,
    name: s.name || t(msg("Untitled step")),
    summary: recipeStepSummary(s, t, recipe.inputSchema, workflowName),
    outputKey: s.outputKey || undefined,
    ifLabel: conditionText(s.condition, t) || undefined,
    perItem: s.kind === "fanout",
  }))
}

export function recipeToCanvasEdges(
  recipe: Recipe,
  t: TranslateFn
): CanvasEdgeVM[] {
  return (recipe.edges ?? []).map((e) => ({
    id: e.id || undefined,
    from: e.fromStepId,
    to: e.toStepId,
    kind: e.kind,
    guardLabel: conditionText(e.guard, t) || undefined,
    maxIterations: e.maxIterations || undefined,
  }))
}

const RemoveEdgeButton: Component<{
  label: string
  class?: string
  style?: JSX.CSSProperties
  onClick: () => void
}> = (props) => (
  <button
    type="button"
    class={[
      "absolute flex h-5 w-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground opacity-0 shadow-sm transition-opacity hover:border-destructive hover:text-destructive focus-visible:opacity-100 group-hover/canvas:opacity-70 pointer-coarse:opacity-70",
      props.class,
    ]}
    style={props.style}
    aria-label={props.label}
    onClick={props.onClick}
  >
    <X size={12} />
  </button>
)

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
// branch/loop_back — a guard (and a loop cap). Confirming emits the edge. When
// the drop target already reaches the source over forward edges, only loop_back
// is offered (a forward edge there would create a cycle the layout can't rank).
const ConnectPopover: Component<{
  x: number
  y: number
  contextKeys: string[]
  existing?: CanvasEdgeVM
  wouldCycle: boolean
  // Whether the two steps can run that way, with what it does or why not.
  parallel: { offered: boolean; enabled: boolean; note: string }
  // The step can't pick a path itself, so a branch puts a router after it.
  addsRouter: boolean
  onCancel: () => void
  // Closed by a press elsewhere, which decides where focus goes.
  onDismiss: () => void
  onConfirm: (
    kind: EdgeKind,
    guard: StepCondition | null,
    maxIterations: number
  ) => void
}> = (props) => {
  const t = useT()
  const initialKind = props.existing?.kind ?? null
  const preGuarded = initialKind === "branch" || initialKind === "loop_back"
  const [kind, setKind] = createSignal<EdgeKind | null>(
    preGuarded ? initialKind : null
  )
  const [key, setKey] = createSignal(props.existing?.guard?.key ?? "")
  const [op, setOp] = createSignal<ConditionOp>(
    props.existing?.guard?.op ?? "truthy"
  )
  const [value, setValue] = createSignal(props.existing?.guard?.value ?? "")
  const [max, setMax] = createSignal(props.existing?.maxIterations ?? 3)

  // Only loop_back is safe when the connection would otherwise close a cycle.
  const availableKinds = (): EdgeKind[] =>
    props.wouldCycle
      ? ["loop_back"]
      : props.parallel.offered
        ? ["seq", "branch", "loop_back", "parallel"]
        : ["seq", "branch", "loop_back"]

  const title = () =>
    props.existing ? t(msg("Change this connection")) : t(msg("Connect as…"))

  const needsGuard = () => kind() === "branch" || kind() === "loop_back"
  const valueProblem = () =>
    conditionValueProblem({ op: op(), value: value() }, t)
  const buildGuard = (): StepCondition | null =>
    needsGuard() && key().trim()
      ? {
          key: key().trim(),
          op: op(),
          value: VALUELESS_CONDITION_OPS.has(op()) ? "" : value(),
          otherwise: "skip",
        }
      : null

  const parallelNoteId = createUniqueId()
  const isOff = (k: EdgeKind) => k === "parallel" && !props.parallel.enabled

  const pick = (k: EdgeKind) => {
    if (isOff(k)) return
    // seq/parallel need no guard — emit immediately.
    if (k === "seq" || k === "parallel") {
      props.onConfirm(k, null, 0)
      return
    }
    setKind(k)
    // The pressed button is gone now; carry on in the form that replaced it.
    focusFirstControl()
  }

  // Escape + outside-click close, mirroring ContextKeyPicker. Autofocus the
  // first control so keyboard users land inside the dialog immediately.
  let ref: HTMLDivElement | undefined
  const focusFirstControl = () =>
    queueMicrotask(() =>
      ref?.querySelector<HTMLElement>("button, input, select")?.focus()
    )
  const onDocPointer = (e: PointerEvent) => {
    if (ref && !ref.contains(e.target as Node)) props.onDismiss()
  }
  onSettled(() => {
    document.addEventListener("pointerdown", onDocPointer)
    focusFirstControl()
  })
  onCleanup(() => document.removeEventListener("pointerdown", onDocPointer))

  return (
    <div
      ref={(el) => (ref = el)}
      class="absolute z-30 flex w-64 flex-col gap-1 rounded-xl border border-border-strong bg-popover p-2 shadow-xl"
      style={{
        left: `${Math.max(4, props.x)}px`,
        top: `${Math.max(4, props.y)}px`,
      }}
      role="dialog"
      aria-label={title()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation()
          props.onCancel()
        }
      }}
    >
      <Show
        when={!kind()}
        fallback={
          <div class="flex flex-col gap-2 p-1">
            <p class="text-xs font-medium">
              {kind() === "loop_back" ? (
                <T>Loop back while…</T>
              ) : (
                <T>Take this branch if…</T>
              )}
            </p>
            <Show when={kind() === "branch" && props.addsRouter}>
              <p class="text-xs text-muted-foreground">
                <T>
                  A separate step does the choosing. If the check isn't met,
                  this path is skipped.
                </T>
              </p>
            </Show>
            <ContextKeyPicker
              value={key()}
              keys={props.contextKeys}
              onChange={setKey}
              label={t(msg("Step result or input to check"))}
              placeholder={t(msg("e.g. {{example}}"), {
                example: props.contextKeys[0] ?? "review.score",
              })}
              class={selectClass + " w-full"}
            />
            <div class="flex gap-1">
              <select
                class={selectClass + " min-w-0 flex-1"}
                aria-label={t(msg("Condition"))}
                value={op()}
                onChange={(e) => setOp(e.currentTarget.value as ConditionOp)}
              >
                <For each={CONDITION_OPS}>
                  {(o) => (
                    <option value={o}>{t(CONDITION_OP_LABELS[o])}</option>
                  )}
                </For>
              </select>
              <Show when={!VALUELESS_CONDITION_OPS.has(op())}>
                <input
                  class={selectClass + " w-20"}
                  aria-label={t(msg("Value"))}
                  placeholder={t(msg("value"))}
                  value={value()}
                  onInput={(e) => setValue(e.currentTarget.value)}
                />
              </Show>
            </div>
            <Show when={kind() === "loop_back"}>
              <label class="flex items-center gap-1.5 text-xs text-muted-foreground">
                <T>Repeat at most this many times</T>
                <input
                  type="number"
                  min="1"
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
                disabled={!key().trim() || !!valueProblem()}
                onClick={() => props.onConfirm(kind()!, buildGuard(), max())}
              >
                <T>Connect</T>
              </button>
              <button
                type="button"
                class="rounded-md border border-border px-2 py-1.5 text-xs hover:bg-muted"
                onClick={props.onCancel}
              >
                <T>Cancel</T>
              </button>
            </div>
            {/* Says why Connect is off, once there is something to check. */}
            <Show when={key().trim() && valueProblem()}>
              <p class="text-xs text-muted-foreground">{valueProblem()}</p>
            </Show>
            <UnknownKeyNote value={key()} keys={props.contextKeys} />
          </div>
        }
      >
        <p class="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
          {title()}
        </p>
        <Show when={props.wouldCycle}>
          <p class="mx-1 mb-1 rounded-md bg-amber-500/15 px-2 py-1 text-[10.5px] leading-snug text-amber-700 dark:text-amber-400">
            <T>
              That step already leads here, so a forward connection would create
              a loop. Add a
            </T>{" "}
            <span class="font-semibold">
              <T>loop back</T>
            </span>{" "}
            <T>instead.</T>
          </p>
        </Show>
        <For each={availableKinds()}>
          {(k) => (
            <button
              type="button"
              class={[
                "flex items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm",
                isOff(k) ? "cursor-not-allowed" : "hover:bg-muted",
              ]}
              aria-label={t(EDGE_KIND_LABEL[k])}
              aria-disabled={isOff(k) ? "true" : undefined}
              aria-describedby={k === "parallel" ? parallelNoteId : undefined}
              onClick={() => pick(k)}
            >
              <span
                class={[
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-xs font-bold",
                  { "opacity-50": isOff(k) },
                ]}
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
              <span class="min-w-0 break-words">
                <span class={{ "opacity-50": isOff(k) }}>
                  {t(EDGE_KIND_LABEL[k])}
                </span>
                <Show when={k === "parallel"}>
                  <span
                    id={parallelNoteId}
                    class="block text-xs text-muted-foreground"
                  >
                    {props.parallel.note}
                  </span>
                </Show>
              </span>
            </button>
          )}
        </For>
        <button
          type="button"
          class="mt-0.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
          onClick={props.onCancel}
        >
          <T>Cancel</T>
        </button>
      </Show>
    </div>
  )
}
