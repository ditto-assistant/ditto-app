import { describe, expect, it } from "vitest"
import { planWorkflowSave } from "./workflowSavePlan"

describe("planWorkflowSave", () => {
  it("new workflow, run on demand → create recipe, no schedule", () => {
    expect(planWorkflowSave({}, false)).toEqual({
      recipe: "create",
      automation: "none",
    })
  })

  it("new workflow, scheduled → create recipe + create schedule", () => {
    expect(planWorkflowSave({}, true)).toEqual({
      recipe: "create",
      automation: "create",
    })
  })

  it("edit a run-on-demand multi-step workflow, still on demand → update recipe only", () => {
    expect(planWorkflowSave({ recipeId: "r1" }, false)).toEqual({
      recipe: "update",
      automation: "none",
    })
  })

  it("edit a run-on-demand workflow, ADD a schedule → update recipe + create schedule", () => {
    expect(planWorkflowSave({ recipeId: "r1" }, true)).toEqual({
      recipe: "update",
      automation: "create",
    })
  })

  it("edit a scheduled multi-step workflow, keep schedule → update both", () => {
    expect(
      planWorkflowSave({ recipeId: "r1", automationId: "a1" }, true)
    ).toEqual({ recipe: "update", automation: "update" })
  })

  it("edit a scheduled workflow, REMOVE the schedule → update recipe + delete schedule", () => {
    expect(
      planWorkflowSave({ recipeId: "r1", automationId: "a1" }, false)
    ).toEqual({ recipe: "update", automation: "delete" })
  })

  it("edit a simple scheduled automation (no recipe yet), keep schedule → create recipe + update schedule to point at it", () => {
    expect(planWorkflowSave({ automationId: "a1" }, true)).toEqual({
      recipe: "create",
      automation: "update",
    })
  })

  it("edit a simple scheduled automation, make it run-on-demand → create recipe + delete the automation", () => {
    expect(planWorkflowSave({ automationId: "a1" }, false)).toEqual({
      recipe: "create",
      automation: "delete",
    })
  })
})
