import type { HomePanel } from "@/lib/homePanels"
import { type HomeDataset, homeDayStart } from "@/lib/homeDataRequests"
import type { HomeDataVisual } from "./homeDataVisual"

export const homeEventSourceId = (dataset: string, event: string): string =>
  JSON.stringify([dataset, event])

/** Numeric values and dates come exclusively from a validated, scoped dataset. */
export function homeDataVisualForPanel(
  panel: HomePanel,
  datasets: HomeDataset[]
): HomeDataVisual | null {
  const dataset = datasets.find((entry) => panel.sourceIds.includes(entry.id))
  if (!dataset || dataset.status !== "ready") return null
  const base = { title: panel.title, updatedAt: dataset.fetchedAt }
  if (dataset.kind === "calendar") {
    if (panel.layout !== "calendar" && panel.layout !== "timeline") return null
    const formatDate = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: dataset.timezone,
    })
    const from = formatDate.format(new Date(dataset.from))
    const through = formatDate.format(new Date(Date.parse(dataset.to) - 1))
    const searchTerm =
      dataset.request.kind === "calendar" ? dataset.request.q : undefined
    const searched = from === through ? from : `${from} – ${through}`
    const calendarLabels = [
      ...new Set(
        [
          dataset.accountLabel === dataset.accountId
            ? ""
            : dataset.accountLabel,
          dataset.calendarLabel,
        ].filter(Boolean)
      ),
    ].join(" · ")
    return {
      ...base,
      kind: panel.layout,
      rangeStart: dataset.from,
      rangeEnd: dataset.to,
      datasetKey: JSON.stringify([
        dataset.accountId,
        dataset.calendarId,
        dataset.request,
      ]),
      basisLabel: `Google Calendar · ${calendarLabels} · Searched ${searched}${searchTerm ? ` for “${searchTerm}”` : ""}${dataset.truncated ? " · Partial results" : ""}`,
      events: dataset.events
        .filter((event) => event.status !== "cancelled")
        .map((event) => ({
          id: event.id,
          title: event.title,
          startAt: event.startAt,
          endAt: event.endAt,
          allDay: event.allDay,
          sourceIds: [homeEventSourceId(dataset.id, event.id)],
        })),
    }
  }
  const sourceIds = [dataset.id]
  const basisLabel =
    dataset.projection?.basisLabel ??
    "Recorded memory pairs in this space · not a measure of productivity"
  if (panel.layout === "stats") {
    const peakCount = Math.max(
      0,
      ...dataset.buckets.map((entry) => entry.count)
    )
    const peaks = dataset.buckets.filter((entry) => entry.count === peakCount)
    const peakDate =
      peakCount > 0 && peaks[0]
        ? new Intl.DateTimeFormat("en-US", {
            month: "short",
            ...(dataset.bucket === "month" ? {} : { day: "numeric" as const }),
            year: "numeric",
            timeZone: "UTC",
          }).format(
            new Date(
              `${peaks[0].key}${dataset.bucket === "month" ? "-01" : ""}T00:00:00Z`
            )
          )
        : ""
    return {
      ...base,
      kind: "stats",
      basisLabel,
      metrics: [
        ...(dataset.projection
          ? [
              {
                id: "estimated-total",
                label: `Estimated memories · ${dataset.projection.points[0].key} – ${dataset.projection.points.at(-1)!.key}`,
                value: Math.round(
                  dataset.projection.points.reduce(
                    (sum, point) => sum + point.count,
                    0
                  )
                ),
                sourceIds,
              },
            ]
          : []),
        {
          id: "total",
          label: "Recorded memories",
          value: dataset.total,
          sourceIds,
        },
        {
          id: "active",
          label: `Active ${dataset.bucket === "day" ? "days" : dataset.bucket === "week" ? "weeks" : "months"}`,
          value: dataset.buckets.filter((entry) => entry.count > 0).length,
          sourceIds,
        },
        {
          id: "peak",
          label: `Most in a ${dataset.bucket}${peakDate ? ` · ${dataset.bucket === "week" ? "week of " : ""}${peakDate}${peaks.length > 1 ? ` (+${peaks.length - 1} tied)` : ""}` : ""}`,
          value: peakCount,
          sourceIds,
        },
      ],
    }
  }
  if (!["line", "bar", "area", "scatter"].includes(panel.layout)) return null
  const point = (entry: { key: string; count: number }) => ({
    id: entry.key,
    x: Date.parse(
      homeDayStart(
        entry.key.length === 7 ? `${entry.key}-01` : entry.key,
        dataset.timezone
      )
    ),
    y: entry.count,
    label: entry.key,
    sourceIds,
  })
  return {
    ...base,
    kind: panel.layout as "line" | "bar" | "area" | "scatter",
    basisLabel,
    xType: "time",
    xLabel: "Date",
    yLabel: "Recorded memories",
    unit: "memories",
    series: [
      { id: "observed", label: "Recorded", points: dataset.buckets.map(point) },
      ...(dataset.projection
        ? [
            {
              id: "projection",
              label: "Estimated · baseline",
              points: dataset.projection.points.map(point),
            },
          ]
        : []),
    ],
  }
}
