import { describe, expect, it } from "vitest"

import { StepConditionSchema } from "./recipes"

// FB-142: a pre-check gate ends the whole run quietly with
// otherwise "skip_run". A workflow carrying one must still parse, and keep
// the value, or the editor would rewrite the gate to "skip" on save.
describe("StepConditionSchema otherwise", () => {
  it.each(["skip", "stop", "skip_run"] as const)("keeps %s", (otherwise) => {
    const parsed = StepConditionSchema.parse({
      key: "check.count",
      op: "gt",
      value: "0",
      otherwise,
    })
    expect(parsed.otherwise).toBe(otherwise)
  })

  it("defaults to skip", () => {
    expect(
      StepConditionSchema.parse({ key: "k", op: "exists" }).otherwise
    ).toBe("skip")
  })
})
