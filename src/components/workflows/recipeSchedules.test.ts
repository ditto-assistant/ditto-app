import { describe, expect, it } from "vitest"
import type { Automation } from "@/api/automations"
import { recipeSchedules } from "./recipeSchedules"

const schedule = (id: string, recipeId: string, executionMode = "recipe") =>
  ({ id, recipeId, executionMode }) as Automation

describe("recipeSchedules", () => {
  it("is unknown until the main scope has loaded", () => {
    expect(
      recipeSchedules("r1", undefined, [schedule("a1", "r1")])
    ).toBeUndefined()
  })

  it("is unknown without a recipe", () => {
    expect(recipeSchedules(undefined, [], [])).toBeUndefined()
  })

  it("treats a loaded empty main scope as no schedule", () => {
    expect(recipeSchedules("r1", [], undefined)).toEqual([])
  })

  it("reads a schedule stored in the active workspace", () => {
    const linked = schedule("a1", "r1")
    expect(recipeSchedules("r1", [], [linked])).toEqual([linked])
  })

  it("counts a schedule present in both lists once", () => {
    const linked = schedule("a1", "r1")
    expect(recipeSchedules("r1", [linked], [linked])).toEqual([linked])
  })

  it("ignores other recipes and non-recipe automations", () => {
    const linked = schedule("a1", "r1")
    const result = recipeSchedules(
      "r1",
      [linked, schedule("a2", "r2"), schedule("a3", "r1", "agent")],
      undefined
    )
    expect(result).toEqual([linked])
  })
})
