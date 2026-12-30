import { describe, expect, it } from "vitest"
import type { RecipeWriteSpec } from "@/api/recipes"
import { isGraphSpec, nodeSummary, specToCanvas, stepKey } from "./specCanvas"

const linear: RecipeWriteSpec = {
  name: "Linear",
  steps: [
    { name: "Fetch", kind: "agentic", key: "a", goal: "get data" },
    { name: "Format", kind: "script", key: "b", script: "return 1\nreturn 2" },
  ],
  edges: [{ from: "a", to: "b", kind: "seq" }],
}

const branchy: RecipeWriteSpec = {
  name: "Branchy",
  steps: [
    { name: "Gather", kind: "agentic", key: "g", goal: "research" },
    { name: "Enough?", kind: "router", key: "r" },
    { name: "Refine", kind: "agentic", key: "x", goal: "dig deeper" },
    { name: "Report", kind: "agentic", key: "p", goal: "write up" },
  ],
  edges: [
    { from: "g", to: "r", kind: "seq" },
    {
      from: "r",
      to: "x",
      kind: "branch",
      guard: { key: "findings", op: "falsy", value: "", otherwise: "skip" },
    },
    { from: "r", to: "p", kind: "branch" },
    { from: "x", to: "r", kind: "loop_back", maxIterations: 2 },
  ],
}

describe("stepKey", () => {
  it("prefers the explicit key and falls back to the index", () => {
    expect(stepKey({ name: "A", kind: "agentic", key: "aa" }, 3)).toBe("aa")
    expect(stepKey({ name: "A", kind: "agentic" }, 3)).toBe("3")
    // Whitespace-only keys are not usable as edge endpoints.
    expect(stepKey({ name: "A", kind: "agentic", key: "  " }, 1)).toBe("1")
  })
})

describe("isGraphSpec", () => {
  it("treats a spec with no edges as linear", () => {
    expect(isGraphSpec({ name: "n", steps: linear.steps })).toBe(false)
  })

  it("treats an explicit top-to-bottom spine as linear", () => {
    // The backend may send the spine explicitly; it carries no extra shape, so
    // the card should still render the cheaper numbered list.
    expect(isGraphSpec(linear)).toBe(false)
  })

  it("detects branching, looping and parallel shapes", () => {
    expect(isGraphSpec(branchy)).toBe(true)
  })

  it("detects a fork even when the edge count matches a spine", () => {
    expect(
      isGraphSpec({
        name: "fork",
        steps: [
          { name: "A", kind: "agentic", key: "a" },
          { name: "B", kind: "agentic", key: "b" },
          { name: "C", kind: "agentic", key: "c" },
        ],
        // Two edges, same count as a 3-node spine, but both leave "a".
        edges: [
          { from: "a", to: "b", kind: "parallel" },
          { from: "a", to: "c", kind: "parallel" },
        ],
      })
    ).toBe(true)
  })
})

const english = (text: string) => text

describe("specToCanvas", () => {
  it("maps every step to a node keyed for its edges", () => {
    const { nodes } = specToCanvas(branchy, english)
    expect(nodes.map((n) => n.key)).toEqual(["g", "r", "x", "p"])
    expect(nodes.map((n) => n.kind)).toEqual([
      "agentic",
      "router",
      "agentic",
      "agentic",
    ])
  })

  it("carries guards and loop caps onto the edges", () => {
    const { edges } = specToCanvas(branchy, english)
    expect(edges).toHaveLength(4)
    const branch = edges.find((e) => e.to === "x")
    expect(branch?.kind).toBe("branch")
    expect(branch?.guardLabel).toBe("findings is no or empty")
    const loop = edges.find((e) => e.kind === "loop_back")
    expect(loop?.maxIterations).toBe(2)
  })

  it("drops dangling edges instead of rendering them broken", () => {
    const { edges } = specToCanvas(
      {
        name: "dangling",
        steps: [{ name: "A", kind: "agentic", key: "a" }],
        edges: [{ from: "a", to: "ghost", kind: "seq" }],
      },
      english
    )
    expect(edges).toEqual([])
  })

  it("names untitled steps rather than rendering an empty card", () => {
    const { nodes } = specToCanvas(
      {
        name: "x",
        steps: [{ name: "   ", kind: "agentic", key: "a" }],
      },
      english
    )
    expect(nodes[0].name).toBe("Untitled step")
  })
})

describe("nodeSummary", () => {
  it("describes control nodes that have no goal or script", () => {
    expect(nodeSummary({ name: "R", kind: "router" })).toContain("Routes")
    expect(
      nodeSummary({
        name: "F",
        kind: "fanout",
        control: { subGoal: "summarize it" },
      })
    ).toBe("summarize it")
    expect(nodeSummary({ name: "F", kind: "fanout" })).toContain("each item")
  })

  it("uses the first meaningful line of a script", () => {
    expect(
      nodeSummary({ name: "S", kind: "script", script: "\n\nreturn 1" })
    ).toBe("return 1")
  })
})
