/** Renderer input only. The caller validates provenance and permissions before rendering. */
export interface HomeDataBase {
  title: string
  description?: string
  updatedAt?: string
  /** Required to display supplied uncertainty bounds. Never computed by the renderer. */
  basisLabel?: string
}

export interface HomeDataEvent {
  id: string
  title: string
  /** ISO timestamp with offset, or YYYY-MM-DD for all-day events. */
  startAt: string
  /** Exclusive end; all-day dates follow calendar-provider semantics. */
  endAt?: string
  allDay?: boolean
  sourceIds: readonly string[]
}

export interface HomeDataMetric {
  id: string
  label: string
  value: number
  unit?: string
  sourceIds: readonly string[]
}

export interface HomeDataPoint {
  id: string
  x: number
  y: number
  label?: string
  sourceIds: readonly string[]
  lower?: number
  upper?: number
}

export interface HomeDataSeries {
  id: string
  label: string
  points: readonly HomeDataPoint[]
}

export interface HomeEventVisual extends HomeDataBase {
  kind: "calendar" | "timeline"
  /** Logical dataset identity, stable across refreshes of the same request. */
  datasetKey?: string
  /** Authoritative requested window; anchors an empty calendar without inventing events. */
  rangeStart?: string
  rangeEnd?: string
  events: readonly HomeDataEvent[]
}

export interface HomeStatsVisual extends HomeDataBase {
  kind: "stats"
  metrics: readonly HomeDataMetric[]
}

export interface HomeChartVisual extends HomeDataBase {
  kind: "line" | "bar" | "area" | "scatter"
  xType?: "time" | "number"
  xLabel?: string
  yLabel?: string
  unit?: string
  series: readonly HomeDataSeries[]
}

export type HomeDataVisual = HomeEventVisual | HomeStatsVisual | HomeChartVisual

/** Match these limits in the authoritative protocol; excess data is not silently truncated. */
export const HOME_DATA_LIMITS = {
  events: 40,
  metrics: 6,
  series: 4,
  points: 80,
} as const
