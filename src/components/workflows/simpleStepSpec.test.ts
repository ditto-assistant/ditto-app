import { describe, expect, it } from "vitest"
import { simpleStepsToSpec, suggestNextStepsToSend } from "./simpleStepSpec"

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

  it("keeps a loaded step's limits, and gives a new step none", () => {
    const [loaded, added] = simpleStepsToSpec([
      {
        type: "agentic",
        goal: "g",
        script: "",
        backendId: "step-1",
        limits: {
          timeoutSeconds: 600,
          maxToolCalls: 12,
          maxTurns: 9,
          budgetMillicents: 5000,
        },
      },
      { type: "agentic", goal: "new", script: "" },
    ])
    // Dropping these reset the step to the default limits on every save.
    expect(loaded).toMatchObject({
      id: "step-1",
      timeoutSeconds: 600,
      maxToolCalls: 12,
      maxTurns: 9,
      budgetMillicents: 5000,
    })
    // A new step leaves them out, so the backend applies its defaults.
    expect(added.timeoutSeconds).toBeUndefined()
    expect(added.budgetMillicents).toBeUndefined()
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
})

describe("suggested next steps through a save", () => {
  const ai = (suggestNextSteps?: boolean) => ({
    type: "agentic" as const,
    goal: "Compare the plans",
    script: "",
    backendId: "step-1",
    suggestNextSteps,
  })

  it("says true for a step that has them, with the goal as written", () => {
    const [step] = simpleStepsToSpec([ai(true)])
    expect(step.suggestNextSteps).toBe(true)
    expect(step.id).toBe("step-1")
    // Nothing is appended to the goal here; the server does that.
    expect(step.goal).toBe("Compare the plans")
    expect(step.outputSchema).toBeUndefined()
  })

  it("says false for a step that had them turned off, never dropping it", () => {
    const [step] = simpleStepsToSpec([ai(false)])
    expect(step.suggestNextSteps).toBe(false)
    expect("suggestNextSteps" in step).toBe(true)
  })

  it("leaves it out only when the step never said, so the stored step keeps its own", () => {
    const [step] = simpleStepsToSpec([ai()])
    expect(step.suggestNextSteps).toBeUndefined()
    // JSON drops the key: the backend reads that as "keep what it has".
    expect(JSON.parse(JSON.stringify(step))).not.toHaveProperty(
      "suggestNextSteps"
    )
  })

  it("turns them off when a step that had them becomes a code step", () => {
    const [step] = simpleStepsToSpec([
      { ...ai(true), type: "script", goal: "", script: "return 1" },
    ])
    expect(step.suggestNextSteps).toBe(false)
  })

  it("sends what was loaded, by kind", () => {
    expect(suggestNextStepsToSend("agentic", true)).toBe(true)
    expect(suggestNextStepsToSend("agentic", false)).toBe(false)
    expect(suggestNextStepsToSend("agentic", undefined)).toBeUndefined()
    expect(suggestNextStepsToSend("agentic", null)).toBeUndefined()
    expect(suggestNextStepsToSend("script", true)).toBe(false)
    expect(suggestNextStepsToSend("router", false)).toBe(false)
    expect(suggestNextStepsToSend("script", undefined)).toBeUndefined()
  })
})
