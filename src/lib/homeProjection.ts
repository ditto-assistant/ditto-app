import {
  homeDayStart,
  homeLocalDate,
  type HomeMemoryDataset,
  type HomeProjection,
  shiftHomeDate,
} from "./homeDataRequests"

/** A disclosed baseline projection, not an LLM prediction or confidence interval. */
export function projectHomeMemoryCounts(
  dataset: HomeMemoryDataset,
  horizonDays: number,
  now: Date,
  nextMonth = false
): HomeProjection | null {
  if (
    !dataset.complete ||
    dataset.bucket !== "day" ||
    !Number.isInteger(horizonDays) ||
    horizonDays < 1 ||
    horizonDays > 31
  )
    return null
  const today = homeLocalDate(now, dataset.timezone)
  const from = homeLocalDate(new Date(dataset.from), dataset.timezone)
  const to = homeLocalDate(new Date(dataset.to), dataset.timezone)
  // Full days ending today: never project over partial days, old gaps, or future observations.
  if (
    to !== today ||
    homeDayStart(from, dataset.timezone) !==
      new Date(dataset.from).toISOString() ||
    homeDayStart(to, dataset.timezone) !== new Date(dataset.to).toISOString()
  )
    return null
  const days = Math.round(
    (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) /
      86_400_000
  )
  if (days < (horizonDays > 14 || nextMonth ? 28 : 14) || days > 80) return null
  const counts = new Map(
    dataset.buckets.map((bucket) => [bucket.key, bucket.count])
  )
  if (
    counts.size !== dataset.buckets.length ||
    dataset.buckets.some((bucket) => bucket.key < from || bucket.key >= to)
  )
    return null
  // The server guarantees complete coverage, so absent daily buckets are zero.
  const recent = Array.from(
    { length: 7 },
    (_, index) => counts.get(shiftHomeDate(to, index - 7)) ?? 0
  )
  const mean = recent.reduce((total, count) => total + count / 7, 0)
  if (!Number.isFinite(mean) || mean > Number.MAX_SAFE_INTEGER) return null
  const nextMonthStart = new Date(`${to.slice(0, 7)}-01T12:00:00Z`)
  nextMonthStart.setUTCMonth(nextMonthStart.getUTCMonth() + 1)
  const start = nextMonth ? nextMonthStart.toISOString().slice(0, 10) : to
  if (nextMonth) {
    const end = new Date(nextMonthStart)
    end.setUTCMonth(end.getUTCMonth() + 1)
    horizonDays = Math.round(
      (end.getTime() - nextMonthStart.getTime()) / 86_400_000
    )
  }
  return {
    method: "trailing_mean_7_days",
    windowDays: 7,
    horizonDays,
    basisLabel:
      "Simple projection using the last 7 complete days; assumes the recorded-memory rate stays constant. Actual counts may differ. No confidence interval is calculated.",
    points: Array.from({ length: horizonDays }, (_, index) => ({
      key: shiftHomeDate(start, index),
      count: Math.round(mean * 100) / 100,
    })),
  }
}
