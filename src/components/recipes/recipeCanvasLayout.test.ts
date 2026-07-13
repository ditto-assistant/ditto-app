import { describe, expect, it } from "vitest"

import { RECIPE_TEMPLATES } from "./recipeTemplates"
import {
  type CanvasEdge,
  type CanvasNode,
  layoutRecipe,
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
})

describe("workflow templates", () => {
  const workflows = RECIPE_TEMPLATES.filter((t) => t.category === "Workflows")

  it("exist and each declares graph edges", () => {
    expect(workflows.length).toBeGreaterThan(0)
    // At least the branch/loop/parallel showcases carry explicit edges (the
    // fan-out one is intentionally a linear chain around a single fanout node).
    expect(workflows.some((t) => (t.spec.edges?.length ?? 0) > 0)).toBe(true)
  })

  it("every edge references a real step key", () => {
    for (const t of workflows) {
      const keys = new Set((t.spec.steps ?? []).map((s) => s.key))
      for (const e of t.spec.edges ?? []) {
        expect(keys.has(e.from), `${t.label}: edge from ${e.from}`).toBe(true)
        expect(keys.has(e.to), `${t.label}: edge to ${e.to}`).toBe(true)
      }
    }
  })
})
