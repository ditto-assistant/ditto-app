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
        outputKey: "headlines",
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
      // Later steps read this result as context.headlines; renumbering it to
      // step1 on save left them reading undefined.
      outputKey: "headlines",
    })
  })

  it("keeps each step's own outputKey through a reorder", () => {
    const spec = simpleStepsToSpec([
      {
        type: "script",
        goal: "",
        script: "return context.pages",
        outputKey: "summary",
      },
      { type: "agentic", goal: "Fetch pages", script: "", outputKey: "pages" },
    ])
    expect(spec.map((s) => s.outputKey)).toEqual(["summary", "pages"])
  })

  it("keeps the inputMapping a step reads earlier results through", () => {
    const [, step] = simpleStepsToSpec([
      {
        type: "agentic",
        goal: "Fetch prices",
        script: "",
        outputKey: "prices",
      },
      {
        type: "script",
        goal: "",
        script: "return JSON.parse(context.quotes)",
        outputKey: "summary",
        inputMapping: { quotes: "prices" },
      },
    ])
    // Dropping this on save left the script reading context.quotes as undefined.
    expect(step.inputMapping).toEqual({ quotes: "prices" })
  })

  it("gives a new step a default key no surviving step already uses", () => {
    // step1 was deleted; step2 and step3 kept their keys, then a step was added.
    const spec = simpleStepsToSpec([
      { type: "agentic", goal: "a", script: "", outputKey: "step2" },
      { type: "agentic", goal: "b", script: "", outputKey: "step3" },
      { type: "agentic", goal: "c", script: "" },
    ])
    expect(spec.map((s) => s.outputKey)).toEqual(["step2", "step3", "step4"])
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

  it("keeps a step's condition, error handling and limits", () => {
    const condition = {
      key: "step1",
      op: "equals" as const,
      value: "yes",
      otherwise: "skip" as const,
    }
    const [step] = simpleStepsToSpec([
      {
        type: "agentic",
        goal: "Send the report",
        script: "",
        kept: {
          condition,
          onError: "continue",
          timeoutSeconds: 600,
          maxToolCalls: 10,
          maxTurns: 3,
          budgetMillicents: 500,
        },
      },
    ])
    // Dropping these on save made the step run unconditionally, stop the
    // workflow on error, and fall back to the default limits.
    expect(step).toMatchObject({
      condition,
      onError: "continue",
      timeoutSeconds: 600,
      maxToolCalls: 10,
      maxTurns: 3,
      budgetMillicents: 500,
    })
  })

  it("stops on error for a step with no kept settings", () => {
    const [step] = simpleStepsToSpec([
      { type: "agentic", goal: "a", script: "" },
    ])
    expect(step.onError).toBe("stop")
  })
})
