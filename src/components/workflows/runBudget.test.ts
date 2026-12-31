import { describe, expect, it } from "vitest"
import type { TranslateFn } from "@/i18n"
import {
  completionSummaryText,
  isCompletedByLimit,
  isOneTimeDone,
  isOneTimeRunning,
  runsLeftLabel,
  runsRemainingOf,
  scheduleRecheckDelay,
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

describe("a run the server has started but not recorded", () => {
  const underway = {
    triggerType: "once" as const,
    enabled: false,
    runAt: "2026-12-31T13:44:00Z",
    nextRunAt: null as string | null,
    updatedAt: "2026-12-31T13:44:02Z",
    runCount: 0,
    runsReserved: 1,
  }
  const at = (time: string) => Date.parse(`2026-12-31T${time}Z`)

  it("tells a one-time run that is going from a paused schedule", () => {
    const now = at("13:44:10")
    const running = (over: object) =>
      isOneTimeRunning({ ...underway, ...over }, now)
    expect(running({})).toBe(true)
    expect(running({ runsReserved: 0 })).toBe(false)
    expect(running({ runCount: 1 })).toBe(false)
    expect(running({ triggerType: "cron" })).toBe(false)
    // A lost run left the count ahead, then a new time was set and paused.
    expect(running({ runAt: "2027-01-02T09:00:00Z" })).toBe(false)
  })

  it("stops counting as going when it is never recorded", () => {
    expect(isOneTimeRunning(underway, at("14:29:00"))).toBe(true)
    expect(isOneTimeRunning(underway, at("14:29:03"))).toBe(false)
    expect(scheduleRecheckDelay(underway, at("14:29:00"))).toBe(7_000)
    expect(scheduleRecheckDelay(underway, at("14:29:03"))).toBe(false)
  })

  it("is looked at every 30 seconds, then less often", () => {
    expect(scheduleRecheckDelay(underway, at("13:44:10"))).toBe(30_000)
    expect(scheduleRecheckDelay(underway, at("13:54:02"))).toBe(150_000)
  })

  it("waits for the next run of a schedule that is on, a day at most", () => {
    const on = { ...underway, enabled: true, runsReserved: 0 }
    const next = (nextRunAt: string) => ({ ...on, nextRunAt })
    const now = at("13:40:00")
    expect(scheduleRecheckDelay(next("2026-12-31T13:44:00Z"), now)).toBe(
      245_000
    )
    expect(scheduleRecheckDelay(next("2026-12-31T13:39:50Z"), now)).toBe(30_000)
    expect(scheduleRecheckDelay(next("2027-06-01T00:00:00Z"), now)).toBe(
      86_400_000
    )
    // An event schedule has no next run to wait for.
    expect(scheduleRecheckDelay(on, now)).toBe(false)
  })
})
