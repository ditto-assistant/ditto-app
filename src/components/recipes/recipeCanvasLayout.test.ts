import { describe, expect, it } from "vitest"

import type { EdgeKind } from "@/api/recipes"
import catalog from "@/simulator/fixtures/workflowTemplates.json"
import {
  canReach,
  type CanvasEdge,
  type CanvasNode,
  layoutRecipe,
  loopPath,
  loopRoutes,
  skipLanes,
  skipPath,
} from "./recipeCanvasLayout"

describe("layoutRecipe", () => {
  it("places branch/parallel siblings side-by-side on the same rank", () => {
    // plan forks to web + mem (parallel), which rejoin at brief.
    const nodes: CanvasNode[] = [
      { key: "plan", kind: "script" },
      { key: "web", kind: "script" },
      { key: "mem", kind: "script" },
      { key: "brief", kind: "agentic" },
    ]
    const edges: CanvasEdge[] = [
      { from: "plan", to: "web", kind: "parallel" },
      { from: "plan", to: "mem", kind: "parallel" },
      { from: "web", to: "brief", kind: "seq" },
      { from: "mem", to: "brief", kind: "seq" },
    ]
    const { placed } = layoutRecipe(nodes, edges)
    const web = placed.get("web")!
    const mem = placed.get("mem")!
    // Same rank (same vertical row), different lanes (distinct x) → side-by-side.
    expect(web.rank).toBe(mem.rank)
    expect(web.lane).not.toBe(mem.lane)
    expect(web.y).toBe(mem.y)
    expect(web.x).not.toBe(mem.x)
    // The fork parent sits above, the join child below.
    expect(placed.get("plan")!.rank).toBeLessThan(web.rank)
    expect(placed.get("brief")!.rank).toBeGreaterThan(web.rank)
  })

  it("lays a linear recipe (no edges) as a single centered column", () => {
    const nodes: CanvasNode[] = [
      { key: "a", kind: "script" },
      { key: "b", kind: "agentic" },
      { key: "c", kind: "script" },
    ]
    const { placed, spine } = layoutRecipe(nodes, [])
    const xs = new Set([...placed.values()].map((p) => p.x))
    expect(xs.size).toBe(1) // one column
    expect(spine).toEqual(["a", "b", "c"])
  })

  it("stays bounded on a cyclic graph instead of exploding vertically", () => {
    // An 8-node ring of seq edges (a→b→…→h→a) has no valid topological rank.
    // The relaxation must not ratchet ranks up unboundedly.
    const keys = ["a", "b", "c", "d", "e", "f", "g", "h"]
    const nodes: CanvasNode[] = keys.map((k) => ({ key: k, kind: "script" }))
    const edges: CanvasEdge[] = keys.map((k, i) => ({
      from: k,
      to: keys[(i + 1) % keys.length],
      kind: "seq" as EdgeKind,
    }))
    const { height, order } = layoutRecipe(nodes, edges)
    const maxRank = Math.max(...order.map((p) => p.rank))
    // Every rank must stay below the node count — no ratcheting past n.
    expect(maxRank).toBeLessThan(nodes.length)
    // Height stays in a sane range (would be ~9000px if it exploded).
    expect(height).toBeLessThan(2000)
  })

  it("ignores a self-edge (a→a) instead of pushing ranks by node count", () => {
    const nodes: CanvasNode[] = [
      { key: "a", kind: "script" },
      { key: "b", kind: "script" },
    ]
    const edges: CanvasEdge[] = [
      { from: "a", to: "a", kind: "seq" },
      { from: "a", to: "b", kind: "seq" },
    ]
    const { placed } = layoutRecipe(nodes, edges)
    expect(placed.get("a")!.rank).toBe(0)
    expect(placed.get("b")!.rank).toBe(1)
  })

  it("compacts ranks to contiguous integers (no empty vertical bands)", () => {
    // Two disjoint forward chains: a→b and c→d. Ranks used are {0,1}; there must
    // be no gap that reserves an empty node-height band.
    const nodes: CanvasNode[] = [
      { key: "a", kind: "script" },
      { key: "b", kind: "script" },
      { key: "c", kind: "script" },
      { key: "d", kind: "script" },
    ]
    const edges: CanvasEdge[] = [
      { from: "a", to: "b", kind: "seq" },
      { from: "c", to: "d", kind: "seq" },
    ]
    const { order } = layoutRecipe(nodes, edges)
    const ranks = [...new Set(order.map((p) => p.rank))].sort((x, y) => x - y)
    // Contiguous from 0 with step 1.
    ranks.forEach((r, i) => expect(r).toBe(i))
  })
})

describe("canReach", () => {
  const edges: CanvasEdge[] = [
    { from: "a", to: "b", kind: "seq" },
    { from: "b", to: "c", kind: "seq" },
    { from: "c", to: "a", kind: "loop_back" },
  ]

  it("follows forward edges transitively", () => {
    expect(canReach(edges, "a", "c")).toBe(true)
    expect(canReach(edges, "a", "b")).toBe(true)
  })

  it("does not traverse loop_back edges", () => {
    // c only reaches a via a loop_back, which must be ignored.
    expect(canReach(edges, "c", "a")).toBe(false)
  })

  it("detects that connecting c→a (seq) would close a cycle", () => {
    // a already reaches c, so a new forward c→a would form a cycle.
    expect(canReach(edges, "a", "c")).toBe(true)
  })
})

// The backend catalog, as exported into the simulator fixture.
describe("workflow templates", () => {
  // The templates that branch, loop or fan out: the ones the canvas lays out.
  const workflows = catalog.templates.filter(
    (t) =>
      (t.spec.edges?.length ?? 0) > 0 ||
      (t.spec.steps ?? []).some((s) => s.kind === "fanout")
  )

  it("exist and each declares graph edges", () => {
    expect(workflows.length).toBeGreaterThan(0)
    // At least the branch/loop/parallel showcases carry explicit edges (the
    // fan-out one is intentionally a linear chain around a single fanout node).
    expect(workflows.some((t) => (t.spec.edges?.length ?? 0) > 0)).toBe(true)
  })

  it("every edge references a real step key", () => {
    for (const t of workflows) {
      const keys = new Set(
        (t.spec.steps ?? []).map((s) => (s as { key?: string }).key)
      )
      for (const e of (t.spec as { edges?: { from: string; to: string }[] })
        .edges ?? []) {
        expect(keys.has(e.from), `${t.label}: edge from ${e.from}`).toBe(true)
        expect(keys.has(e.to), `${t.label}: edge to ${e.to}`).toBe(true)
      }
    }
  })
})

describe("connections that pass a step (DITTO-4946)", () => {
  const nodes = ["a", "b", "c", "d"].map((key) => ({
    key,
    kind: "agentic" as const,
  }))
  const spine = [
    { from: "a", to: "b", kind: "seq" as const },
    { from: "b", to: "c", kind: "seq" as const },
    { from: "c", to: "d", kind: "seq" as const },
  ]
  const skip = (from: string, to: string) => ({
    from,
    to,
    kind: "branch" as const,
  })

  it("run and carry their label right of the cards they pass", () => {
    const edges = [...spine, skip("a", "c")]
    const layout = layoutRecipe(nodes, edges)
    const lanes = skipLanes(layout, edges)
    const b = layout.placed.get("b")!
    expect([...lanes.keys()]).toEqual(["a>c"])
    const lane = lanes.get("a>c")!
    expect(lane.x).toBeGreaterThan(b.x + b.w)

    const path = skipPath(
      layout.placed.get("a")!,
      layout.placed.get("c")!,
      lane.x,
      layout.dims.gapY
    )
    // Straight down the lane for the whole height of the card it passes.
    const [, from, to] = path.match(/([\d.]+) L [\d.]+ ([\d.]+)/)!
    expect(Number(from)).toBeLessThanOrEqual(b.y)
    expect(Number(to)).toBeGreaterThanOrEqual(b.y + b.h)
  })

  it("get their own lanes and label heights when they pass the same step", () => {
    const edges = [...spine, skip("a", "c"), skip("a", "d"), skip("b", "d")]
    const lanes = [...skipLanes(layoutRecipe(nodes, edges), edges).values()]
    expect(lanes).toHaveLength(3)
    for (const [i, p] of lanes.entries())
      for (const q of lanes.slice(i + 1)) {
        expect(Math.abs(p.x - q.x)).toBeGreaterThanOrEqual(24)
        expect(Math.abs(p.labelY - q.labelY)).toBeGreaterThan(40)
      }
  })
})

describe("loops that pass a step (DITTO-4964)", () => {
  const nodes = ["a", "b", "c", "d"].map((key) => ({
    key,
    kind: "agentic" as const,
  }))
  const spine = [
    { from: "a", to: "b", kind: "seq" as const },
    { from: "b", to: "c", kind: "seq" as const },
    { from: "c", to: "d", kind: "seq" as const },
  ]
  const loop = (from: string, to: string) => ({
    from,
    to,
    kind: "loop_back" as const,
  })
  const routesOf = (...loops: ReturnType<typeof loop>[]) => {
    const edges = [...spine, ...loops]
    const layout = layoutRecipe(nodes, edges)
    return { layout, routes: loopRoutes(layout, edges) }
  }

  it("run left of the cards they pass", () => {
    const { layout, routes } = routesOf(loop("c", "a"))
    const route = routes.get("c>a")!
    const [a, b, c] = ["a", "b", "c"].map((k) => layout.placed.get(k)!)
    expect(route.passes).toBe(true)
    expect(route.x).toBeLessThan(b.x)
    // The line is straight for the whole height of the card it passes.
    const [, from, to] = loopPath(c, a, route).match(
      /, -?[\d.]+ ([\d.]+) L -?[\d.]+ ([\d.]+) Q/
    )!
    expect(Number(from)).toBeGreaterThanOrEqual(b.y + b.h)
    expect(Number(to)).toBeLessThanOrEqual(b.y)
  })

  it("clear parallel steps they pass", () => {
    const wide = [
      { from: "a", to: "b", kind: "parallel" as const },
      { from: "a", to: "c", kind: "parallel" as const },
      { from: "b", to: "d", kind: "seq" as const },
      { from: "c", to: "d", kind: "seq" as const },
      loop("d", "a"),
    ]
    const layout = layoutRecipe(nodes, wide)
    expect(loopRoutes(layout, wide).get("d>a")!.x).toBeLessThan(
      Math.min(...layout.order.map((n) => n.x))
    )
  })

  it("leave a loop between neighbours in the gap between its cards", () => {
    const { layout, routes } = routesOf(loop("b", "a"), loop("c", "a"))
    const short = routes.get("b>a")!
    const [a, b] = ["a", "b"].map((k) => layout.placed.get(k)!)
    expect(short.passes).toBe(false)
    expect(short.labelY).toBe((a.y + a.h + b.y) / 2)
    // The one around it clears the short loop's remove button too.
    expect(routes.get("c>a")!.x).toBeLessThan(short.x - 24)
  })

  it("get their own lanes and label heights when they overlap", () => {
    const { routes } = routesOf(loop("d", "a"), loop("c", "a"), loop("d", "b"))
    const all = [...routes.values()]
    expect(all).toHaveLength(3)
    for (const [i, p] of all.entries())
      for (const q of all.slice(i + 1)) {
        expect(Math.abs(p.x - q.x)).toBeGreaterThanOrEqual(24)
        expect(Math.abs(p.labelY - q.labelY)).toBeGreaterThan(40)
      }
    // The longest runs outside the others.
    expect(routes.get("d>a")!.x).toBe(Math.min(...all.map((l) => l.x)))
  })
})
