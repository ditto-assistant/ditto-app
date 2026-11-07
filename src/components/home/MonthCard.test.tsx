import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type UsageForecast, UsageForecastSchema } from "@/api/usageForecast"
import MonthCard from "./MonthCard"
import { SPEND_CHAT_PROMPT } from "./monthModel"

const mocks = vi.hoisted(() => ({
  spend: undefined as unknown,
  chatFlag: false,
  openSettings: vi.fn(),
  setMessage: vi.fn(),
  handleSubmit: vi.fn(async () => ({ status: "sent" })),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQuery: () => ({ data: mocks.spend, isPending: false, isError: false }),
}))
vi.mock("@/lib/queryData", () => ({
  queryData: (q: { data: unknown }) => q.data,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.chatFlag,
}))
vi.mock("@/hooks/useHomeScreen", () => ({ requestMainAgent: vi.fn() }))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openSettings: mocks.openSettings }),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => ({
    message: () => "",
    setMessage: mocks.setMessage,
    focusMainInput: vi.fn(),
    isWaitingForResponse: () => false,
    handleSubmit: mocks.handleSubmit,
  }),
}))

const day = (d: number) => `2026-11-${String(d).padStart(2, "0")}T00:00:00Z`
const readySpend = (): UsageForecast =>
  UsageForecastSchema.parse({
    status: "estimate_ready",
    method: "recent_rate_baseline",
    range_available: true,
    history_days: 42,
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
    plan_fit: {
      plan: "Solo",
      verdict: "may_run_out",
      included_remaining_usd: 30,
      purchased_available_usd: 0,
      runout_dates_supported: false,
    },
    daily: Array.from({ length: 30 }, (_, i) => ({
      day: day(i + 1),
      ...(i <= 4 ? { recorded_cumulative_usd: 2 * (i + 1) } : {}),
      ...(i >= 4
        ? {
            projected_cumulative_usd: {
              q10: 10 + i,
              q50: 10 + 2 * i,
              q90: 10 + 3 * i,
            },
          }
        : {}),
    })),
  })
describe("Home month card", () => {
  beforeEach(() => {
    mocks.spend = readySpend()
    mocks.chatFlag = false
    mocks.openSettings.mockReset()
    mocks.setMessage.mockReset()
  })
  afterEach(cleanup)

  it("shows one insight, the range, plan fit and a Pele chart", () => {
    render(() => <MonthCard />)
    expect(screen.getByTestId("home-month-spend-headline").textContent).toMatch(
      /around \$60, likely \$35–\$85/
    )
    expect(screen.getByTestId("home-month-fit").textContent).toMatch(
      /Could use up your included credit/
    )
    const chart = screen.getByTestId("home-month-spend-chart")
    expect(chart.querySelector("svg.pele.cascade-chart")).not.toBeNull()
    expect(chart.querySelector("path.cascade-band")).not.toBeNull()
    expect(screen.getByText(/Based on your last 6 weeks/)).toBeTruthy()
    // No calibration before a stored prediction exists.
    expect(screen.queryByTestId("home-month-calibration")).toBeNull()
  })

  it("dates runout on the same UTC calendar as the reset", () => {
    const f = readySpend()
    mocks.spend = {
      ...f,
      plan_fit: {
        ...f.plan_fit!,
        verdict: "runs_out",
        reset_at: "2026-11-28T00:00:00Z",
        runout_dates_supported: true,
        // 01:00 UTC on Nov 18 is Nov 17 in the Americas.
        included_runout_earliest: "2026-11-18T01:00:00Z",
        included_runout_latest: "2026-11-24T01:00:00Z",
      },
    }
    render(() => <MonthCard />)
    expect(screen.getByTestId("home-month-fit").textContent).toMatch(
      /between Nov 18 and Nov 24/
    )
  })

  it("opens Settings usage when chat cannot answer with the same estimate", () => {
    render(() => <MonthCard />)
    fireEvent.click(screen.getByTestId("home-month-spend-open"))
    expect(mocks.openSettings).toHaveBeenCalledWith("usage")
    expect(mocks.setMessage).not.toHaveBeenCalled()
  })

  it("asks the existing chat forecast question when the chat tool is on", () => {
    mocks.chatFlag = true
    render(() => <MonthCard />)
    fireEvent.click(screen.getByTestId("home-month-spend-open"))
    expect(mocks.setMessage).toHaveBeenCalledWith(SPEND_CHAT_PROMPT)
    // Prefilled, not sent: sending may start a sponsored forecast.
    expect(mocks.handleSubmit).not.toHaveBeenCalled()
    expect(mocks.openSettings).not.toHaveBeenCalled()
  })

  it("says there is no forecast and shows only recorded credits", () => {
    mocks.spend = UsageForecastSchema.parse({
      status: "insufficient_history",
      range_available: false,
      recorded_this_month_usd: 4,
    })
    render(() => <MonthCard />)
    expect(screen.getByTestId("home-month-no-forecast").textContent).toMatch(
      /\$4 recorded this month.*No forecast yet/
    )
    expect(screen.queryByTestId("home-month-spend-chart")).toBeNull()
  })

  it("hides the whole card for payers without personal usage", () => {
    mocks.spend = UsageForecastSchema.parse({
      status: "usage_history_unavailable",
      range_available: false,
    })
    render(() => <MonthCard />)
    expect(screen.queryByTestId("home-month-spend")).toBeNull()
    expect(screen.queryByTestId("home-month")).toBeNull()
  })

  it("never calls a Cascade forecast without a range 'recent pace'", () => {
    const f = readySpend()
    mocks.spend = UsageForecastSchema.parse({
      ...f,
      method: undefined,
      range_available: false,
      months: f.months!.map((m) => ({ ...m, method: "cascade" })),
    })
    render(() => <MonthCard />)
    expect(screen.getByText("Cascade forecast · credits")).toBeTruthy()
    const headline = screen.getByTestId("home-month-spend-headline").textContent
    expect(headline).toMatch(/November lands around \$60\./)
    expect(headline).not.toMatch(/recent pace/)
  })

  it("makes no history claim when the server omits history_days", () => {
    mocks.spend = UsageForecastSchema.parse({
      ...readySpend(),
      history_days: undefined,
    })
    render(() => <MonthCard />)
    const card = screen.getByTestId("home-month-spend").textContent
    expect(card).toMatch(/Recomputed daily/)
    expect(card).not.toMatch(/Based on your last/)
  })
})
