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
  gapY: 16,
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
