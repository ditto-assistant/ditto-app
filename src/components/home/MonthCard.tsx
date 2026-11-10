import { useQuery } from "@tanstack/solid-query"
import { createMemo, Show } from "solid-js"
import { ArrowUpRight } from "lucide-solid"
import { getUsageForecast, type UsageForecast } from "@/api/usageForecast"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import {
  forecastDollars,
  forecastRange,
} from "@/components/modals/Settings/UsageForecast"
import { type CascadeChartInput, renderCascadeChart } from "./cascadeChart"
import {
  fitTone,
  fitVerdict,
  monthLong,
  SPEND_CHAT_PROMPT,
  spendView,
} from "./monthModel"

/** Chat forecast tool flag: the click-through goes to chat only when the
 *  agent can actually answer with the same estimate (analyze_billing_usage). */
const FLAG_USAGE_PLAN_FORECASTS = "usage_plan_forecasts"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
const quietButton = `inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focus}`
const tile = "rounded-[22px] border border-border/70 bg-card/50 p-5"

/**
 * Pele reads its palette from CSS variables, so the chart follows the app's
 * light/dark theme without re-rendering. The accent is the app's chart ink
 * (--chart-1): data uses a neutral ramp here unless semantics need colour.
 */
const chartTheme = {
  "--pele-bg": "transparent",
  "--pele-fg": "var(--foreground)",
  "--pele-muted": "var(--muted-foreground)",
  "--pele-line": "var(--foreground)",
  "--pele-surface": "var(--muted)",
  "--pele-surface-alt": "color-mix(in oklch, var(--border) 60%, transparent)",
  "--pele-border": "var(--border)",
  "--pele-font": "inherit",
  "--cascade-accent": "var(--chart-1, var(--foreground))",
}

function CascadeChart(props: { input: CascadeChartInput; testId: string }) {
  const svg = createMemo(() => {
    try {
      return renderCascadeChart(props.input)
    } catch (error) {
      console.warn("[home] chart render failed", error)
      return ""
    }
  })
  return (
    <Show when={svg()}>
      {/* Pele output: numbers and our own labels only; Pele escapes text. */}
      <div
        class="mt-3 w-full [&_svg]:h-auto [&_svg]:w-full"
        style={chartTheme}
        data-testid={props.testId}
        innerHTML={svg()}
      />
    </Show>
  )
}

const dayLabel = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone,
  })

/** This month's credit spend: secondary to Home's resume job, never blocking it. */
export default function MonthCard() {
  const t = useT()
  const { user } = useAuth()
  const surfaces = useSurfaceCoordinator()
  const compose = useOptionalComposeContext()
  const chatForecast = useFeature(FLAG_USAGE_PLAN_FORECASTS)

  // Same key as Settings' usage estimate: one cache, one set of numbers.
  const spendQuery = useQuery(() => ({
    queryKey: ["billingUsageForecast", user()?.uid],
    queryFn: getUsageForecast,
    enabled: !!user()?.uid,
    retry: false,
    staleTime: 10 * 60_000,
  }))
  const forecast = () => queryData(spendQuery) as UsageForecast | undefined
  const spend = createMemo(() => spendView(forecast()))

  // Opens Main chat with the question ready to send. It is not sent for the
  // person: sending can start a sponsored forecast, which is their call.
  const ask = (prompt: string) => {
    if (!compose) return
    requestMainAgent()
    if (compose.message().trim()) {
      toast.info(t(msg("Send or clear your unsent message, then ask again.")))
    } else {
      compose.setMessage(prompt)
    }
    requestAnimationFrame(() => compose.focusMainInput())
  }
  // Home and chat must not diverge: chat is used only when its forecast tool
  // exists; otherwise the details are the same estimate in Settings.
  const openSpend = () =>
    chatForecast() && compose
      ? ask(SPEND_CHAT_PROMPT)
      : surfaces.openSettings("usage")

  const fitLine = () => {
    const fit = forecast()?.plan_fit
    if (!fit) return ""
    // Allowance periods are UTC, like the server months; runout dates use the
    // same calendar so they line up with the reset date.
    const reset = fit.reset_at ? dayLabel(fit.reset_at, "UTC") : ""
    const runout =
      fit.runout_dates_supported && fit.included_runout_earliest
        ? fit.included_runout_latest
          ? t(msg("between {{from}} and {{to}}"), {
              from: dayLabel(fit.included_runout_earliest, "UTC"),
              to: dayLabel(fit.included_runout_latest, "UTC"),
            })
          : t(msg("from {{from}}"), {
              from: dayLabel(fit.included_runout_earliest, "UTC"),
            })
        : ""
    // Judged on the central estimate (fitVerdict), never the upper scenario.
    switch (fitVerdict(fit)) {
      case "fits":
        return reset
          ? t(msg("Fits your {{plan}} allowance until it resets {{reset}}."), {
              plan: fit.plan,
              reset,
            })
          : t(msg("Fits your {{plan}} allowance."), { plan: fit.plan })
      case "may_run_out":
        return runout
          ? t(msg("Could use up your included credit {{when}}."), {
              when: runout,
            })
          : reset
            ? t(
                msg(
                  "Could use up your included credit before it resets {{reset}}."
                ),
                { reset }
              )
            : t(msg("Could use up your included credit before it resets."))
      case "runs_out":
        return runout
          ? t(msg("Likely to use up your included credit {{when}}."), {
              when: runout,
            })
          : reset
            ? t(
                msg(
                  "Likely to use up your included credit before it resets {{reset}}."
                ),
                { reset }
              )
            : t(msg("Likely to use up your included credit before it resets."))
      case "no_included_allowance":
        return t(msg("Pay as you go: credits are charged as you use them."))
      default:
        return ""
    }
  }

  const noForecastReason = (reason: string) =>
    reason === "historical_pricing_incomplete"
      ? t(msg("Some usage has no current price, so there is no forecast."))
      : t(
          msg(
            "No forecast yet: there isn’t enough usage history to estimate this month."
          )
        )

  type Ready = Extract<ReturnType<typeof spendView>, { kind: "ready" }>
  const rangeLine = (s: Ready) => {
    if (s.range)
      return t(msg("Likely {{range}}."), {
        range: forecastRange(s.total.q10, s.total.q90),
      })
    switch (s.noRange) {
      case "short_history":
        return t(msg("Not enough steady history for a range yet."))
      case "variable_usage":
        return t(
          msg("Your usage swings a lot from week to week, so this is rough.")
        )
      default:
        return ""
    }
  }
  // Say what the number rests on. Recent pace is the last four weeks (fewer
  // for a newer account); Cascade reads the whole history.
  const footnote = (s: Ready) => {
    if (!s.weeks) return t(msg("Recomputed daily. An estimate, not a promise."))
    if (s.method === "cascade")
      return t(
        msg(
          "Based on your last {{weeks}} weeks. Recomputed daily. An estimate, not a promise."
        ),
        { weeks: s.weeks }
      )
    const pace = Math.min(4, s.weeks)
    return pace === 1
      ? t(
          msg(
            "Pace from your last week. Recomputed daily. An estimate, not a promise."
          )
        )
      : t(
          msg(
            "Pace from your last {{weeks}} weeks. Recomputed daily. An estimate, not a promise."
          ),
          { weeks: pace }
        )
  }

  return (
    <Show when={spend().kind !== "hidden"}>
      <section
        class="mt-9"
        aria-labelledby="home-month-title"
        data-testid="home-month"
      >
        <div class="mb-4 flex items-baseline justify-between gap-3">
          <h2
            id="home-month-title"
            class="text-xl font-semibold tracking-tight"
          >
            {t(msg("This month"))}
          </h2>
        </div>
        <div class={tile} data-testid="home-month-spend">
          <Show
            when={(() => {
              const s = spend()
              return s.kind === "ready" ? s : undefined
            })()}
            fallback={
              <Show
                when={(() => {
                  const s = spend()
                  return s.kind === "no_forecast" ? s : undefined
                })()}
              >
                {(s) => (
                  <div data-testid="home-month-no-forecast">
                    <p class="text-sm font-medium">{t(msg("Credits"))}</p>
                    <Show when={s().recorded !== undefined}>
                      <p class="mt-2 text-2xl font-semibold tabular-nums">
                        {t(msg("{{amount}} recorded this month"), {
                          amount: forecastDollars(s().recorded ?? 0),
                        })}
                      </p>
                    </Show>
                    <p class="mt-2 text-sm text-muted-foreground">
                      {noForecastReason(s().reason)}
                    </p>
                  </div>
                )}
              </Show>
            }
          >
            {(s) => (
              <>
                <p class="text-sm text-muted-foreground">
                  {s().method === "cascade"
                    ? t(msg("Cascade forecast · credits"))
                    : t(msg("Recent pace · credits"))}
                </p>
                {/* The central estimate leads; the range is supporting text.
                    A wide range never becomes the headline number. */}
                <p
                  class="mt-1 text-2xl font-semibold tracking-tight tabular-nums"
                  data-testid="home-month-spend-headline"
                >
                  {t(msg("About {{likely}} in {{month}}"), {
                    month: monthLong(s().monthStart),
                    likely: forecastDollars(s().total.q50),
                  })}
                </p>
                <Show when={rangeLine(s())}>
                  {(line) => (
                    <p
                      class="mt-0.5 text-sm text-muted-foreground"
                      data-testid="home-month-spend-range"
                    >
                      {line()}
                    </p>
                  )}
                </Show>
                <p class="mt-1 text-sm text-muted-foreground">
                  {t(msg("{{amount}} used so far."), {
                    amount: forecastDollars(s().recorded),
                  })}{" "}
                  <span
                    class={cn(
                      fitTone(forecast()) === "warn" &&
                        "font-medium text-foreground"
                    )}
                    data-testid="home-month-fit"
                  >
                    {fitLine()}
                  </span>
                </p>
                <Show when={s().chart}>
                  {(chart) => (
                    <CascadeChart
                      testId="home-month-spend-chart"
                      input={{
                        ...chart(),
                        label: t(msg("Credits this month")),
                        description: s().range
                          ? t(
                              msg(
                                "Used {{used}} so far; about {{likely}} by month end, likely {{range}}."
                              ),
                              {
                                used: forecastDollars(s().recorded),
                                likely: forecastDollars(s().total.q50),
                                range: forecastRange(
                                  s().total.q10,
                                  s().total.q90
                                ),
                              }
                            )
                          : t(
                              msg(
                                "Used {{used}} so far; about {{likely}} by month end."
                              ),
                              {
                                used: forecastDollars(s().recorded),
                                likely: forecastDollars(s().total.q50),
                              }
                            ),
                        todayLabel: t(msg("today")),
                        actualLabel: forecastDollars(s().recorded),
                        // The end label is the central estimate only; the
                        // band carries the range without a second number.
                        endLabel: forecastDollars(s().total.q50),
                      }}
                    />
                  )}
                </Show>
                <Calibration forecast={forecast()} />
                <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p class="text-[11px] text-muted-foreground">
                    {footnote(s())}
                  </p>
                  <button
                    type="button"
                    class={quietButton}
                    onClick={openSpend}
                    data-testid="home-month-spend-open"
                  >
                    {chatForecast() && compose
                      ? t(msg("Ask Ditto about this month"))
                      : t(msg("Usage details"))}
                    <ArrowUpRight size={15} />
                  </button>
                </div>
              </>
            )}
          </Show>
        </div>
      </section>
    </Show>
  )
}

function Calibration(props: { forecast: UsageForecast | undefined }) {
  const t = useT()
  const last = () => props.forecast?.last_month
  return (
    <Show when={last()}>
      {(c) => {
        const p = () => c().predicted_month_total_usd
        const max = () => Math.max(p().q90, c().actual_month_total_usd, 1) * 1.1
        const pct = (v: number) => `${Math.min(100, (v / max()) * 100)}%`
        return (
          <div
            class="mt-3 rounded-xl bg-muted/50 px-3 py-2"
            data-testid="home-month-calibration"
          >
            <p class="text-xs text-muted-foreground">
              {c().range_available
                ? t(
                    msg(
                      "{{month}}: predicted {{range}} · actual {{actual}}{{verdict}}"
                    ),
                    {
                      month: monthLong(c().month),
                      range: forecastRange(p().q10, p().q90),
                      actual: forecastDollars(c().actual_month_total_usd),
                      verdict:
                        c().actual_within_range === undefined
                          ? ""
                          : c().actual_within_range
                            ? t(msg(" · inside the range"))
                            : t(msg(" · outside the range")),
                    }
                  )
                : t(
                    msg(
                      "{{month}}: predicted about {{likely}} · actual {{actual}}"
                    ),
                    {
                      month: monthLong(c().month),
                      likely: forecastDollars(p().q50),
                      actual: forecastDollars(c().actual_month_total_usd),
                    }
                  )}
            </p>
            {/* Range strip: the predicted band and where the month landed. */}
            <div
              class="relative mt-2 h-2 rounded-full bg-border/50"
              aria-hidden="true"
            >
              <div
                class="absolute inset-y-0 rounded-full bg-primary/30"
                style={{
                  left: pct(c().range_available ? p().q10 : p().q50),
                  width: `calc(${pct(c().range_available ? p().q90 : p().q50)} - ${pct(c().range_available ? p().q10 : p().q50)} + 2px)`,
                }}
              />
              <div
                class="absolute -top-0.5 h-3 w-0.5 rounded bg-foreground"
                style={{ left: pct(c().actual_month_total_usd) }}
              />
            </div>
          </div>
        )
      }}
    </Show>
  )
}
