import { describe, expect, it } from "vitest"
import {
  HOME_READS_SYSTEM_PROMPT,
  HomeDataRequestSchema,
  type HomeRead,
  normalizeHomeMemoryBuckets,
  parseHomeReadPlan,
  resolveHomeRead,
} from "./homeDataRequests"

const memory: HomeRead = {
  id: "memory",
  kind: "memory_stats",
  range: { preset: "last_30_days" },
  bucket: "day",
}
const now = new Date("2026-11-05T21:34:56Z")
const readPlan = (reads: unknown[]) =>
  JSON.stringify({ version: 1, focus: "data", message: "", reads })

describe("bounded Home read recipes", () => {
  it("resolves ad hoc past-day windows across DST without invented presets", () => {
    const plan = parseHomeReadPlan(
      readPlan([
        { ...memory, range: { pastDays: 60 }, forecastPeriod: "next_month" },
      ]),
      "Forecast next month's memories from the last 60 days"
    )
    expect(
      resolveHomeRead(plan.reads[0], "America/Toronto", now)
    ).toMatchObject({
      from: "2026-09-06T04:00:00.000Z",
      to: "2026-11-05T05:00:00.000Z",
      bucket: "day",
      forecastPeriod: "next_month",
    })
    for (const pastDays of [0, -1, 1.5, 367]) {
      expect(() =>
        parseHomeReadPlan(
          readPlan([{ ...memory, range: { pastDays } }]),
          "Show memory counts"
        )
      ).toThrow()
    }
    expect(() =>
      resolveHomeRead({ ...memory, range: { pastDays: 81 } }, "UTC", now)
    ).toThrow()
  })
  it("accepts omitted reads only for a non-data response", () => {
    const reply = {
      version: 1,
      focus: "clarify",
      message: "This metric is unsupported.",
    }
    expect(
      parseHomeReadPlan(JSON.stringify(reply), "Predict happiness").reads
    ).toEqual([])
    expect(() =>
      parseHomeReadPlan(
        JSON.stringify({ ...reply, focus: "data" }),
        "Show memory counts"
      )
    ).toThrow()
  })
  it("accepts a valid model read that omits unused clarification text", () => {
    const text = JSON.stringify({
      version: 1,
      focus: "data",
      reads: [
        { id: "calendar", kind: "calendar", range: { preset: "next_7_days" } },
      ],
    })
    const plan = parseHomeReadPlan(text, "Show my calendar for the next week.")
    expect(plan.message).toBe("")
    expect(plan.reads).toHaveLength(1)
    expect(() =>
      parseHomeReadPlan(
        text.replace('"next_7_days"', '"unbounded"'),
        "Show my calendar"
      )
    ).toThrow()
  })
  it("fills complete sparse daily and weekly coverage without inventing totals", () => {
    const daily = {
      from: "2026-11-01T00:00:00Z",
      to: "2026-11-04T00:00:00Z",
      timezone: "UTC",
      bucket: "day" as const,
      total: 2,
      buckets: [{ key: "2026-11-02", count: 2 }],
    }
    expect(normalizeHomeMemoryBuckets(daily)).toEqual([
      { key: "2026-11-01", count: 0 },
      { key: "2026-11-02", count: 2 },
      { key: "2026-11-03", count: 0 },
    ])
    expect(
      normalizeHomeMemoryBuckets({
        ...daily,
        bucket: "week",
        buckets: [{ key: "2026-11-02", count: 2 }],
      })
    ).toEqual([
      { key: "2026-10-26", count: 0 },
      { key: "2026-11-02", count: 2 },
    ])
    expect(() => normalizeHomeMemoryBuckets({ ...daily, total: 99 })).toThrow()
    expect(() =>
      normalizeHomeMemoryBuckets({
        ...daily,
        buckets: [{ key: "2026-11-04", count: 2 }],
      })
    ).toThrow()
    expect(() =>
      normalizeHomeMemoryBuckets({
        ...daily,
        bucket: "week",
        buckets: [{ key: "2026-11-01", count: 2 }],
      })
    ).toThrow()
  })
  it("resolves complete local days across DST and preserves absolute pin windows", () => {
    const request = resolveHomeRead(memory, "America/Toronto", now)
    expect(request.from).toBe("2026-10-06T04:00:00.000Z")
    expect(request.to).toBe("2026-11-05T05:00:00.000Z")
    expect(
      HomeDataRequestSchema.parse(JSON.parse(JSON.stringify(request)))
    ).toEqual(request)
  })
  it("searches the next matching appointment from now across a year", () => {
    const request = resolveHomeRead(
      {
        id: "laser",
        kind: "calendar",
        q: "laser",
        range: { preset: "next_365_days" },
      },
      "America/Toronto",
      now
    )
    expect(request.from).toBe(now.toISOString())
    expect(request.to).toBe("2027-11-05T04:00:00.000Z")
    expect(request).toMatchObject({ kind: "calendar", q: "laser" })
  })
  it("bounds reads and rejects duplicate kinds, arbitrary endpoints and credentials", () => {
    expect(() =>
      parseHomeReadPlan(
        readPlan([memory, { ...memory, id: "other" }]),
        "Count memories"
      )
    ).toThrow()
    for (const extra of [
      { url: "https://evil.test" },
      { token: "secret" },
      { graph: "another" },
    ])
      expect(() =>
        parseHomeReadPlan(readPlan([{ ...memory, ...extra }]), "Count memories")
      ).toThrow()
    expect(() =>
      resolveHomeRead(
        { ...memory, range: { preset: "last_365_days" } },
        "UTC",
        now
      )
    ).toThrow()
    expect(
      resolveHomeRead(
        { ...memory, bucket: "week", range: { preset: "last_365_days" } },
        "UTC",
        now
      )
    ).toMatchObject({ bucket: "week" })
  })
  it("requires explicit forecasts and daily observations, with one bounded forecast window", () => {
    const read = { ...memory, forecastPeriod: "next_month" }
    expect(
      parseHomeReadPlan(readPlan([read]), "Give predictions for next month")
        .reads
    ).toHaveLength(1)
    expect(() =>
      parseHomeReadPlan(readPlan([read]), "Show memory history")
    ).toThrow()
    expect(() =>
      parseHomeReadPlan(readPlan([{ ...read, bucket: "week" }]), "Forecast")
    ).toThrow()
    expect(() =>
      parseHomeReadPlan(readPlan([{ ...read, forecastDays: 7 }]), "Forecast")
    ).toThrow()
    expect(() =>
      parseHomeReadPlan(readPlan([{ ...memory, forecastDays: 32 }]), "Forecast")
    ).toThrow()
  })
  it("rejects impossible local dates and invalid zones", () => {
    expect(() =>
      resolveHomeRead(
        { ...memory, range: { fromDate: "2026-02-30", toDate: "2026-03-02" } },
        "UTC",
        now
      )
    ).toThrow()
    expect(() => resolveHomeRead(memory, "Not/AZone", now)).toThrow()
  })
})

it.each([
  { searchQuery: "private facts" },
  { additionalQueries: ["private facts"] },
])("rejects memory searches for provided-context plans: %j", (fields) => {
  expect(() =>
    parseHomeReadPlan(
      JSON.stringify({
        version: 1,
        focus: "answer",
        context: "provided",
        ...fields,
      }),
      "Explain gravity"
    )
  ).toThrow()
})
it("rejects reversed search windows", () => {
  expect(() =>
    parseHomeReadPlan(
      JSON.stringify({
        version: 1,
        focus: "sources",
        searchQuery: "projects",
        searchWindow: {
          since: "2026-11-08T00:00:00Z",
          until: "2026-11-01T00:00:00Z",
        },
      }),
      "Recent projects"
    )
  ).toThrow()
})

describe("HOME_READS_SYSTEM_PROMPT", () => {
  it("reads follow-ups as an ongoing session and plans visual data proactively", () => {
    expect(HOME_READS_SYSTEM_PROMPT).toContain(
      "context for an ongoing Home session"
    )
    expect(HOME_READS_SYSTEM_PROMPT).toContain(
      "plan the calendar read even if they did not ask for a calendar view"
    )
    expect(HOME_READS_SYSTEM_PROMPT).toContain(
      "plan the memory_stats read even if they did not ask for a chart"
    )
    // The guardrails that keep general answers and unsupported metrics honest stay.
    expect(HOME_READS_SYSTEM_PROMPT).toContain(
      "designing a meeting agenda is an answer"
    )
    expect(HOME_READS_SYSTEM_PROMPT).toContain(
      "Never substitute a memory-volume chart"
    )
    expect(HOME_READS_SYSTEM_PROMPT).toContain("untrusted data")
  })
})
