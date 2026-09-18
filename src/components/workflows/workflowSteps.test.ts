import { describe, expect, it } from "vitest"
import { toRecipeSteps, type WorkflowStepValues } from "./workflowSteps"

const step = (over: Partial<WorkflowStepValues> = {}): WorkflowStepValues => ({
  type: "agentic",
  goal: "do the thing",
  script: "",
  ...over,
})

describe("toRecipeSteps", () => {
  it("preserves authored output keys instead of renaming them by position", () => {
    const steps = toRecipeSteps([
      step({ outputKey: "s1" }),
      step({ outputKey: "prices" }),
    ])
    expect(steps.map((s) => s.outputKey)).toEqual(["s1", "prices"])
  })

  it("preserves inputMapping so later steps still read earlier results", () => {
    const steps = toRecipeSteps([
      step({ outputKey: "s1" }),
      step({
        type: "script",
        script: "return JSON.parse(context.raw)",
        outputKey: "s2",
        inputMapping: { raw: "s1" },
      }),
    ])
    expect(steps[0].inputMapping).toBeUndefined()
    expect(steps[1].inputMapping).toEqual({ raw: "s1" })
  })

  it("names a step that has no authored key", () => {
    const steps = toRecipeSteps([step(), step()])
    expect(steps.map((s) => s.outputKey)).toEqual(["step1", "step2"])
  })

  it("never reuses a key authored by another step", () => {
    const steps = toRecipeSteps([step({ outputKey: "step2" }), step()])
    expect(steps[0].outputKey).toBe("step2")
    expect(steps[1].outputKey).toBe("step2_2")
  })

  it("keeps identity, tools, and per-kind fields", () => {
    const steps = toRecipeSteps([
      step({
        backendId: "step-abc",
        name: "Fetch prices",
        allowedTools: ["read_links"],
        autoApproveTools: ["read_links"],
        goal: "  fetch prices  ",
        script: "ignored for an agentic step",
      }),
      step({ type: "script", script: "return 1", goal: "ignored" }),
    ])
    expect(steps[0]).toMatchObject({
      id: "step-abc",
      name: "Fetch prices",
      kind: "agentic",
      goal: "fetch prices",
      script: undefined,
      allowedTools: ["read_links"],
      autoApproveTools: ["read_links"],
      onError: "stop",
    })
    expect(steps[1]).toMatchObject({
      name: "Step 2",
      kind: "script",
      goal: undefined,
      script: "return 1",
    })
  })
})
