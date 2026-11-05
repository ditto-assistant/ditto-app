import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const ScenariosSchema = z.object({
  q10: z.number(),
  q50: z.number(),
  q90: z.number(),
})

// Mirrors backend usageadvisor.MonthEstimate (GET /api/v5/billing/usage-forecast).
// Display only: the server never dispatches a paid forecast for this view.
export const UsageForecastSchema = z.object({
  status: z.string(),
  method: z.string().optional(),
  range_available: z.boolean(),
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

export function getUsageForecast() {
  return fetchDittoAPIOrThrow(
    "/api/v5/billing/usage-forecast",
    UsageForecastSchema
  )
}
