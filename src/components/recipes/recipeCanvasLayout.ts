import type { EdgeKind, NodeKind } from "@/api/recipes"

/**
 * recipeCanvasLayout is the single auto-layout pass behind the unified recipe
 * canvas. It turns a recipe's nodes + typed edges into absolute boxes for the
 * HTML node cards and geometry for the SVG edge layer — the same model that the
 * editor, the read-only detail view, and the run monitor all render.
 *
 * The axis is VERTICAL (top→bottom): a linear recipe lays out as a single
 * centered column that reads like a step list; a router spreads its branch
 * targets into side-by-side lanes that rejoin downstream; a loop_back edge is
 * excluded from ranking so it draws as a returning arc. No coordinates are ever
 * stored — position is always derived from topology.
 */

export interface CanvasNode {
  key: string
  kind: NodeKind
}

export interface CanvasEdge {
  from: string
  to: string
  kind: EdgeKind
}

export interface PlacedNode {
  key: string
  x: number
  y: number
  w: number
  h: number
  rank: number
  lane: number
}

export interface CanvasDims {
  nodeW: number
  nodeH: number
  gapX: number
  gapY: number
  padX: number
  padY: number
}

export interface CanvasLayout {
  placed: Map<string, PlacedNode>
  order: PlacedNode[]
  width: number
  height: number
  dims: CanvasDims
  /**
   * spine is the implicit linear chain (position order) used for the "+ add
   * between" handles and drag-reorder. It is only meaningful for a linear
   * recipe (no explicit edges); an explicit graph returns an empty spine.
   */
  spine: string[]
}

export const CANVAS_DIMS: CanvasDims = {
  nodeW: 244,
  nodeH: 92,
  gapX: 40,
  gapY: 52,
  padX: 44,
  padY: 32,
}

export const COMPACT_DIMS: CanvasDims = {
  nodeW: 340,
  nodeH: 46,
  gapX: 40,
  // Room for the 22px "+" between two cards.
  gapY: 28,
  padX: 44,
  padY: 28,
}

/**
 * canReach returns true if `to` is reachable from `from` by following forward
 * (non-loop_back) edges. Used to detect when adding a new forward edge from→to
 * would close a cycle (i.e. `to` can already reach `from`), so the connect UI
 * can offer only a loop_back instead of a rank-breaking forward edge.
 */
export function canReach(
  edges: CanvasEdge[],
  from: string,
  to: string
): boolean {
  if (from === to) return true
  const adj = new Map<string, string[]>()
  for (const e of edges) {
    if (e.kind === "loop_back" || e.from === e.to) continue
    const arr = adj.get(e.from) ?? []
    arr.push(e.to)
    adj.set(e.from, arr)
  }
  const seen = new Set<string>()
  const stack = [from]
  while (stack.length) {
    const cur = stack.pop()!
    if (cur === to) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    for (const next of adj.get(cur) ?? []) stack.push(next)
  }
  return false
}

/**
 * layoutRecipe places nodes on the canvas. `nodes` order is the recipe's
 * position order; `edges` are the explicit typed edges (empty = linear chain).
 */
export function layoutRecipe(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  dims: CanvasDims = CANVAS_DIMS,
  // Extra blank space reserved on the LEFT of the canvas so loop-back arcs and
  // their labels (which bend to negative x relative to a node) stay inside the
  // scrollable extent instead of being clipped by overflow-auto. Every node x
  // and the total width are shifted right by this amount.
  leftGutter = 0
): CanvasLayout {
  const placed = new Map<string, PlacedNode>()
  if (nodes.length === 0) {
    return {
      placed,
      order: [],
      width: dims.padX * 2 + leftGutter,
      height: dims.padY * 2,
      dims,
      spine: [],
    }
  }

  const ids = nodes.map((n) => n.key)
  const idSet = new Set(ids)
  const linear = edges.length === 0

  // Rank (vertical layer) via longest-path over forward edges. For a linear
  // recipe with no edges, the rank is simply the position index.
  const rank = new Map<string, number>()
  ids.forEach((id) => rank.set(id, 0))
  if (linear) {
    ids.forEach((id, i) => rank.set(id, i))
  } else {
    // Only rank over forward edges whose BOTH endpoints exist and that aren't
    // self-loops (a→a would otherwise ratchet a node's rank up by nodes.length
    // and blow the canvas vertically). loop_back edges never rank.
    const forward = edges.filter(
      (e) =>
        e.kind !== "loop_back" &&
        e.from !== e.to &&
        idSet.has(e.from) &&
        idSet.has(e.to)
    )
    // Longest-path relaxation. If the graph has a cycle the relaxation never
    // converges, so we hard-cap iterations at nodes.length and clamp every rank
    // to < nodes.length. A cycle should be prevented upstream (the connect
    // popover disables edges that would form one), but this keeps a stray cycle
    // from producing thousands of px of dead vertical space.
    for (let iter = 0; iter < nodes.length; iter++) {
      let changed = false
      for (const e of forward) {
        const a = rank.get(e.from) ?? 0
        const b = rank.get(e.to) ?? 0
        if (b < a + 1 && a + 1 < nodes.length) {
          rank.set(e.to, a + 1)
          changed = true
        }
      }
      if (!changed) break
    }
  }

  // Compact ranks to contiguous integers (0,1,2,…): a non-linear graph can leave
  // gaps (e.g. every node jumped to rank 2 with nothing at rank 1), and an empty
  // rank would otherwise reserve a full node-height band of blank canvas.
  if (!linear) {
    const used = [...new Set(ids.map((id) => rank.get(id) ?? 0))].sort(
      (a, b) => a - b
    )
    const remap = new Map<number, number>()
    used.forEach((r, i) => remap.set(r, i))
    ids.forEach((id) => rank.set(id, remap.get(rank.get(id) ?? 0) ?? 0))
  }

  // Group nodes by rank, preserving position order for stable lanes.
  const byRank = new Map<number, CanvasNode[]>()
  for (const n of nodes) {
    const r = rank.get(n.key) ?? 0
    if (!byRank.has(r)) byRank.set(r, [])
    byRank.get(r)!.push(n)
  }

  const maxLaneCount = Math.max(...[...byRank.values()].map((g) => g.length))
  const fullWidth =
    dims.padX * 2 + maxLaneCount * dims.nodeW + (maxLaneCount - 1) * dims.gapX
  const centerX = fullWidth / 2

  const order: PlacedNode[] = []
  for (const [r, group] of [...byRank.entries()].sort((a, b) => a[0] - b[0])) {
    // Center each rank's group of nodes horizontally so branches stay balanced.
    const groupW = group.length * dims.nodeW + (group.length - 1) * dims.gapX
    const startX = centerX - groupW / 2
    group.forEach((node, lane) => {
      const p: PlacedNode = {
        key: node.key,
        x: leftGutter + startX + lane * (dims.nodeW + dims.gapX),
        y: dims.padY + r * (dims.nodeH + dims.gapY),
        w: dims.nodeW,
        h: dims.nodeH,
        rank: r,
        lane,
      }
      placed.set(node.key, p)
      order.push(p)
    })
  }

  const maxRank = Math.max(...ids.map((id) => rank.get(id) ?? 0))
  const height =
    dims.padY * 2 + (maxRank + 1) * dims.nodeH + maxRank * dims.gapY

  return {
    placed,
    order,
    width: fullWidth + leftGutter,
    height,
    dims,
    spine: linear ? ids : [],
  }
}

export interface SkipLane {
  // The vertical line's x, clear of every card the connection passes.
  x: number
  // Where the label or remove button sits on that line.
  labelY: number
}

const SKIP_LANE_OFFSET = 28
const SKIP_LANE_GAP = 24

/**
 * skipLanes gives each forward edge that passes one or more ranks a vertical
 * lane to the right of the cards in between, keyed "from>to". Edges that pass
 * the same ranks get lanes side by side, with their labels at different heights.
 */
export function skipLanes(
  layout: CanvasLayout,
  edges: CanvasEdge[]
): Map<string, SkipLane> {
  const skips = edges
    .filter((e) => e.kind !== "loop_back")
    .flatMap((e) => {
      const a = layout.placed.get(e.from)
      const b = layout.placed.get(e.to)
      return a && b && b.rank - a.rank > 1
        ? [{ id: `${e.from}>${e.to}`, a, b }]
        : []
    })
    .sort((p, q) => p.a.rank + p.b.rank - (q.a.rank + q.b.rank))
  type Skip = (typeof skips)[number]
  // Sharing a gap counts too: both lines run through it.
  const overlap = (p: Skip, q: Skip) =>
    p.a.rank < q.b.rank && q.a.rank < p.b.rank

  const lanes = new Map<string, SkipLane>()
  skips.forEach((s, i) => {
    const passed = layout.order.filter(
      (n) => n.rank > s.a.rank && n.rank < s.b.rank
    )
    let x = Math.max(...passed.map((n) => n.x + n.w)) + SKIP_LANE_OFFSET
    const taken = skips
      .slice(0, i)
      .filter((o) => overlap(o, s))
      .map((o) => lanes.get(o.id)!.x)
      .sort((p, q) => p - q)
    for (const other of taken)
      if (Math.abs(other - x) < SKIP_LANE_GAP) x = other + SKIP_LANE_GAP

    const group = skips.filter((o) => overlap(o, s))
    const top = s.a.y + s.a.h
    const share = (group.indexOf(s) + 1) / (group.length + 1)
    lanes.set(s.id, { x, labelY: top + (s.b.y - top) * share })
  })
  return lanes
}

/**
 * skipPath draws an edge down its lane. Both bends stay inside the gap between
 * two ranks, so the line never runs behind a card.
 */
export function skipPath(
  a: PlacedNode,
  b: PlacedNode,
  laneX: number,
  gapY: number
): string {
  const x1 = a.x + a.w / 2
  const y1 = a.y + a.h
  const x2 = b.x + b.w / 2
  const y2 = b.y
  return (
    `M ${x1} ${y1} C ${x1} ${y1 + gapY}, ${laneX} ${y1}, ${laneX} ${y1 + gapY} ` +
    `L ${laneX} ${y2 - gapY} C ${laneX} ${y2}, ${x2} ${y2 - gapY}, ${x2} ${y2}`
  )
}

export interface LoopRoute {
  // How far left the loop reaches: a curve's bend, or the vertical line's x.
  x: number
  labelY: number
  // It passes one or more ranks, so it runs beside them with its label outside.
  passes: boolean
}

const LOOP_BEND_OFFSET = 30
// Clears a neighbouring loop's remove button, which sits left of its bend.
const LOOP_LANE_CLEARANCE = 34
const LOOP_CORNER = 24

/**
 * loopRoutes places every loop left of the cards, keyed "from>to". A loop
 * between neighbouring ranks curves out, with its label in the gap between the
 * two cards. A loop that passes a rank has no such gap, so it gets a lane left
 * of everything it passes and its label goes left of that.
 */
export function loopRoutes(
  layout: CanvasLayout,
  edges: CanvasEdge[]
): Map<string, LoopRoute> {
  const loops = edges
    .filter((e) => e.kind === "loop_back")
    .flatMap((e) => {
      const from = layout.placed.get(e.from)
      const to = layout.placed.get(e.to)
      if (!from || !to) return []
      const [top, bottom] = from.rank < to.rank ? [from, to] : [to, from]
      return [{ id: `${e.from}>${e.to}`, top, bottom }]
    })
  type Loop = (typeof loops)[number]
  const passes = (l: Loop) => l.bottom.rank - l.top.rank > 1
  // Sharing an end counts too: both lines reach the side of that card.
  const overlap = (p: Loop, q: Loop) =>
    p.top.rank <= q.bottom.rank && q.top.rank <= p.bottom.rank

  const routes = new Map<string, LoopRoute>()
  const short = loops.filter((l) => !passes(l))
  short.forEach((l, i) => {
    routes.set(l.id, {
      x: Math.min(l.top.x, l.bottom.x) - (LOOP_BEND_OFFSET + SKIP_LANE_GAP * i),
      labelY: (l.top.y + l.bottom.y + l.top.h) / 2,
      passes: false,
    })
  })

  // Shortest first, so a loop around another one runs outside it.
  const long = loops
    .filter(passes)
    .sort((p, q) => p.bottom.rank - p.top.rank - (q.bottom.rank - q.top.rank))
  const byHeight = [...long].sort(
    (p, q) => p.top.rank + p.bottom.rank - (q.top.rank + q.bottom.rank)
  )
  long.forEach((l, i) => {
    const beside = layout.order.filter(
      (n) => n.rank >= l.top.rank && n.rank <= l.bottom.rank
    )
    const x = Math.min(
      ...beside.map((n) => n.x - SKIP_LANE_OFFSET),
      ...short
        .filter((o) => overlap(o, l))
        .map((o) => routes.get(o.id)!.x - LOOP_LANE_CLEARANCE),
      ...long
        .slice(0, i)
        .filter((o) => overlap(o, l))
        .map((o) => routes.get(o.id)!.x - SKIP_LANE_GAP)
    )
    const group = byHeight.filter((o) => overlap(o, l))
    const start = l.top.y + l.top.h / 2
    const end = l.bottom.y + l.bottom.h / 2
    const share = (group.indexOf(l) + 1) / (group.length + 1)
    routes.set(l.id, { x, labelY: start + (end - start) * share, passes: true })
  })
  return routes
}

/** loopPath draws a loop from the side of one card back to the side of another. */
export function loopPath(
  from: PlacedNode,
  to: PlacedNode,
  route: LoopRoute
): string {
  const x1 = from.x + 6
  const y1 = from.y + from.h / 2
  const x2 = to.x + 6
  const y2 = to.y + to.h / 2
  const { x } = route
  if (!route.passes)
    return `M ${x1} ${y1} C ${x} ${y1}, ${x} ${y2}, ${x2} ${y2}`
  const turn = y2 < y1 ? -LOOP_CORNER : LOOP_CORNER
  return (
    `M ${x1} ${y1} L ${x + LOOP_CORNER} ${y1} Q ${x} ${y1}, ${x} ${y1 + turn} ` +
    `L ${x} ${y2 - turn} Q ${x} ${y2}, ${x + LOOP_CORNER} ${y2} L ${x2} ${y2}`
  )
}
