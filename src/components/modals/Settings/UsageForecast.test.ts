import { describe, expect, it } from "vitest"
import { UsageForecastSchema } from "@/api/usageForecast"
import {
  forecastDollars,
  forecastMonthName,
  forecastRange,
  forecastTokens,
  showForecastRange,
} from "./UsageForecast"

// Shape served by backend usageadvisor.EstimateMonths (GET /api/v5/billing/usage-forecast).
const served = {
  status: "estimate_ready",
  method: "recent_rate_baseline",
  range_available: true,
  months: [
    {
      month: "2026-11",
      start: "2026-11-01T00:00:00Z",
      end: "2026-12-01T00:00:00Z",
      recorded_so_far_usd: 3.25,
      forecast_remaining_usd: { q10: 10, q50: 20, q90: 40 },
      projected_month_total_usd: { q10: 13.25, q50: 23.25, q90: 43.25 },
      method: "recent_rate_baseline",
      meaning: "…",
    },
    {
      month: "2026-12",
      start: "2026-12-01T00:00:00Z",
      end: "2027-01-01T00:00:00Z",
      projected_month_total_usd: { q10: 12, q50: 24.6, q90: 48 },
      method: "recent_rate_baseline",
      meaning: "…",
    },
  ],
  byok_months: [
    {
      month: "2026-11",
      start: "2026-11-04T00:30:00Z",
      end: "2026-12-01T00:00:00Z",
      tokens_at_recent_pace: { q10: 1, q50: 1_250_000, q90: 3 },
      meaning: "…",
    },
  ],
}

describe("usage forecast", () => {
  it("parses the served estimate", () => {
    const parsed = UsageForecastSchema.parse(served)
    expect(parsed.months?.[0].recorded_so_far_usd).toBe(3.25)
    expect(parsed.byok_months).toHaveLength(1)
  })

  it("parses an unavailable estimate with no months", () => {
    expect(
      UsageForecastSchema.parse({
        status: "insufficient_history",
        range_available: false,
      }).months
    ).toBeUndefined()
  })

  it("rounds rough estimates instead of implying cent precision", () => {
    expect(forecastDollars(23.25)).toBe("$23")
    expect(forecastDollars(243)).toBe("$240")
    expect(forecastDollars(-1)).toBe("$0")
  })

  it("names months in UTC regardless of the viewer's timezone", () => {
    expect(forecastMonthName("2026-12-01T00:00:00Z")).toMatch(/December|Dec|12/)
  })

  it("hides the range when the server has no error evidence", () => {
    const parsed = UsageForecastSchema.parse(served)
    expect(showForecastRange(parsed, 12, 48)).toBe(true)
    expect(
      showForecastRange({ ...parsed, range_available: false }, 12, 48)
    ).toBe(false)
    // Equal rounded ends are not a range.
    expect(showForecastRange(parsed, 24.2, 24.4)).toBe(false)
  })

  it("formats a range as one unit", () => {
    expect(forecastRange(12.4, 48)).toBe("$12–$48")
  })

  it("compacts BYOK token counts", () => {
    expect(forecastTokens(1_250_000)).toMatch(/1\.3M|1,3 Mio|1\.3/)
  })
})
