import { describe, expect, it } from "vitest"
import { simpleStepsToSpec } from "./simpleStepSpec"

describe("simpleStepsToSpec", () => {
  it("carries through what the simple editor does not expose", () => {
    const [step] = simpleStepsToSpec([
      {
        type: "agentic",
        goal: "  Summarize the news  ",
        script: "",
        backendId: "step-1",
        name: "Summarize",
        autoApproveTools: ["read_links"],
        allowedTools: ["read_links", "search_web"],
        model: "chutes/moonshotai-kimi-k2.6",
      },
    ])
    expect(step).toMatchObject({
      id: "step-1",
      name: "Summarize",
      kind: "agentic",
      goal: "Summarize the news",
      autoApproveTools: ["read_links"],
      allowedTools: ["read_links", "search_web"],
      // Dropping this moved a pinned step back onto the default model on save.
      model: "chutes/moonshotai-kimi-k2.6",
    })
  })

  it("omits an unpinned model instead of sending an empty one", () => {
    const [step] = simpleStepsToSpec([
      { type: "script", goal: "", script: "return 1", model: "" },
    ])
    expect(step.model).toBeUndefined()
    expect(step.script).toBe("return 1")
    expect(step.goal).toBeUndefined()
    expect(step.name).toBe("Step 1")
  })
})
