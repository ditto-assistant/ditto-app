import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const ScenariosSchema = z.object({
  q10: z.number(),
  q50: z.number(),
  q90: z.number(),
})

// Mirrors backend usageadvisor.MonthEstimate (GET /api/v5/billing/usage-forecast).
// Display only: the server never dispatches a paid forecast for this view.
const DayPointSchema = z.object({
  day: z.string(),
  recorded_cumulative_usd: z.number().optional(),
  projected_cumulative_usd: ScenariosSchema.optional(),
})

// Forecast until the allowance resets against what is left of it. Runout
// dates are present only when the forecast supports dates (as in chat).
const PlanFitSchema = z.object({
  plan: z.string(),
  verdict: z.enum([
    "fits",
    "may_run_out",
    "runs_out",
    "no_included_allowance",
    "unknown",
  ]),
  reset_at: z.string().optional(),
  consumption_until_reset_usd: ScenariosSchema.optional(),
  included_remaining_usd: z.number(),
  purchased_available_usd: z.number(),
  runout_dates_supported: z.boolean(),
  included_runout_earliest: z.string().optional(),
  included_runout_latest: z.string().optional(),
})

// Last month's first shown estimate beside what was recorded.
const CalibrationSchema = z.object({
  month: z.string(),
  predicted_at: z.string(),
  method: z.string(),
  predicted_month_total_usd: ScenariosSchema,
  range_available: z.boolean(),
  actual_month_total_usd: z.number(),
  actual_within_range: z.boolean().optional(),
})

export const UsageForecastSchema = z.object({
  status: z.string(),
  method: z.string().optional(),
  range_available: z.boolean(),
  // Why there is no range: "short_history" (too few weeks at today's scale)
  // or "variable_usage" (spikes dominate). Older servers omit it.
  range_reason: z.string().optional(),
  // Home "This month" detail (all optional: older servers omit them).
  daily: z.array(DayPointSchema).optional(),
  plan_fit: PlanFitSchema.optional(),
  last_month: CalibrationSchema.optional(),
  history_days: z.number().optional(),
  recorded_this_month_usd: z.number().optional(),
  months: z
    .array(
      z.object({
        month: z.string(),
        start: z.string(),
        end: z.string(),
        recorded_so_far_usd: z.number().optional(),
        projected_month_total_usd: ScenariosSchema,
        method: z.string(),
      })
    )
    .optional(),
  byok_months: z
    .array(
      z.object({
        month: z.string(),
        start: z.string(),
        end: z.string(),
        tokens_at_recent_pace: ScenariosSchema,
      })
    )
    .optional(),
})
export type UsageForecast = z.infer<typeof UsageForecastSchema>
export type UsageDayPoint = z.infer<typeof DayPointSchema>
export type UsagePlanFit = z.infer<typeof PlanFitSchema>
export type UsageCalibration = z.infer<typeof CalibrationSchema>

export function getUsageForecast() {
  return fetchDittoAPIOrThrow(
    "/api/v5/billing/usage-forecast",
    UsageForecastSchema
  )
}
