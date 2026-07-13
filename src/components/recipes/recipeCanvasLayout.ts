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
 * layoutRecipe places nodes on the canvas. `nodes` order is the recipe's
 * position order; `edges` are the explicit typed edges (empty = linear chain).
 */
export function layoutRecipe(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  dims: CanvasDims = CANVAS_DIMS
): CanvasLayout {
  const placed = new Map<string, PlacedNode>()
  if (nodes.length === 0) {
    return {
      placed,
      order: [],
      width: dims.padX * 2,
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
    const forward = edges.filter(
      (e) => e.kind !== "loop_back" && idSet.has(e.from) && idSet.has(e.to)
    )
    for (let iter = 0; iter < nodes.length; iter++) {
      let changed = false
      for (const e of forward) {
        const a = rank.get(e.from) ?? 0
        const b = rank.get(e.to) ?? 0
        if (b < a + 1) {
          rank.set(e.to, a + 1)
          changed = true
        }
      }
      if (!changed) break
    }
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
        x: startX + lane * (dims.nodeW + dims.gapX),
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
    width: fullWidth,
    height,
    dims,
    spine: linear ? ids : [],
  }
}
