import { describe, expect, it } from "vitest"
import { type Recipe, RecipeSchema, type RecipeWriteSpec } from "@/api/recipes"
import type { AutomationWriteSpec } from "@/api/automations"
import {
  mergeScheduleSave,
  mergeWorkflowSave,
  type WorkflowPart,
} from "./mergeWorkflowSave"
import { recipeToWriteSpec } from "./workflowEditSeed"

const recipe = (over: Partial<Recipe> = {}): Recipe =>
  RecipeSchema.parse({
    id: "r1",
    userId: "u1",
    name: "Name",
    description: "About it",
    enabled: true,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    steps: [
      {
        id: "s1",
        recipeId: "r1",
        position: 0,
        name: "Look",
        kind: "agentic",
        goal: "Goal",
        allowedTools: [],
        autoApproveTools: [],
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ],
    ...over,
  })
const withGoal = (goal: string) =>
  recipe({ steps: recipe().steps.map((step) => ({ ...step, goal })) })

const merge = (
  mine: Partial<RecipeWriteSpec>,
  changed: WorkflowPart[],
  latest: Recipe,
  more: { opened?: Recipe; descriptionDropped?: boolean } = {}
) => {
  const opened = more.opened ?? recipe()
  return mergeWorkflowSave({
    mine: { ...recipeToWriteSpec(opened), ...mine },
    changed: new Set(changed),
    descriptionDropped: more.descriptionDropped,
    opened,
    latest,
  })
}

describe("mergeWorkflowSave", () => {
  it("takes every part that was not changed here as it is now", () => {
    const latest = { ...withGoal("Theirs"), name: "Theirs", description: "New" }
    const { spec, conflicts } = merge({}, [], latest)
    expect(conflicts).toEqual([])
    expect(spec).toMatchObject({
      name: "Theirs",
      description: "New",
      steps: [{ id: "s1", goal: "Theirs" }],
    })
    // Left out, the server keeps them.
    expect(spec).not.toHaveProperty("ownerAgentId")
    expect(spec).not.toHaveProperty("outputRouting")
  })

  it("keeps a description cleared elsewhere cleared", () => {
    const { spec } = merge(
      { name: "Mine" },
      ["name"],
      recipe({ description: "" })
    )
    expect(spec).toMatchObject({ name: "Mine", description: "" })
  })

  it("names the parts changed in both places and keeps this page's", () => {
    const latest = { ...withGoal("Theirs"), name: "Theirs", description: "New" }
    const mine = recipeToWriteSpec(withGoal("Mine"))
    const { spec, conflicts } = merge(
      { name: "Mine", description: "Mine", steps: mine.steps },
      ["name", "description", "steps"],
      latest
    )
    expect(conflicts).toEqual(["name", "description", "steps"])
    expect(spec).toMatchObject({ name: "Mine", steps: [{ goal: "Mine" }] })
  })

  it("has nothing to ask when both made the same change", () => {
    const latest = { ...withGoal("Same"), name: "Same" }
    const { conflicts } = merge(
      { name: "Same ", steps: recipeToWriteSpec(latest).steps },
      ["name", "steps"],
      latest
    )
    expect(conflicts).toEqual([])
  })

  it("keeps a description written elsewhere when this page only dropped its old one", () => {
    const { spec, conflicts } = merge(
      { description: "" },
      ["description", "steps"],
      recipe({ description: "New" }),
      { descriptionDropped: true }
    )
    expect(conflicts).toEqual([])
    expect(spec.description).toBe("New")
  })
})

describe("mergeScheduleSave", () => {
  const schedule = (over: Partial<AutomationWriteSpec> = {}) =>
    ({
      name: "Name",
      executionMode: "recipe",
      triggerType: "cron",
      cronExpr: "0 9 * * *",
      timezone: "UTC",
      enabled: true,
      ...over,
    }) as AutomationWriteSpec

  it("sees a new time, and a schedule that is gone", () => {
    const later = schedule({ cronExpr: "0 17 * * *" })
    expect(mergeScheduleSave(schedule(), schedule()).changedElsewhere).toBe(
      false
    )
    expect(mergeScheduleSave(schedule(), later).changedElsewhere).toBe(true)
    expect(mergeScheduleSave(schedule(), undefined).changedElsewhere).toBe(true)
  })

  it("keeps a pause made elsewhere, which this page doesn't show", () => {
    const merged = mergeScheduleSave(schedule(), schedule({ enabled: false }))
    expect(merged.changedElsewhere).toBe(false)
    expect(merged.keep.enabled).toBe(false)
  })
})
