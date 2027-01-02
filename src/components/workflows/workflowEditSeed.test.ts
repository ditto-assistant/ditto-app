import { describe, expect, it } from "vitest"
import type { Automation } from "@/api/automations"
import type { Recipe } from "@/api/recipes"
import { workflowEditSeed } from "./workflowEditSeed"

const step = (id: string, kind = "agentic") => ({
  id,
  name: `Step ${id}`,
  kind,
  goal: `do ${id}`,
  script: "",
  model: "ditto/auto",
  allowedTools: ["search"],
  autoApproveTools: ["search"],
  outputKey: `out_${id}`,
})

const recipe = (over: Record<string, unknown> = {}) =>
  ({
    id: "r1",
    name: "Morning brief",
    description: "",
    steps: [step("s1"), step("s2", "script")],
    edges: [],
    ...over,
  }) as unknown as Recipe

const automation = (over: Record<string, unknown> = {}) =>
  ({
    id: "a1",
    name: "Morning brief",
    triggerType: "cron",
    cronExpr: "0 8 * * 1-5",
    timezone: "America/Denver",
    executionMode: "recipe",
    recipeId: "r1",
    maxRuns: 10,
    ...over,
  }) as unknown as Automation

describe("workflowEditSeed", () => {
  it("seeds the simple editor with a straight list of steps, keeping each step's identity", () => {
    const opened = recipe()
    const seed = workflowEditSeed(opened)
    expect(seed.advancedSpec).toBeUndefined()
    expect(seed.steps).toEqual([
      expect.objectContaining({
        type: "agentic",
        backendId: "s1",
        goal: "do s1",
        autoApproveTools: ["search"],
        outputKey: "out_s1",
      }),
      expect.objectContaining({ type: "script", backendId: "s2" }),
    ])
    expect(seed.schedule).toEqual({ runMode: "manual" })
    expect(seed.existing).toEqual({
      recipeId: "r1",
      automationId: undefined,
      keepAutomation: undefined,
      openedFrom: opened,
    })
  })

  it("carries the schedule and its settings the editor doesn't show", () => {
    const seed = workflowEditSeed(recipe(), automation())
    expect(seed.schedule).toEqual({
      runMode: "cron",
      cronExpr: "0 8 * * 1-5",
      timezone: "America/Denver",
      maxRuns: 10,
    })
    expect(seed.existing.automationId).toBe("a1")
    expect(seed.existing.keepAutomation).toMatchObject({
      recipeId: "r1",
      maxRuns: 10,
    })
  })

  // The simple editor shows none of these, so a save must be handed them back.
  it("carries the description, inputs and step limits the editor doesn't show", () => {
    const inputSchema = [{ name: "topic", type: "string", required: true }]
    const seed = workflowEditSeed(
      recipe({
        description: "Every morning",
        inputSchema,
        steps: [
          {
            ...step("s1"),
            timeoutSeconds: 90,
            maxTurns: 4,
            onError: "continue",
            suggestNextSteps: true,
            outputSchema: { type: "object" },
          },
        ],
      })
    )
    expect(seed.description).toBe("Every morning")
    expect(seed.inputs).toEqual(inputSchema)
    expect(seed.steps?.[0]).toMatchObject({
      onError: "continue",
      suggestNextSteps: true,
      outputSchema: { type: "object" },
      limits: { timeoutSeconds: 90, maxTurns: 4 },
    })
  })

  it("seeds the simple editor for a step that runs on a condition, and keeps it", () => {
    const seed = workflowEditSeed(
      recipe({ steps: [step("s1"), { ...step("s2"), condition: "x" }] })
    )
    expect(seed.advancedSpec).toBeUndefined()
    expect(seed.steps).toHaveLength(2)
    expect(seed.steps?.[1].condition).toBe("x")
  })

  it("seeds the simple editor with an event trigger schedule", () => {
    const seed = workflowEditSeed(
      recipe(),
      automation({ triggerType: "event", cronExpr: "", timezone: "" })
    )
    expect(seed.schedule).toEqual({
      runMode: "event",
      maxRuns: 10,
    })
    expect(seed.existing.automationId).toBe("a1")
  })

  it("seeds the graph editor when the flow branches", () => {
    const seed = workflowEditSeed(
      recipe({
        edges: [{ fromStepId: "s1", toStepId: "s2", kind: "next" }],
      })
    )
    expect(seed.steps).toBeUndefined()
    expect(seed.advancedSpec?.steps.map((s) => s.key)).toEqual(["s1", "s2"])
    expect(seed.advancedSpec?.edges).toEqual([
      expect.objectContaining({ from: "s1", to: "s2" }),
    ])
  })

  it("seeds owner from legacy author.agentId when author.kind is omitted", () => {
    const seed = workflowEditSeed(
      recipe({
        author: {
          kind: "",
          agentId: "agent-eng",
          agentUserId: "u1",
        },
      })
    )
    expect(seed.owner).toEqual({
      agentId: "agent-eng",
      agentUserId: "u1",
    })
  })
})
