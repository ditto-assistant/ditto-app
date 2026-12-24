import type { UsageForecast } from "@/api/usageForecast"
import { msg, type TranslateFn } from "@/i18n"

// Only the included allowance has a forecast. Purchased credits can still
// cover usage after it runs out.
export function planForecast(
  data: UsageForecast | undefined,
  plan: string,
  periodEnd: string,
  locale: string,
  t: TranslateFn,
  now = Date.now()
): string | undefined {
  const fit = data?.plan_fit
  const reset = Date.parse(periodEnd)
  if (
    data?.status !== "estimate_ready" ||
    !fit ||
    fit.plan !== plan ||
    !(reset > now) ||
    reset !== Date.parse(fit.reset_at ?? "") ||
    fit.included_remaining_usd <= 0
  )
    return undefined
  if (fit.verdict === "fits")
    return t(msg("Plan credits should last until reset"))
  if (fit.verdict !== "runs_out" && fit.verdict !== "may_run_out")
    return undefined

  const first = Date.parse(fit.included_runout_earliest ?? "")
  const last = Date.parse(fit.included_runout_latest ?? "")
  if (
    fit.runout_dates_supported &&
    now < first &&
    first <= last &&
    last <= reset
  ) {
    const dates = new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
    })
    return t(msg("Plan credits may run out {{dates}}"), {
      dates: dates.formatRange(first, last),
    })
  }
  return t(msg("Plan credits may run out before reset"))
}
