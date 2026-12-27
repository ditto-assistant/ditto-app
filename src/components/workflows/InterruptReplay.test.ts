import { describe, expect, it } from "vitest"
import type { RecipeRun } from "@/api/recipes"
import { replayInterrupts } from "./InterruptReplay"

const run = (
  minute: number,
  status: RecipeRun["status"],
  needsYou?: boolean,
  trigger: RecipeRun["trigger"] = "scheduled"
) => ({
  createdAt: `2026-12-25T10:0${minute}:00Z`,
  status,
  needsYou,
  trigger,
})

describe("replayInterrupts", () => {
  // Newest first, as the API lists them.
  const runs = [
    run(6, "running"),
    run(5, "completed", true),
    run(4, "failed"),
    run(3, "failed"),
    run(2, "completed", false),
    run(1, "completed", true, "manual"),
  ]

  it("counts a failure streak once under every setting", () => {
    expect(replayInterrupts(runs, "every")).toEqual({ runs: 4, interrupts: 3 })
    expect(replayInterrupts(runs, "matters")).toEqual({
      runs: 4,
      interrupts: 2,
    })
    expect(replayInterrupts(runs, "never")).toEqual({ runs: 4, interrupts: 1 })
  })

  it("says nothing until runs have been judged", () => {
    expect(
      replayInterrupts([run(1, "completed"), run(2, "completed")], "every")
    ).toBeNull()
  })
})
