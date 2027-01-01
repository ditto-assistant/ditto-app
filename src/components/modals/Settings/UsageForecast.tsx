import { useResourceBilling } from "@/hooks/useResourceBilling"
import { useWeeklyLimit } from "@/hooks/useWeeklyLimit"
import { useQuery } from "@tanstack/solid-query"
import { type Component, For, Show } from "solid-js"
import { getUsageForecast, type UsageForecast } from "@/api/usageForecast"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"

// Estimates are rough, so round to whole dollars below $100 and to $10 above.
export function forecastDollars(value: number): string {
  const v = Math.max(0, value)
  const rounded = v >= 100 ? Math.round(v / 10) * 10 : Math.round(v)
  return `$${rounded.toLocaleString()}`
}

/** A low–high range kept on one line so it never breaks at the dash. */
export function forecastRange(low: number, high: number): string {
  return `${forecastDollars(low)}–${forecastDollars(high)}`
}

export function forecastTokens(value: number): string {
  return Math.round(Math.max(0, value)).toLocaleString(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  })
}

/** Month names use UTC: the server's months are UTC calendar months. */
export function forecastMonthName(start: string): string {
  return new Date(start).toLocaleString(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
}

/** Low and high are shown only when they are real scenarios that differ. */
export function showForecastRange(
  forecast: UsageForecast,
  q10: number,
  q90: number
): boolean {
  return (
    forecast.range_available && forecastDollars(q10) !== forecastDollars(q90)
  )
}

/**
 * Calendar-month credit estimate for the personal payer. Display only: the
 * endpoint reuses today's cached forecast or the free recent-pace estimate
 * and never starts a paid forecast. BYOK is listed separately, in tokens.
 */
const UsageForecastSection: Component = () => {
  const t = useT()
  const { user } = useAuth()
  const query = useQuery(() => ({
    queryKey: ["billingUsageForecast", user()?.uid],
    queryFn: getUsageForecast,
    enabled: !!user()?.uid,
    retry: false,
    staleTime: 10 * 60_000,
  }))
  const weeklyLimit = useWeeklyLimit(useResourceBilling().snapshot)
  // A calendar month in dollars says nothing about a weekly limit.
  const months = (data: UsageForecast) =>
    weeklyLimit() ? [] : (data.months ?? [])
  const forecast = () => {
    const data = queryData(query)
    // Mount only when there is at least one line to show, never a bare heading.
    return data && (months(data).length || data.byok_months?.length)
      ? data
      : undefined
  }
  return (
    <Show when={forecast()}>
      {(current) => (
        <section
          class="space-y-2 text-sm"
          aria-label={t(msg("Estimated usage"))}
          data-testid="usage-forecast"
        >
          <h4 class="font-medium">
            <T>Estimated usage</T>
          </h4>
          <For each={months(current())}>
            {(month) => (
              <p data-testid="usage-forecast-month">
                <Show
                  when={showForecastRange(
                    current(),
                    month.projected_month_total_usd.q10,
                    month.projected_month_total_usd.q90
                  )}
                  fallback={
                    <T>
                      Estimated for <Var>{forecastMonthName(month.start)}</Var>:
                      ~
                      <Var>
                        {forecastDollars(month.projected_month_total_usd.q50)}
                      </Var>{" "}
                      at your recent pace.
                    </T>
                  }
                >
                  <T>
                    Estimated for <Var>{forecastMonthName(month.start)}</Var>: ~
                    <Var>
                      {forecastDollars(month.projected_month_total_usd.q50)}
                    </Var>{" "}
                    (likely{" "}
                    <Var>
                      <span class="whitespace-nowrap">
                        {forecastRange(
                          month.projected_month_total_usd.q10,
                          month.projected_month_total_usd.q90
                        )}
                      </span>
                    </Var>{" "}
                    at your recent pace).
                  </T>
                </Show>
              </p>
            )}
          </For>
          <For each={current().byok_months ?? []}>
            {(month) => (
              <p
                class="text-muted-foreground"
                data-testid="usage-forecast-byok"
              >
                <T>
                  On your own keys in{" "}
                  <Var>{forecastMonthName(month.start)}</Var>: about{" "}
                  <Var>{forecastTokens(month.tokens_at_recent_pace.q50)}</Var>{" "}
                  tokens, billed by your provider, not Ditto credits.
                </T>
              </p>
            )}
          </For>
          <p class="text-xs text-muted-foreground">
            <T>
              Not a quote. Estimates follow your recent usage and change when it
              does. Months are in UTC.
            </T>
          </p>
        </section>
      )}
    </Show>
  )
}

export default UsageForecastSection
