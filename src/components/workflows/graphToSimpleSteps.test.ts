import { describe, expect, it } from "vitest"
import type { RecipeEdgeSpec, RecipeStepSpec } from "@/api/recipes"
import { graphToSimpleSteps } from "./graphToSimpleSteps"
import { simpleStepsToSpec } from "./simpleStepSpec"

const step = (
  key: string,
  over: Partial<RecipeStepSpec> = {}
): RecipeStepSpec => ({ key, name: key, kind: "agentic", goal: key, ...over })
const edge = (
  from: string,
  to: string,
  kind: RecipeEdgeSpec["kind"] = "seq"
): RecipeEdgeSpec => ({ from, to, kind })
const flatten = (steps: RecipeStepSpec[], edges?: RecipeEdgeSpec[]) => {
  const { steps: out, ...rest } = graphToSimpleSteps({ name: "", steps, edges })
  return { ...rest, order: out.map((s) => s.name) }
}
const [a, b, c] = ["a", "b", "c"].map((k) => step(k))

describe("graphToSimpleSteps", () => {
  it("takes steps with no connections as they are listed", () => {
    expect(flatten([a, b, c], [])).toEqual({
      exact: true,
      dropped: [],
      order: ["a", "b", "c"],
    })
    expect(flatten([a]).exact).toBe(true)
  })

  it("follows a plain chain, however it is listed", () => {
    expect(flatten([a, b, c], [edge("c", "a"), edge("a", "b")])).toEqual({
      exact: true,
      dropped: [],
      order: ["c", "a", "b"],
    })
  })

  it.each([
    ["a loop", [edge("a", "b"), edge("b", "c"), edge("c", "a", "loop_back")]],
    ["a branch", [edge("a", "b", "branch"), edge("b", "c")]],
    ["steps side by side", [edge("a", "b"), edge("a", "c")]],
    ["a step nothing leads to", [edge("a", "b")]],
  ])("keeps the steps but says %s doesn't fit", (_, edges) => {
    expect(flatten([a, b, c], edges)).toEqual({
      exact: false,
      dropped: [],
      order: ["a", "b", "c"],
    })
  })

  it("does not hang on, or accept, a circle that isn't marked as a loop", () => {
    const flat = flatten([a, b, c], [edge("a", "b"), edge("b", "a")])
    expect(flat.exact).toBe(false)
    expect(flat.order).toHaveLength(3)
  })

  it("names the steps a list can't hold", () => {
    expect(
      flatten(
        [a, step("Pick", { kind: "router" }), b],
        [edge("a", "Pick"), edge("Pick", "b", "branch")]
      )
    ).toEqual({ exact: false, dropped: ["Pick"], order: ["a", "b"] })
  })

  it("carries what the list has no field for back to a save", () => {
    const kept: RecipeStepSpec = {
      id: "s1",
      name: "Find",
      kind: "agentic",
      goal: "Find it",
      model: "a-model",
      outputKey: "found",
      inputMapping: { topic: "inputs.topic" },
      autoApproveTools: ["send_mail"],
      allowedTools: ["search_web"],
      outputSchema: { type: "object" },
      suggestNextSteps: false,
      onError: "continue",
      condition: { key: "x", op: "exists", value: "", otherwise: "skip" },
      timeoutSeconds: 9,
      maxToolCalls: 8,
      maxTurns: 7,
      budgetMillicents: 6,
    }
    const { steps } = graphToSimpleSteps({ name: "", steps: [kept] })
    const list = steps.map((s) => ({ goal: "", script: "", ...s }))
    expect(simpleStepsToSpec(list)[0]).toMatchObject(kept)
  })

  it("leaves a step nobody named for the list to number", () => {
    const { steps } = graphToSimpleSteps({
      name: "",
      steps: [
        step("x", { name: "Step 1" }),
        step("y", { name: "Step 7" }),
        step("z", { name: "Step 3", id: "saved" }),
      ],
    })
    expect(steps.map((s) => s.name)).toEqual([undefined, "Step 7", "Step 3"])
  })
})
