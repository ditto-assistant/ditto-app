import { describe, expect, it } from "vitest"
import type { TranslateFn } from "@/i18n"
import {
  completionSummaryText,
  isCompletedByLimit,
  isOneTimeDone,
  runsLeftLabel,
  runsRemainingOf,
} from "./runBudget"

const interpolate: TranslateFn = (key, params) => {
  if (!params) return key
  return key.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match
  )
}

describe("runBudget helpers", () => {
  it("formats remaining runs as 'X of Y runs left' through the translator", () => {
    const calls: string[] = []
    const t: TranslateFn = (key, params) => {
      calls.push(key)
      return interpolate(key, params)
    }

    expect(
      runsLeftLabel(
        {
          maxRuns: 5,
          runCount: 2,
          runsCompleted: 2,
          runsReserved: 2,
          runsRemaining: 3,
        },
        t
      )
    ).toBe("3 of 5 runs left")
    expect(calls).toEqual(["{{remaining}} of {{total}} runs left"])
  })

  it("returns null for unlimited schedules", () => {
    expect(
      runsLeftLabel(
        {
          maxRuns: 0,
          runCount: 4,
          runsCompleted: 4,
          runsReserved: 0,
          runsRemaining: null,
        },
        interpolate
      )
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

  it("identifies completed_by_limit status and renders localized copy without em dashes", () => {
    expect(isCompletedByLimit({ status: "completed_by_limit" })).toBe(true)
    expect(isCompletedByLimit({ status: "active" })).toBe(false)

    const localizedT: TranslateFn = (key, params) =>
      `[es] ${interpolate(key, params)}`

    const maxRunsMsg = completionSummaryText(
      {
        completionReason: "max_runs_reached",
        maxRuns: 5,
        runCount: 5,
        runsCompleted: 5,
      },
      localizedT
    )
    expect(maxRunsMsg).toBe(
      "[es] Finished all 5 scheduled runs and turned off its schedule."
    )
    expect(maxRunsMsg).not.toContain("\u2014")

    const expiredMsg = completionSummaryText(
      {
        completionReason: "expired",
        maxRuns: 10,
        runCount: 4,
        runsCompleted: 4,
      },
      localizedT
    )
    expect(expiredMsg).toContain("[es] Finished because the end time passed")
    expect(expiredMsg).toContain("4 scheduled runs")
    expect(expiredMsg).not.toContain("\u2014")
  })
})

describe("isOneTimeDone", () => {
  const ran = {
    triggerType: "once" as const,
    enabled: false,
    runAt: "2026-12-31T13:44:00Z",
    nextRunAt: null,
    lastRunAt: "2026-12-31T13:44:02Z",
  }

  it("is true once the run has happened", () => {
    expect(isOneTimeDone(ran)).toBe(true)
  })

  it.each([
    ["still to come", { enabled: true, nextRunAt: ran.runAt, lastRunAt: null }],
    ["paused before it ran", { lastRunAt: null }],
    ["moved to a later time, then paused", { runAt: "2027-01-02T09:00:00Z" }],
    ["a paused repeating one", { triggerType: "cron" as const, runAt: null }],
  ])("is false for one that is %s", (_name, over) => {
    expect(isOneTimeDone({ ...ran, ...over })).toBe(false)
  })
})
