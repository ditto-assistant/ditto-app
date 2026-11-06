import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-solid"
import { msg, useT } from "@/i18n"
import {
  HOME_DATA_LIMITS,
  type HomeChartVisual,
  type HomeDataEvent,
  type HomeDataPoint,
  type HomeDataVisual,
  type HomeEventVisual,
  type HomeStatsVisual,
} from "./homeDataVisual"

export type * from "./homeDataVisual"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
const control = `inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg text-xs transition-colors hover:bg-muted ${focus}`
const colors = [
  "var(--chart-1)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-2)",
]
const dashes = [undefined, "7 4", "2 4", "10 3 2 3"]
const dayPattern = /^\d{4}-\d{2}-\d{2}$/
const timestampPattern = /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/i

interface FormatProps {
  locale?: string
  timeZone?: string
  onOpenSource: (id: string) => void
}

function validDate(value: string, allDay = false): boolean {
  if (!(allDay ? dayPattern : timestampPattern).test(value)) return false
  const parsed = new Date(allDay ? `${value}T12:00:00Z` : value)
  return (
    Number.isFinite(parsed.getTime()) &&
    (!allDay || parsed.toISOString().slice(0, 10) === value)
  )
}

function dateText(
  value: string,
  props: FormatProps,
  options: Intl.DateTimeFormatOptions,
  allDay = false
): string {
  return new Intl.DateTimeFormat(props.locale, {
    ...options,
    timeZone: allDay ? "UTC" : props.timeZone,
  }).format(new Date(allDay ? `${value}T12:00:00Z` : value))
}

function dayKey(event: HomeDataEvent, timeZone?: string): string {
  if (event.allDay) return event.startAt
  const parts = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  }).formatToParts(new Date(event.startAt))
  return ["year", "month", "day"]
    .map((type) => parts.find((part) => part.type === type)!.value)
    .join("-")
}

function lastEventDay(event: HomeDataEvent, timeZone?: string): string {
  if (!event.endAt) return dayKey(event, timeZone)
  const last = new Date(Date.parse(event.endAt) - 1)
  return event.allDay
    ? last.toISOString().slice(0, 10)
    : dayKey({ ...event, startAt: last.toISOString() }, timeZone)
}

function validSources(ids: readonly string[]): boolean {
  return (
    ids.length > 0 &&
    ids.length <= 80 &&
    ids.every((id) => typeof id === "string" && !!id.trim())
  )
}

function finite(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER
}

function validVisual(data: HomeDataVisual): boolean {
  if ("events" in data) {
    return (
      data.events.length <= HOME_DATA_LIMITS.events &&
      data.events.every(
        (event) =>
          validDate(event.startAt, event.allDay) &&
          (!event.endAt ||
            (validDate(event.endAt, event.allDay) &&
              (event.allDay
                ? Date.parse(event.endAt) > Date.parse(event.startAt)
                : Date.parse(event.endAt) >= Date.parse(event.startAt)))) &&
          validSources(event.sourceIds)
      )
    )
  }
  if (data.kind === "stats") {
    return (
      data.metrics.length <= HOME_DATA_LIMITS.metrics &&
      data.metrics.every(
        (metric) => finite(metric.value) && validSources(metric.sourceIds)
      )
    )
  }
  return (
    data.series.length <= HOME_DATA_LIMITS.series &&
    data.series.every(
      (series) =>
        series.points.length <= HOME_DATA_LIMITS.points &&
        series.points.every(
          (point) =>
            finite(point.x) &&
            finite(point.y) &&
            validSources(point.sourceIds) &&
            (data.xType !== "time" ||
              Number.isFinite(new Date(point.x).getTime()))
        )
    )
  )
}

function SourceLinks(props: {
  ids: readonly string[]
  label: string
  onOpenSource: (id: string) => void
}) {
  const t = useT()
  return (
    <span class="flex flex-wrap items-center gap-1">
      <For each={props.ids}>
        {(id, index) => (
          <button
            type="button"
            class={`${control} px-2 text-muted-foreground hover:text-foreground`}
            aria-label={t(msg("Open source {{number}} for {{label}}"), {
              number: index() + 1,
              label: props.label,
            })}
            onClick={() => props.onOpenSource(id)}
          >
            {props.ids.length === 1
              ? t(msg("Source"))
              : t(msg("Source {{number}}"), { number: index() + 1 })}
            <ArrowUpRight size={13} aria-hidden="true" />
          </button>
        )}
      </For>
    </span>
  )
}

/** Columns follow the available canvas, including changes to the app sidebar. */
export function HomeDataGrid(props: {
  children: JSX.Element
  class?: string
  layouts?: readonly string[]
}) {
  const calendarIndex = () => {
    const layouts = props.layouts
    if (
      layouts?.length !== 3 ||
      layouts.filter((layout) => layout === "calendar").length !== 1
    )
      return -1
    const supported = new Set([
      "calendar",
      "timeline",
      "line",
      "bar",
      "area",
      "scatter",
      "stats",
    ])
    return layouts.every((layout) => supported.has(layout))
      ? layouts.indexOf("calendar")
      : -1
  }
  const calendarPlacement = [
    "@min-[640px]/home-data:[&>:nth-child(1)]:col-start-1 @min-[640px]/home-data:[&>:nth-child(1)]:col-span-1 @min-[640px]/home-data:[&>:nth-child(1)]:row-start-1 @min-[640px]/home-data:[&>:nth-child(1)]:row-span-2",
    "@min-[640px]/home-data:[&>:nth-child(2)]:col-start-1 @min-[640px]/home-data:[&>:nth-child(2)]:col-span-1 @min-[640px]/home-data:[&>:nth-child(2)]:row-start-1 @min-[640px]/home-data:[&>:nth-child(2)]:row-span-2",
    "@min-[640px]/home-data:[&>:nth-child(3)]:col-start-1 @min-[640px]/home-data:[&>:nth-child(3)]:col-span-1 @min-[640px]/home-data:[&>:nth-child(3)]:row-start-1 @min-[640px]/home-data:[&>:nth-child(3)]:row-span-2",
  ]
  return (
    <div class={["@container/home-data w-full min-w-0", props.class]}>
      <div
        class={[
          "flex w-full min-w-0 flex-wrap items-stretch gap-4 [&>*]:h-auto [&>*]:min-w-0 [&>*]:grow [&>*]:basis-full",
          calendarIndex() >= 0
            ? "@min-[640px]/home-data:grid @min-[640px]/home-data:grid-cols-2 @min-[640px]/home-data:[&>*]:col-start-2 @min-[1060px]/home-data:grid-cols-3 @min-[1060px]/home-data:[&>*]:col-span-2 @min-[1060px]/home-data:[&>*]:col-start-2"
            : "@min-[640px]/home-data:[&>*]:basis-[calc(50%_-_0.5rem)] @min-[1060px]/home-data:[&>*]:basis-[calc(33.333333%_-_0.666667rem)]",
          calendarIndex() >= 0 && calendarPlacement[calendarIndex()],
        ]}
      >
        {props.children}
      </div>
    </div>
  )
}

export function HomeDataPanel(
  props: FormatProps & {
    data: HomeDataVisual
    class?: string
    embedded?: boolean
  }
) {
  const t = useT()
  const valid = createMemo(() => validVisual(props.data))
  const events = () =>
    props.data.kind === "calendar" || props.data.kind === "timeline"
      ? (props.data as HomeEventVisual)
      : null
  const stats = () =>
    props.data.kind === "stats" ? (props.data as HomeStatsVisual) : null
  const chart = () =>
    "series" in props.data ? (props.data as HomeChartVisual) : null
  return (
    <article
      class={[
        "@container/data-panel w-full min-w-0",
        !props.embedded &&
          "rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5",
        props.class,
      ]}
      aria-label={props.data.title}
      data-home-data-panel={props.data.kind}
    >
      <Show when={!props.embedded}>
        <header class="mb-5">
          <h3 class="break-words text-base font-semibold leading-snug tracking-tight">
            {props.data.title}
          </h3>
          <Show when={props.data.description}>
            <p class="mt-1.5 max-w-[70ch] break-words text-sm leading-relaxed text-muted-foreground">
              {props.data.description}
            </p>
          </Show>
        </header>
      </Show>
      <Show
        when={valid()}
        fallback={
          <p role="status" class="py-5 text-sm text-muted-foreground">
            {t(
              msg(
                "This view needs valid, source-linked data. Refresh Home to try again."
              )
            )}
          </p>
        }
      >
        <Show when={events()}>
          {(data) => (
            <EventView
              data={data()}
              locale={props.locale}
              timeZone={props.timeZone}
              onOpenSource={props.onOpenSource}
            />
          )}
        </Show>
        <Show when={stats()}>
          {(data) => (
            <StatsView
              data={data()}
              locale={props.locale}
              onOpenSource={props.onOpenSource}
            />
          )}
        </Show>
        <Show when={chart()}>
          {(data) => (
            <ChartView
              data={data()}
              locale={props.locale}
              timeZone={props.timeZone}
              onOpenSource={props.onOpenSource}
            />
          )}
        </Show>
        <Show when={props.data.basisLabel}>
          <p class="mt-3 text-xs leading-relaxed text-muted-foreground">
            {props.data.basisLabel}
          </p>
        </Show>
      </Show>
      <Show when={props.data.updatedAt && validDate(props.data.updatedAt)}>
        <p class="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
          {t(msg("Updated"))}{" "}
          <time datetime={props.data.updatedAt}>
            {dateText(props.data.updatedAt!, props, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
          </time>
        </p>
      </Show>
    </article>
  )
}

function StatsView(props: FormatProps & { data: HomeStatsVisual }) {
  const t = useT()
  const horizontal = () =>
    props.data.metrics.length === 3 || props.data.metrics.length === 4
  const number = (value: number) =>
    new Intl.NumberFormat(props.locale, {
      maximumSignificantDigits: 21,
    }).format(value)
  return (
    <Show
      when={props.data.metrics.length}
      fallback={
        <p class="py-5 text-sm text-muted-foreground">
          {t(msg("No measurements in this view."))}
        </p>
      }
    >
      <dl
        class={[
          "divide-y divide-border",
          horizontal() &&
            "@min-[600px]/data-panel:grid @min-[600px]/data-panel:gap-5 @min-[600px]/data-panel:divide-y-0",
          props.data.metrics.length === 3 &&
            "@min-[600px]/data-panel:grid-cols-3",
          props.data.metrics.length === 4 &&
            "@min-[600px]/data-panel:grid-cols-4",
        ]}
      >
        <For each={props.data.metrics} keyed={(metric) => metric.id}>
          {(metric) => (
            <div
              class={[
                "flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0",
                horizontal() &&
                  "@min-[600px]/data-panel:flex-col @min-[600px]/data-panel:items-start @min-[600px]/data-panel:justify-start @min-[600px]/data-panel:py-0",
              ]}
            >
              <dt
                class={[
                  "min-w-0 flex-1 break-words text-sm text-muted-foreground",
                  horizontal() && "@min-[600px]/data-panel:flex-none",
                ]}
              >
                {metric().label}
              </dt>
              <dd
                class={[
                  "flex max-w-full flex-wrap items-baseline justify-end gap-1.5 break-words tabular-nums",
                  horizontal() &&
                    "@min-[600px]/data-panel:mt-2 @min-[600px]/data-panel:justify-start",
                ]}
              >
                <span class="text-2xl font-semibold tracking-tight">
                  {number(metric().value)}
                </span>
                <Show when={metric().unit}>
                  <span class="text-xs text-muted-foreground">
                    {metric().unit}
                  </span>
                </Show>
              </dd>
              <div
                class={[
                  "flex w-full justify-end",
                  horizontal() && "@min-[600px]/data-panel:justify-start",
                ]}
              >
                <SourceLinks
                  ids={metric().sourceIds}
                  label={metric().label}
                  onOpenSource={props.onOpenSource}
                />
              </div>
            </div>
          )}
        </For>
      </dl>
    </Show>
  )
}

function EventView(props: FormatProps & { data: HomeEventVisual }) {
  const t = useT()
  const events = createMemo(() =>
    [...props.data.events].sort(
      (a, b) =>
        dayKey(a, props.timeZone).localeCompare(dayKey(b, props.timeZone)) ||
        Date.parse(a.startAt) - Date.parse(b.startAt)
    )
  )
  const [browsedMonth, setBrowsedMonth] = createSignal<string | null>(null)
  const [agendaExpanded, setAgendaExpanded] = createSignal(false)
  const agendaId = createUniqueId()
  const windowKey = createMemo(() =>
    JSON.stringify([
      props.data.datasetKey,
      props.data.rangeStart,
      props.data.rangeEnd,
      props.timeZone,
    ])
  )
  createEffect(windowKey, () => {
    setBrowsedMonth(null)
    setAgendaExpanded(false)
  })
  const initialMonth = () => {
    const firstEvent = events()[0]
    if (firstEvent) return dayKey(firstEvent, props.timeZone).slice(0, 7)
    const rangeStart = props.data.rangeStart
    if (rangeStart && validDate(rangeStart, dayPattern.test(rangeStart))) {
      return dayKey(
        {
          id: "range-start",
          title: "",
          startAt: rangeStart,
          allDay: dayPattern.test(rangeStart),
          sourceIds: [],
        },
        props.timeZone
      ).slice(0, 7)
    }
    return dayKey(
      {
        id: "today",
        title: "",
        startAt: new Date().toISOString(),
        sourceIds: [],
      },
      props.timeZone
    ).slice(0, 7)
  }
  const month = () => browsedMonth() ?? initialMonth()
  const visible = () =>
    props.data.kind === "calendar"
      ? events().filter(
          (event) =>
            dayKey(event, props.timeZone).slice(0, 7) <= month()! &&
            lastEventDay(event, props.timeZone).slice(0, 7) >= month()!
        )
      : events()
  const displayedEvents = () =>
    props.data.kind === "calendar" && !agendaExpanded()
      ? visible().slice(0, 2)
      : visible()
  const monthDate = () => new Date(`${month()}-01T12:00:00Z`)
  const monthLabel = () =>
    new Intl.DateTimeFormat(props.locale, {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(monthDate())
  const stepMonth = (step: number) => {
    const next = monthDate()
    next.setUTCMonth(next.getUTCMonth() + step)
    setBrowsedMonth(next.toISOString().slice(0, 7))
    setAgendaExpanded(false)
  }
  const days = createMemo(() => {
    if (!month()) return []
    const first = monthDate()
    const count = new Date(
      Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)
    ).getUTCDate()
    // Monday-first. Headers come from the same fixed reference week.
    const offset = (first.getUTCDay() + 6) % 7
    return Array.from(
      { length: Math.ceil((offset + count) / 7) * 7 },
      (_, i) => {
        const day = i - offset + 1
        return day > 0 && day <= count
          ? `${month()}-${String(day).padStart(2, "0")}`
          : null
      }
    )
  })
  const weekday = (index: number) =>
    new Intl.DateTimeFormat(props.locale, {
      weekday: "narrow",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(2026, 0, 5 + index)))
  return (
    <Show
      when={props.data.kind === "calendar" || events().length}
      fallback={
        <p class="py-5 text-sm text-muted-foreground">
          {t(msg("No dated events in this view."))}
        </p>
      }
    >
      <div
        class={
          props.data.kind === "calendar"
            ? "grid min-w-0 gap-5 @min-[600px]/data-panel:grid-cols-[minmax(220px,0.9fr)_minmax(0,1.1fr)]"
            : ""
        }
      >
        <Show when={props.data.kind === "calendar" && month()}>
          <div>
            <div class="mb-2 flex items-center justify-between gap-1">
              <p class="text-sm font-semibold" aria-live="polite">
                {monthLabel()}
              </p>
              <span class="flex">
                <button
                  type="button"
                  class={control}
                  onClick={() => stepMonth(-1)}
                  aria-label={t(msg("Previous month"))}
                >
                  <ChevronLeft size={17} />
                </button>
                <button
                  type="button"
                  class={control}
                  onClick={() => stepMonth(1)}
                  aria-label={t(msg("Next month"))}
                >
                  <ChevronRight size={17} />
                </button>
              </span>
            </div>
            <div
              class="grid grid-cols-7 text-center text-xs"
              aria-hidden="true"
            >
              <For each={[0, 1, 2, 3, 4, 5, 6]}>
                {(i) => (
                  <span class="pb-2 text-muted-foreground">{weekday(i)}</span>
                )}
              </For>
              <For each={days()}>
                {(day) => {
                  const count = () =>
                    day
                      ? events().filter(
                          (event) =>
                            dayKey(event, props.timeZone) <= day &&
                            lastEventDay(event, props.timeZone) >= day
                        ).length
                      : 0
                  return (
                    <span
                      class={[
                        "flex h-10 flex-col items-center justify-center gap-1 rounded-lg tabular-nums",
                        count() > 0
                          ? "bg-primary/10 font-semibold text-foreground"
                          : "text-muted-foreground",
                      ]}
                    >
                      {day ? Number(day.slice(-2)) : ""}
                      <span
                        class={
                          count() > 0
                            ? "h-1 w-1 rounded-full bg-current"
                            : "h-1 w-1"
                        }
                      />
                    </span>
                  )
                }}
              </For>
            </div>
            <p class="mt-3 text-xs leading-relaxed text-muted-foreground">
              {t(msg("Marked dates have events in this month."))}
            </p>
          </div>
        </Show>
        <div>
          <Show
            when={visible().length}
            fallback={
              <p class="py-5 text-sm text-muted-foreground">
                {t(
                  msg(
                    "No matching events from this search in the displayed month."
                  )
                )}
              </p>
            }
          >
            <ol id={agendaId} class="divide-y divide-border">
              <For each={displayedEvents()} keyed={(event) => event.id}>
                {(event) => (
                  <li class="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-3 py-3 first:pt-0 last:pb-0">
                    <div
                      class="pt-0.5 text-center tabular-nums"
                      aria-hidden="true"
                    >
                      <p class="text-xs text-muted-foreground">
                        {dateText(
                          event().startAt,
                          props,
                          { month: "short" },
                          event().allDay
                        )}
                      </p>
                      <p class="mt-0.5 text-xl font-semibold tracking-tight">
                        {dateText(
                          event().startAt,
                          props,
                          { day: "numeric" },
                          event().allDay
                        )}
                      </p>
                    </div>
                    <div class="min-w-0">
                      <p class="break-words text-sm font-medium leading-snug">
                        {event().title}
                      </p>
                      <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
                        <time datetime={event().startAt}>
                          {dateText(
                            event().startAt,
                            props,
                            {
                              weekday: "short",
                              month: "short",
                              day: "numeric",
                              ...(event().allDay
                                ? {}
                                : { hour: "numeric", minute: "2-digit" }),
                            },
                            event().allDay
                          )}
                        </time>
                        <Show when={event().allDay}>
                          <Show
                            when={
                              event().endAt &&
                              lastEventDay(event(), props.timeZone) !==
                                event().startAt
                            }
                          >
                            {" – "}
                            <time
                              datetime={lastEventDay(event(), props.timeZone)}
                            >
                              {dateText(
                                lastEventDay(event(), props.timeZone),
                                props,
                                { month: "short", day: "numeric" },
                                true
                              )}
                            </time>
                          </Show>{" "}
                          · {t(msg("All day"))}
                        </Show>
                        <Show when={event().endAt && !event().allDay}>
                          {" – "}
                          <time datetime={event().endAt}>
                            {dateText(event().endAt!, props, {
                              month: "short",
                              day: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </time>
                        </Show>
                      </p>
                      <SourceLinks
                        ids={event().sourceIds}
                        label={event().title}
                        onOpenSource={props.onOpenSource}
                      />
                    </div>
                  </li>
                )}
              </For>
            </ol>
            <Show when={props.data.kind === "calendar" && visible().length > 2}>
              <button
                type="button"
                class={`${control} mt-2 px-3 text-muted-foreground hover:text-foreground`}
                aria-expanded={agendaExpanded() ? "true" : "false"}
                aria-controls={agendaId}
                onClick={() => setAgendaExpanded((current) => !current)}
              >
                {agendaExpanded()
                  ? t(msg("Show less"))
                  : t(msg("Show all {{count}} events"), {
                      count: visible().length,
                    })}
              </button>
            </Show>
          </Show>
        </div>
      </div>
    </Show>
  )
}

function validRange(point: HomeDataPoint, basis?: string): boolean {
  return (
    !!basis?.trim() &&
    point.lower !== undefined &&
    point.upper !== undefined &&
    finite(point.lower) &&
    finite(point.upper) &&
    point.lower <= point.y &&
    point.y <= point.upper
  )
}

function extent(
  values: number[],
  options: {
    includeZero?: boolean
    singletonPadding?: number
    nonnegativeZero?: boolean
  } = {}
): [number, number] {
  let min = Math.min(...values, ...(options.includeZero ? [0] : []))
  let max = Math.max(...values, ...(options.includeZero ? [0] : []))
  if (min === max) {
    if (min === 0 && options.nonnegativeZero) return [0, 1]
    const pad = options.singletonPadding ?? Math.max(Math.abs(min) * 0.05, 1)
    min -= pad
    max += pad
  }
  return [min, max]
}

function ChartView(props: FormatProps & { data: HomeChartVisual }) {
  const t = useT()
  const series = createMemo(() =>
    props.data.series.map((item) => ({
      ...item,
      points: [...item.points].sort((a, b) => a.x - b.x),
    }))
  )
  const points = () => series().flatMap((item) => item.points)
  const hasRanges = () =>
    points().some(
      (point) => point.lower !== undefined || point.upper !== undefined
    )
  const rangesValid = () =>
    points().some((point) => validRange(point, props.data.basisLabel))
  const hiddenRanges = () =>
    points().some(
      (point) =>
        (point.lower !== undefined || point.upper !== undefined) &&
        !validRange(point, props.data.basisLabel)
    )
  const xDomain = () =>
    extent(
      points().map((point) => point.x),
      {
        // A timestamp's distance from 1970 is not a meaningful display interval.
        singletonPadding:
          props.data.xType === "time" ? 12 * 60 * 60 * 1000 : undefined,
      }
    )
  const yDomain = () =>
    extent(
      points().flatMap((point) =>
        validRange(point, props.data.basisLabel)
          ? [point.y, point.lower!, point.upper!]
          : [point.y]
      ),
      {
        includeZero: props.data.kind === "bar" || props.data.kind === "area",
        nonnegativeZero: true,
      }
    )
  const x = (value: number) => {
    const inset = props.data.kind === "bar" ? 74 : 16
    return (
      inset +
      ((value - xDomain()[0]) / (xDomain()[1] - xDomain()[0])) *
        (520 - inset * 2)
    )
  }
  const y = (value: number) =>
    12 + (1 - (value - yDomain()[0]) / (yDomain()[1] - yDomain()[0])) * 176
  const baseline = () => y(Math.max(yDomain()[0], Math.min(0, yDomain()[1])))
  const path = (items: readonly HomeDataPoint[]) =>
    items
      .map((point, i) => `${i ? "L" : "M"}${x(point.x)},${y(point.y)}`)
      .join(" ")
  const valueText = (value: number, compact = false) =>
    new Intl.NumberFormat(props.locale, {
      notation: compact ? "compact" : "standard",
      ...(compact
        ? { maximumFractionDigits: 2 }
        : { maximumSignificantDigits: 21 }),
    }).format(value)
  const xText = (value: number) =>
    props.data.xType === "time"
      ? new Intl.DateTimeFormat(props.locale, {
          month: "short",
          day: "numeric",
          timeZone: props.timeZone,
        }).format(new Date(value))
      : valueText(value, true)
  const ticks = () => [
    yDomain()[1],
    (yDomain()[0] + yDomain()[1]) / 2,
    yDomain()[0],
  ]
  const barWidth = () => {
    const values = [...new Set(points().map((point) => point.x))].sort(
      (a, b) => a - b
    )
    const distances = values.slice(1).map((value, i) => x(value) - x(values[i]))
    return Math.max(
      1,
      Math.min(
        36,
        ((distances.length ? Math.min(...distances) : 100) * 0.72) /
          Math.max(1, series().length)
      )
    )
  }
  return (
    <Show
      when={points().length}
      fallback={
        <p class="py-5 text-sm text-muted-foreground">
          {t(msg("No measurements in this view."))}
        </p>
      }
    >
      <Show when={props.data.yLabel || props.data.unit}>
        <p class="mb-2 text-xs text-muted-foreground">
          {[props.data.yLabel, props.data.unit].filter(Boolean).join(" · ")}
        </p>
      </Show>
      <div class="grid min-w-0 grid-cols-[2.75rem_minmax(0,1fr)] gap-x-2">
        <div
          class="flex h-44 flex-col justify-between py-2 text-right text-xs tabular-nums text-muted-foreground"
          aria-hidden="true"
        >
          <For each={ticks()}>
            {(tick) => <span>{valueText(tick, true)}</span>}
          </For>
        </div>
        <svg
          class="block h-44 w-full overflow-visible"
          viewBox="0 0 520 200"
          preserveAspectRatio="none"
          role="img"
          aria-label={t(
            msg(
              "{{title}}. Exact values and sources are in the data table below."
            ),
            { title: props.data.title }
          )}
        >
          <For each={ticks()}>
            {(tick) => (
              <line
                x1="0"
                x2="520"
                y1={y(tick)}
                y2={y(tick)}
                stroke="var(--border)"
                stroke-width="1"
                vector-effect="non-scaling-stroke"
              />
            )}
          </For>
          <For each={series()} keyed={(item) => item.id}>
            {(item, index) => (
              <g fill={colors[index()]} stroke={colors[index()]}>
                <Show
                  when={props.data.kind === "area" && item().points.length > 1}
                >
                  <path
                    d={`${path(item().points)} L${x(item().points.at(-1)!.x)},${baseline()} L${x(item().points[0].x)},${baseline()} Z`}
                    fill-opacity="0.1"
                    stroke="none"
                  />
                </Show>
                <Show
                  when={
                    props.data.kind === "line" || props.data.kind === "area"
                  }
                >
                  <path
                    d={path(item().points)}
                    fill="none"
                    stroke-width="2"
                    stroke-dasharray={dashes[index()]}
                    vector-effect="non-scaling-stroke"
                  />
                </Show>
                <For each={item().points} keyed={(point) => point.id}>
                  {(point) => (
                    <g>
                      <Show when={validRange(point(), props.data.basisLabel)}>
                        <path
                          d={`M${x(point().x)},${y(point().lower!)} V${y(point().upper!)} M${x(point().x) - 5},${y(point().lower!)} h10 M${x(point().x) - 5},${y(point().upper!)} h10`}
                          fill="none"
                          stroke-width="1.5"
                          stroke-opacity="0.55"
                          vector-effect="non-scaling-stroke"
                        />
                      </Show>
                      <Show
                        when={props.data.kind === "bar"}
                        fallback={
                          <circle
                            cx={x(point().x)}
                            cy={y(point().y)}
                            r={props.data.kind === "scatter" ? 4 : 3}
                            stroke="var(--card)"
                            stroke-width="1.5"
                            vector-effect="non-scaling-stroke"
                          >
                            <title>{`${item().label}: ${point().label ?? xText(point().x)}, ${valueText(point().y)} ${props.data.unit ?? ""}`}</title>
                          </circle>
                        }
                      >
                        <rect
                          x={
                            x(point().x) -
                            (barWidth() * series().length) / 2 +
                            index() * barWidth()
                          }
                          y={Math.min(y(point().y), baseline())}
                          width={barWidth() - Math.min(2, barWidth() / 4)}
                          height={Math.abs(baseline() - y(point().y))}
                          rx="2"
                          stroke="none"
                        >
                          <title>{`${item().label}: ${point().label ?? xText(point().x)}, ${valueText(point().y)} ${props.data.unit ?? ""}`}</title>
                        </rect>
                      </Show>
                    </g>
                  )}
                </For>
              </g>
            )}
          </For>
        </svg>
        <span />
        <div
          class="mt-2 flex justify-between gap-2 text-xs tabular-nums text-muted-foreground"
          aria-hidden="true"
        >
          <span>{xText(xDomain()[0])}</span>
          <span>{xText(xDomain()[1])}</span>
        </div>
      </div>
      <Show when={props.data.xLabel}>
        <p class="mt-1 text-right text-xs text-muted-foreground">
          {props.data.xLabel}
        </p>
      </Show>
      <ul class="mt-4 flex flex-wrap gap-x-4 gap-y-2">
        <For each={series()} keyed={(item) => item.id}>
          {(item, index) => (
            <li class="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <svg width="20" height="8" aria-hidden="true">
                <line
                  x1="0"
                  y1="4"
                  x2="20"
                  y2="4"
                  stroke={colors[index()]}
                  stroke-width="2"
                  stroke-dasharray={dashes[index()]}
                />
              </svg>
              <span class="break-words">{item().label}</span>
            </li>
          )}
        </For>
      </ul>
      <Show when={rangesValid()}>
        <p class="mt-3 text-xs leading-relaxed text-muted-foreground">
          {t(msg("Supplied uncertainty range"))}
        </p>
      </Show>
      <Show when={hasRanges() && hiddenRanges()}>
        <p class="mt-3 text-xs text-muted-foreground">
          {t(
            msg(
              "Some ranges are unavailable because their bounds or basis are missing."
            )
          )}
        </p>
      </Show>
      <details class="mt-4 border-t border-border">
        <summary
          class={`min-h-11 cursor-pointer py-3 text-xs font-medium ${focus}`}
        >
          {t(msg("Inspect data and sources"))}
        </summary>
        <div
          class="w-full overflow-x-auto rounded-lg focus-visible:outline-2 focus-visible:outline-primary"
          tabindex="0"
          role="region"
          aria-label={t(msg("Chart data"))}
        >
          <table class="w-full min-w-72 border-collapse text-left text-xs tabular-nums">
            <caption class="sr-only">{props.data.title}</caption>
            <thead>
              <tr class="border-b border-border text-muted-foreground">
                <th scope="col" class="py-2 pr-3 font-medium">
                  {props.data.xLabel ?? t(msg("Point"))}
                </th>
                <th scope="col" class="py-2 pr-3 font-medium">
                  {props.data.yLabel ?? t(msg("Value"))}
                </th>
                <th scope="col" class="py-2 font-medium">
                  {t(msg("Evidence"))}
                </th>
              </tr>
            </thead>
            <tbody>
              <For each={series()} keyed={(item) => item.id}>
                {(item) => (
                  <For each={item().points} keyed={(point) => point.id}>
                    {(point) => (
                      <tr class="border-b border-border/60 last:border-0">
                        <th
                          scope="row"
                          class="max-w-48 break-words py-2 pr-3 font-normal"
                        >
                          <span class="block font-medium">
                            {point().label ?? xText(point().x)}
                          </span>
                          <span class="text-muted-foreground">
                            {item().label}
                          </span>
                        </th>
                        <td class="py-2 pr-3">
                          {valueText(point().y)}
                          {props.data.unit ? ` ${props.data.unit}` : ""}
                          <Show
                            when={validRange(point(), props.data.basisLabel)}
                          >
                            <span class="mt-1 block text-muted-foreground">
                              {valueText(point().lower!)}–
                              {valueText(point().upper!)}
                            </span>
                          </Show>
                        </td>
                        <td>
                          <SourceLinks
                            ids={point().sourceIds}
                            label={
                              point().label ??
                              `${item().label} ${xText(point().x)}`
                            }
                            onOpenSource={props.onOpenSource}
                          />
                        </td>
                      </tr>
                    )}
                  </For>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </details>
    </Show>
  )
}
