import { describe, expect, it } from "vitest"
import { type UsagePlanFit, UsageForecastSchema } from "@/api/usageForecast"
import { fitVerdict, niceMax, spendView } from "./monthModel"

const day = (d: number) => `2026-11-${String(d).padStart(2, "0")}T00:00:00Z`
const daily = Array.from({ length: 30 }, (_, i) => ({
  day: day(i + 1),
  ...(i <= 4 ? { recorded_cumulative_usd: 2 * (i + 1) } : {}),
  ...(i >= 4
    ? {
        projected_cumulative_usd: {
          q10: 10 + (i - 4),
          q50: 10 + 2 * (i - 4),
          q90: 10 + 3 * (i - 4),
        },
      }
    : {}),
}))
const ready = UsageForecastSchema.parse({
  status: "estimate_ready",
  method: "recent_rate_baseline",
  range_available: true,
  history_days: 63,
  months: [
    {
      month: "2026-11",
      start: "2026-11-01T00:00:00Z",
      end: "2026-12-01T00:00:00Z",
      recorded_so_far_usd: 10,
      projected_month_total_usd: { q10: 35, q50: 60, q90: 85 },
      method: "recent_rate_baseline",
    },
  ],
  daily,
})

describe("spendView", () => {
  it("hides for payers without personal usage history", () => {
    expect(
      spendView(
        UsageForecastSchema.parse({
          status: "usage_history_unavailable",
          range_available: false,
        })
      ).kind
    ).toBe("hidden")
    expect(spendView(undefined).kind).toBe("hidden")
  })

  it("shows recorded credits and no forecast when history is thin", () => {
    const v = spendView(
      UsageForecastSchema.parse({
        status: "insufficient_history",
        range_available: false,
        recorded_this_month_usd: 3.4,
      })
    )
    expect(v).toEqual({
      kind: "no_forecast",
      recorded: 3.4,
      reason: "insufficient_history",
    })
  })

  it("never extrapolates a month the server did not estimate", () => {
    const v = spendView({ ...ready, months: [] })
    expect(v.kind).toBe("no_forecast")
  })

  it("builds a curve that leaves from today's recorded point", () => {
    const v = spendView(ready)
    if (v.kind !== "ready" || !v.chart) throw new Error("expected chart")
    expect(v.weeks).toBe(9)
    expect(v.method).toBe("recent_pace")
    expect(v.chart.actual.filter((x) => x !== undefined)).toHaveLength(5)
    expect(v.chart.expected![4]).toBe(10)
    expect(v.chart.band!.low[4]).toBe(10)
    expect(v.chart.band!.high[29]).toBe(10 + 3 * 25)
    expect(v.chart.expected!.slice(0, 4).every((x) => x === undefined)).toBe(
      true
    )
    expect(v.chart.yMax).toBeGreaterThanOrEqual(85)
  })

  it("drops the band when the server has no range", () => {
    const v = spendView({ ...ready, range_available: false })
    if (v.kind !== "ready") throw new Error("expected ready")
    expect(v.range).toBe(false)
    expect(v.chart!.band).toBeUndefined()
    expect(v.chart!.expected).toBeDefined()
    expect(v.noRange).toBe("short_history")
  })

  it("carries the server's reason for having no range", () => {
    const v = spendView({
      ...ready,
      range_available: false,
      range_reason: "variable_usage",
    })
    if (v.kind !== "ready") throw new Error("expected ready")
    expect(v.noRange).toBe("variable_usage")
  })

  it("adds last month's actual as the reference line", () => {
    const v = spendView({
      ...ready,
      last_month: {
        month: "2026-10-01T00:00:00Z",
        predicted_at: "2026-10-01T09:00:00Z",
        method: "recent_rate_baseline",
        predicted_month_total_usd: { q10: 40, q50: 55, q90: 70 },
        range_available: true,
        actual_month_total_usd: 62,
        actual_within_range: true,
      },
    })
    if (v.kind !== "ready") throw new Error("expected ready")
    expect(v.chart!.reference?.value).toBe(62)
  })
})

describe("niceMax", () => {
  it("rounds the axis top to a readable value", () => {
    expect(niceMax(87)).toBe(100)
    expect(niceMax(23)).toBe(25)
    expect(niceMax(0)).toBe(1)
  })
})

describe("fitVerdict", () => {
  const fit = (
    q10: number,
    q50: number,
    q90: number,
    verdict: UsagePlanFit["verdict"] = "may_run_out"
  ): UsagePlanFit => ({
    plan: "Solo",
    verdict,
    included_remaining_usd: 30,
    purchased_available_usd: 0,
    runout_dates_supported: false,
    consumption_until_reset_usd: { q10, q50, q90 },
  })

  it("judges on the central estimate, never the upper scenario", () => {
    expect(fitVerdict(fit(10, 25, 400))).toBe("fits")
    expect(fitVerdict(fit(10, 31, 40, "fits"))).toBe("may_run_out")
    expect(fitVerdict(fit(31, 40, 50))).toBe("runs_out")
  })

  it("keeps verdicts that are not about the range", () => {
    expect(fitVerdict(fit(1, 2, 3, "no_included_allowance"))).toBe(
      "no_included_allowance"
    )
    expect(
      fitVerdict({ ...fit(1, 2, 3), consumption_until_reset_usd: undefined })
    ).toBe("may_run_out")
  })
})
