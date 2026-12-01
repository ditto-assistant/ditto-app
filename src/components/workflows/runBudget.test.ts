import { describe, expect, it } from "vitest"
import {
  completionSummaryText,
  isCompletedByLimit,
  runsLeftLabel,
  runsRemainingOf,
} from "./runBudget"

describe("runBudget helpers", () => {
  it("formats remaining runs as 'X of Y runs left'", () => {
    expect(
      runsLeftLabel({
        maxRuns: 5,
        runCount: 2,
        runsCompleted: 2,
        runsReserved: 2,
        runsRemaining: 3,
      })
    ).toBe("3 of 5 runs left")
  })

  it("returns null for unlimited schedules", () => {
    expect(
      runsLeftLabel({
        maxRuns: 0,
        runCount: 4,
        runsCompleted: 4,
        runsReserved: 0,
        runsRemaining: null,
      })
    ).toBeNull()
    expect(
      runsRemainingOf({
        maxRuns: 0,
        runCount: 4,
        runsCompleted: 4,
        runsReserved: 0,
        runsRemaining: null,
      })
    ).toBeNull()
  })

  it("derives remaining runs from reserved/completed when runsRemaining is omitted", () => {
    expect(
      runsRemainingOf({
        maxRuns: 5,
        runCount: 1,
        runsCompleted: 1,
        runsReserved: 2,
        runsRemaining: undefined,
      })
    ).toBe(3)
  })

  it("identifies completed_by_limit status and renders clear copy without em dashes", () => {
    expect(isCompletedByLimit({ status: "completed_by_limit" })).toBe(true)
    expect(isCompletedByLimit({ status: "active" })).toBe(false)

    const maxRunsMsg = completionSummaryText({
      completionReason: "max_runs_reached",
      maxRuns: 5,
      runCount: 5,
      runsCompleted: 5,
    })
    expect(maxRunsMsg).toContain("all 5 scheduled runs")
    expect(maxRunsMsg).not.toContain("\u2014")

    const expiredMsg = completionSummaryText({
      completionReason: "expired",
      maxRuns: 10,
      runCount: 4,
      runsCompleted: 4,
    })
    expect(expiredMsg).toContain("end time passed")
    expect(expiredMsg).toContain("4 scheduled runs")
    expect(expiredMsg).not.toContain("\u2014")
  })
})
