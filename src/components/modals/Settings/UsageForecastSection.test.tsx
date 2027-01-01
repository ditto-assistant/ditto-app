import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { UsageForecast } from "@/api/usageForecast"
import UsageForecastSection from "./UsageForecast"

const mocks = vi.hoisted(() => ({
  data: undefined as UsageForecast | undefined,
  weekly: undefined as object | undefined,
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({ snapshot: () => undefined }),
}))
vi.mock("@/hooks/useWeeklyLimit", () => ({
  useWeeklyLimit: () => () => mocks.weekly,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "forecast-user" }) }),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQuery: () => ({
    get data() {
      return mocks.data
    },
    isSuccess: true,
    isRefetchError: false,
  }),
}))

const month = (start: string, q10: number, q50: number, q90: number) => ({
  month: start.slice(0, 7),
  start,
  end: start,
  projected_month_total_usd: { q10, q50, q90 },
  method: "recent_rate_baseline",
})

describe("usage forecast section", () => {
  beforeEach(() => {
    mocks.data = undefined
    mocks.weekly = undefined
  })

  it("shows the calendar-month estimate with its range and BYOK separately", () => {
    mocks.data = {
      status: "estimate_ready",
      range_available: true,
      months: [month("2026-12-01T00:00:00Z", 12, 24.6, 48)],
      byok_months: [
        {
          month: "2026-12",
          start: "2026-12-01T00:00:00Z",
          end: "2027-01-01T00:00:00Z",
          tokens_at_recent_pace: { q10: 1, q50: 2_000_000, q90: 3 },
        },
      ],
    }
    render(() => <UsageForecastSection />)
    const line = screen.getByTestId("usage-forecast-month").textContent ?? ""
    expect(line).toMatch(
      /Estimated for .*2026: ~\$25 \(likely \$12–\$48 at your recent pace\)\./
    )
    expect(screen.getByTestId("usage-forecast-byok").textContent).toMatch(
      /On your own keys in .*: about 2M tokens, billed by your provider, not Ditto credits\./
    )
    expect(screen.getByText(/Not a quote\./)).toBeTruthy()
  })

  it("hides the range when the server has too little history for one", () => {
    mocks.data = {
      status: "estimate_ready",
      range_available: false,
      months: [month("2026-12-01T00:00:00Z", 24.6, 24.6, 24.6)],
    }
    render(() => <UsageForecastSection />)
    const line = screen.getByTestId("usage-forecast-month").textContent ?? ""
    expect(line).toMatch(/~\$25 at your recent pace\./)
    expect(line).not.toMatch(/likely/)
  })

  it("leaves out the monthly dollar estimate on a weekly plan", () => {
    mocks.weekly = { totalLimit: 1 }
    mocks.data = {
      status: "estimate_ready",
      range_available: true,
      months: [month("2026-12-01T00:00:00Z", 12, 24.6, 48)],
    }
    render(() => <UsageForecastSection />)
    expect(screen.queryByTestId("usage-forecast")).toBeNull()
  })

  it("renders nothing for a ready status with no estimate lines", () => {
    mocks.data = { status: "estimate_ready", range_available: true, months: [] }
    render(() => <UsageForecastSection />)
    expect(screen.queryByTestId("usage-forecast")).toBeNull()
  })

  it("renders nothing when no estimate is available", () => {
    mocks.data = { status: "insufficient_history", range_available: false }
    render(() => <UsageForecastSection />)
    expect(screen.queryByTestId("usage-forecast")).toBeNull()
  })
})
