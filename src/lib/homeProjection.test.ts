import { describe, expect, it } from "vitest"
import {
  HomeDatasetSchema,
  homeDayStart,
  homeLocalDate,
  type HomeMemoryDataset,
  shiftHomeDate,
} from "./homeDataRequests"
import { projectHomeMemoryCounts } from "./homeProjection"

function dataset(now: Date, days = 30): HomeMemoryDataset {
  const timezone = "America/Toronto"
  const today = homeLocalDate(now, timezone)
  const from = homeDayStart(shiftHomeDate(today, -days), timezone)
  const to = homeDayStart(today, timezone)
  return HomeDatasetSchema.parse({
    id: "dataset:memory",
    requestId: "memory",
    request: {
      id: "memory",
      kind: "memory_stats",
      from,
      to,
      timezone,
      bucket: "day",
    },
    scopeKey: "test",
    fetchedAt: now.toISOString(),
    from,
    to,
    timezone,
    kind: "memory_stats",
    status: "ready",
    scope: "graph",
    graphId: "personal",
    bucket: "day",
    measure: "recorded_memory_pairs",
    complete: true,
    total: 70,
    buckets: Array.from({ length: 7 }, (_, index) => ({
      key: shiftHomeDate(today, index - 7),
      count: 10,
    })),
  }) as HomeMemoryDataset
}

describe("disclosed deterministic memory projection", () => {
  it.each([
    ["2026-11-05T18:00:00Z", "2026-12-01", "2026-12-31", 31],
    ["2027-01-05T18:00:00Z", "2027-02-01", "2027-02-28", 28],
  ])(
    "projects the actual next calendar month from adequate complete history (%s)",
    (at, first, last, days) => {
      const now = new Date(at as string)
      const result = projectHomeMemoryCounts(dataset(now), 31, now, true)!
      expect(result.horizonDays).toBe(days)
      expect(result.points[0]).toEqual({ key: first, count: 10 })
      expect(result.points.at(-1)).toEqual({ key: last, count: 10 })
      expect(result.basisLabel).toContain("No confidence interval")
      expect(result).not.toHaveProperty("lower")
    }
  )
  it("refuses insufficient, stale, partial, duplicate or non-daily observations", () => {
    const now = new Date("2026-11-05T18:00:00Z")
    const base = dataset(now)
    expect(projectHomeMemoryCounts(dataset(now, 14), 31, now)).toBeNull()
    expect(projectHomeMemoryCounts(base, 32, now)).toBeNull()
    expect(
      projectHomeMemoryCounts({ ...base, bucket: "week" }, 7, now)
    ).toBeNull()
    expect(
      projectHomeMemoryCounts({ ...base, to: now.toISOString() }, 7, now)
    ).toBeNull()
    expect(
      projectHomeMemoryCounts(
        { ...base, buckets: [...base.buckets, base.buckets[0]] },
        7,
        now
      )
    ).toBeNull()
    expect(
      projectHomeMemoryCounts(base, 7, new Date("2026-11-06T18:00:00Z"))
    ).toBeNull()
  })
  it("does not mutate the observed counts or invent uncertainty bounds", () => {
    const now = new Date("2026-11-05T18:00:00Z")
    const observed = dataset(now)
    const before = JSON.stringify(observed)
    const result = projectHomeMemoryCounts(observed, 7, now)!
    expect(JSON.stringify(observed)).toBe(before)
    expect(
      result.points.every((point) => Object.keys(point).join() === "key,count")
    ).toBe(true)
  })
})
