import { describe, expect, it } from "vitest"
import { renameAnswer } from "./renameAnswer"

const graph = () => ({
  steps: [
    {
      condition: { key: "triage.go" },
      inputMapping: '{"triage.go": "triage.go", "deep": "triage.go.why"',
      control: { sourceKey: "triage.go", inputMap: { x: "triage.going" } },
    },
  ],
  edges: [
    { from: "decide", guard: { key: "triage.go" } },
    { from: "other", guard: { key: " triage.go.why" } },
    { from: "other", guard: { key: "triage.going" } },
  ],
})

describe("renameAnswer", () => {
  it("changes every path that names the answer, and nothing that only starts like it", () => {
    const g = graph()
    renameAnswer(g, "triage.go", "triage.act")
    expect(g.edges.map((e) => e.guard.key)).toEqual([
      "triage.act",
      "triage.act.why",
      "triage.going",
    ])
    expect(g.steps[0]).toEqual({
      condition: { key: "triage.act" },
      // Still half-typed, and the local name is the person's own.
      inputMapping: '{"triage.go": "triage.act", "deep": "triage.act.why"',
      control: { sourceKey: "triage.act", inputMap: { x: "triage.going" } },
    })
  })

  it("changes only the step's own branches when the name is shared", () => {
    const g = graph()
    renameAnswer(g, "triage.go", "triage.act", "decide")
    const want = graph()
    want.edges[0].guard.key = "triage.act"
    expect(g).toEqual(want)
  })
})
