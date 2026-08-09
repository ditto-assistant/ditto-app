import { describe, expect, it } from "vitest"
import {
  activityRuns,
  areaPath,
  formatMonth,
  linearScale,
  maxOrOne,
  monthTicks,
  smoothPath,
} from "./scales"

describe("linearScale", () => {
  it("maps a domain onto a range", () => {
    const s = linearScale(0, 10, 0, 100)
    expect(s(0)).toBe(0)
    expect(s(5)).toBe(50)
    expect(s(10)).toBe(100)
  })

  it("parks a degenerate domain at the range midpoint instead of NaN", () => {
    const s = linearScale(5, 5, 0, 100)
    expect(s(5)).toBe(50)
    expect(Number.isNaN(s(5))).toBe(false)
  })
})

describe("maxOrOne", () => {
  it("returns the max", () => {
    expect(maxOrOne([2, 9, 4])).toBe(9)
  })

  it("floors at 1 so callers never divide by zero", () => {
    expect(maxOrOne([])).toBe(1)
    expect(maxOrOne([0, 0])).toBe(1)
  })
})

describe("formatMonth", () => {
  it("formats without touching Date, so the label can't shift timezone", () => {
    expect(formatMonth("2026-01")).toBe("Jan ’26")
    expect(formatMonth("2025-12")).toBe("Dec ’25")
    expect(formatMonth("2026-06", false)).toBe("Jun")
  })
})

describe("monthTicks", () => {
  it("returns every index when the axis is short", () => {
    expect(monthTicks(4, 6)).toEqual([0, 1, 2, 3])
  })

  it("thins a long axis and always starts at zero", () => {
    const ticks = monthTicks(30, 6)
    expect(ticks[0]).toBe(0)
    expect(ticks.length).toBeLessThanOrEqual(7)
    expect(Math.max(...ticks)).toBeLessThan(30)
  })

  it("handles an empty axis", () => {
    expect(monthTicks(0)).toEqual([])
  })
})

describe("smoothPath / areaPath", () => {
  it("returns empty for no points", () => {
    expect(smoothPath([])).toBe("")
    expect(areaPath([], 10)).toBe("")
  })

  it("emits a bare moveto for a single point", () => {
    expect(smoothPath([[1, 2]])).toBe("M1,2")
  })

  it("passes through every input point (interpolating, never invents a peak)", () => {
    const d = smoothPath([
      [0, 10],
      [10, 0],
      [20, 10],
    ])
    expect(d.startsWith("M0,10")).toBe(true)
    expect(d).toContain("10,0")
    expect(d.endsWith("20,10")).toBe(true)
    expect(d).not.toContain("NaN")
  })

  it("closes an area down to the baseline", () => {
    const d = areaPath(
      [
        [0, 5],
        [10, 5],
      ],
      20
    )
    expect(d.endsWith("L10,20L0,20Z")).toBe(true)
  })
})

describe("activityRuns", () => {
  it("returns one run for consecutive months", () => {
    const runs = activityRuns([
      { m: 0, n: 1 },
      { m: 1, n: 2 },
      { m: 2, n: 3 },
    ])
    expect(runs).toHaveLength(1)
    expect(runs[0]).toHaveLength(3)
  })

  // The point of the whole helper: a gap must stay a gap.
  it("splits on a missing month so dormancy stays visible", () => {
    const runs = activityRuns([
      { m: 0, n: 1 },
      { m: 1, n: 2 },
      { m: 8, n: 4 },
      { m: 9, n: 1 },
    ])
    expect(runs).toHaveLength(2)
    expect(runs[0].map((b) => b.m)).toEqual([0, 1])
    expect(runs[1].map((b) => b.m)).toEqual([8, 9])
  })

  it("sorts unordered buckets before splitting", () => {
    const runs = activityRuns([
      { m: 5, n: 1 },
      { m: 0, n: 1 },
      { m: 1, n: 1 },
    ])
    expect(runs.map((r) => r.map((b) => b.m))).toEqual([[0, 1], [5]])
  })

  it("handles empty and single buckets", () => {
    expect(activityRuns([])).toEqual([])
    expect(activityRuns([{ m: 3, n: 2 }])).toEqual([[{ m: 3, n: 2 }]])
  })
})
