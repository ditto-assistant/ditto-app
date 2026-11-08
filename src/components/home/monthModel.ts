import type { UsageForecast, UsagePlanFit } from "@/api/usageForecast"
import { showForecastRange } from "@/components/modals/Settings/UsageForecast"
import type { CascadeChartInput } from "./cascadeChart"

/**
 * Pure shaping for Home's "This month" card. Nothing here invents a number:
 * every value is read from the usage forecast, and a missing input hides the
 * part that needs it rather than defaulting to zero.
 */

/** The prompt the card hands to chat, where analyze_billing_usage answers. */
export const SPEND_CHAT_PROMPT =
  "How is my Ditto credit usage tracking this month? Use my usage forecast."

export type ChartSpec = Omit<
  CascadeChartInput,
  "label" | "description" | "todayLabel"
>

export type SpendView =
  | { kind: "hidden" }
  | { kind: "no_forecast"; recorded?: number; reason: string }
  | {
      kind: "ready"
      monthStart: string
      recorded: number
      total: { q10: number; q50: number; q90: number }
      range: boolean
      /** Why there is no range, when there is none. */
      noRange?: "short_history" | "variable_usage" | "single_value"
      chart?: ChartSpec
      weeks: number | undefined
      method: "recent_pace" | "cascade"
    }

/** How much history the estimate rests on, in whole weeks (at least 1);
 *  undefined when the server did not say, so the card makes no claim. */
export const historyWeeks = (days: number | undefined) =>
  days === undefined ? undefined : Math.max(1, Math.round(days / 7))

export function spendView(f: UsageForecast | undefined): SpendView {
  if (!f || f.status === "usage_history_unavailable") return { kind: "hidden" }
  if (f.status !== "estimate_ready")
    return {
      kind: "no_forecast",
      recorded: f.recorded_this_month_usd,
      reason: f.status,
    }
  const month = f.months?.[0]
  // The current month is omitted when the forecast horizon cannot reach its
  // end; never extrapolate it here.
  if (!month || month.recorded_so_far_usd === undefined)
    return { kind: "no_forecast", reason: "horizon" }
  const total = month.projected_month_total_usd
  // Same rule as Settings: a range only when it is real and shows two values.
  const range = showForecastRange(f, total.q10, total.q90)
  return {
    kind: "ready",
    monthStart: month.start,
    recorded: month.recorded_so_far_usd,
    total,
    range,
    noRange: range ? undefined : noRangeReason(f),
    chart: spendChart(f, range),
    weeks: historyWeeks(f.history_days),
    method:
      (f.method ?? month.method) === "recent_rate_baseline"
        ? "recent_pace"
        : "cascade",
  }
}

/** Why a ready estimate has no range. A server without range_reason that
 *  still had a range we hid (low and high round to one value) gets
 *  "single_value", which needs no explanation. */
function noRangeReason(
  f: UsageForecast
): "short_history" | "variable_usage" | "single_value" {
  if (f.range_reason === "variable_usage") return "variable_usage"
  if (f.range_reason === "short_history" || !f.range_available)
    return "short_history"
  return "single_value"
}

/**
 * Daily series for the spend chart. The projection starts at the last
 * recorded point so the dashed line and band leave from "now", and the band
 * is drawn only when there is a real range.
 */
export function spendChart(
  f: UsageForecast,
  range: boolean
): ChartSpec | undefined {
  const days = f.daily ?? []
  if (days.length < 2) return undefined
  const todayIndex = days.reduce(
    (last, d, i) => (d.recorded_cumulative_usd !== undefined ? i : last),
    -1
  )
  if (todayIndex < 0) return undefined
  const now = days[todayIndex].recorded_cumulative_usd!
  const pick =
    (key: "q10" | "q50" | "q90") =>
    (d: (typeof days)[number], i: number): number | undefined =>
      i === todayIndex
        ? now
        : i > todayIndex
          ? d.projected_cumulative_usd?.[key]
          : undefined
  const expected = days.map(pick("q50"))
  const low = days.map(pick("q10"))
  const high = days.map(pick("q90"))
  const hasFuture = expected.some((v, i) => i > todayIndex && v !== undefined)
  const reference = f.last_month
    ? {
        value: f.last_month.actual_month_total_usd,
        label: monthShort(f.last_month.month),
      }
    : undefined
  const peak = Math.max(
    now,
    ...(range ? high : expected).filter((v): v is number => v !== undefined),
    reference?.value ?? 0
  )
  return {
    categories: days.map((d) => String(new Date(d.day).getUTCDate())),
    yMax: niceMax(peak * 1.08),
    actual: days.map((d) => d.recorded_cumulative_usd),
    expected: hasFuture ? expected : undefined,
    band: hasFuture && range ? { low, high } : undefined,
    reference,
  }
}

/** Month name alone, in the reader's locale (server months are UTC). */
export function monthLong(start: string) {
  return new Date(start).toLocaleString(undefined, {
    month: "long",
    timeZone: "UTC",
  })
}

export function monthShort(start: string) {
  return new Date(start).toLocaleString(undefined, {
    month: "short",
    timeZone: "UTC",
  })
}

/** A round axis top so the one gridline lands on a readable value. */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1
  const step = 10 ** Math.floor(Math.log10(v))
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10])
    if (m * step >= v) return m * step
  return 10 * step
}

export type FitTone = "good" | "warn" | "neutral"

/**
 * The plan-fit verdict the card shows, judged on the CENTRAL estimate. Older
 * servers warn when the upper scenario crosses the allowance, which tells a
 * high-variance account it will run out every month; with consumption until
 * reset present, "could use up" needs q50 over what is left and "likely to
 * use up" needs q10 over it.
 */
export function fitVerdict(
  fit: UsagePlanFit | undefined
): UsagePlanFit["verdict"] | undefined {
  if (!fit) return undefined
  const until = fit.consumption_until_reset_usd
  if (
    !until ||
    (fit.verdict !== "fits" &&
      fit.verdict !== "may_run_out" &&
      fit.verdict !== "runs_out")
  )
    return fit.verdict
  const left = fit.included_remaining_usd
  if (until.q10 > left) return "runs_out"
  if (until.q50 > left) return "may_run_out"
  return "fits"
}

export function fitTone(f: UsageForecast | undefined): FitTone {
  switch (fitVerdict(f?.plan_fit)) {
    case "fits":
      return "good"
    case "may_run_out":
    case "runs_out":
      return "warn"
    default:
      return "neutral"
  }
}
