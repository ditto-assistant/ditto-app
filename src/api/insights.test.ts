import { beforeEach, describe, expect, it, vi } from "vitest"

const mockFetchDittoAPI = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

import {
  generateInsight,
  getLatestInsight,
  InsightReportSchema,
  isWholeGraphScope,
  listInsights,
  scopeSummary,
} from "./insights"

function resolveUrl(userId = "test-user-123"): string {
  const urlBuilder = mockFetchDittoAPI.mock.calls[0][0]
  expect(typeof urlBuilder).toBe("function")
  return urlBuilder(userId)
}

describe("getLatestInsight", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("calls the latest-insight endpoint with a GET (default)", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { id: "r1" } })
    await getLatestInsight()
    expect(resolveUrl()).toBe("/api/v4/users/test-user-123/insights/latest")
    expect(mockFetchDittoAPI.mock.calls[0][2]).toBeUndefined()
  })
})

describe("generateInsight", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("POSTs to the generate endpoint with an empty body for a whole-graph report", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { id: "r1" } })
    await generateInsight()
    expect(resolveUrl()).toBe("/api/v4/users/test-user-123/insights/generate")
    expect(mockFetchDittoAPI.mock.calls[0][2]).toEqual({
      method: "POST",
      body: {},
    })
  })

  it("sends only the scope fields the caller set", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { id: "r1" } })
    await generateInsight({
      start: "2026-01-01T00:00:00Z",
      subjectIds: ["s1", "s2"],
      label: "Q1 2026",
    })
    expect(mockFetchDittoAPI.mock.calls[0][2]).toEqual({
      method: "POST",
      body: {
        start: "2026-01-01T00:00:00Z",
        subjectIds: ["s1", "s2"],
        label: "Q1 2026",
      },
    })
  })
})

describe("listInsights", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("requests a page of reports with limit/offset", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: [] })
    await listInsights({ limit: 5, offset: 10 })
    expect(resolveUrl()).toBe(
      "/api/v4/users/test-user-123/insights?limit=5&offset=10"
    )
  })

  it("defaults to limit=20 offset=0", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: [] })
    await listInsights()
    expect(resolveUrl()).toBe(
      "/api/v4/users/test-user-123/insights?limit=20&offset=0"
    )
  })
})

describe("isWholeGraphScope", () => {
  it("is true for undefined or empty scopes", () => {
    expect(isWholeGraphScope()).toBe(true)
    expect(isWholeGraphScope({})).toBe(true)
    expect(isWholeGraphScope({ label: "just a label" })).toBe(true)
    expect(isWholeGraphScope({ subjectIds: [] })).toBe(true)
  })

  it("is false once a window or subject group is set", () => {
    expect(isWholeGraphScope({ start: "2026-01-01T00:00:00Z" })).toBe(false)
    expect(isWholeGraphScope({ subjectIds: ["s1"] })).toBe(false)
  })
})

describe("scopeSummary", () => {
  const base = {
    id: "r1",
    kind: "timeframe",
    title: "",
    summary: "",
    highlights: {
      stats: { memories: 0, subjects: 0, sources: 0 },
      themes: [],
      bridges: [],
      sourceMix: [],
      timeline: [],
    },
    citations: [],
  }

  it("prefers an explicit label", () => {
    const report = InsightReportSchema.parse({
      ...base,
      scope: { label: "Q1 2026", start: "2026-01-01T00:00:00Z" },
    })
    expect(scopeSummary(report)).toBe("Q1 2026")
  })

  it("formats a time window using the last included month", () => {
    const report = InsightReportSchema.parse({
      ...base,
      // half-open [Jan, Apr) -> "Jan 2026 – Mar 2026"
      scope: {
        start: "2026-01-01T00:00:00Z",
        end: "2026-04-01T00:00:00Z",
      },
    })
    expect(scopeSummary(report)).toBe("Jan 2026 – Mar 2026")
  })

  it("describes a subject group", () => {
    const report = InsightReportSchema.parse({
      ...base,
      kind: "subjects",
      scope: { subjectIds: ["s1", "s2", "s3"] },
    })
    expect(scopeSummary(report)).toBe("Selected topics (3)")
  })

  it("falls back to whole-graph for an unscoped report", () => {
    const report = InsightReportSchema.parse({ ...base, kind: "periodic" })
    expect(scopeSummary(report)).toBe("Whole memory graph")
  })
})

describe("InsightReportSchema", () => {
  it("parses a full report", () => {
    const result = InsightReportSchema.safeParse({
      id: "r1",
      kind: "periodic",
      title: "Title",
      summary: "Summary",
      highlights: {
        stats: { memories: 10, subjects: 4, sources: 2 },
        themes: [
          {
            label: "Theme",
            subjectIds: ["s1"],
            subjectTexts: ["Subject"],
            pairCount: 5,
          },
        ],
        bridges: [],
        sourceMix: [{ source: "Ditto", pairs: 7 }],
        timeline: [{ month: "2026-05", pairs: 7 }],
      },
      citations: [{ ref: "theme:0", subjectIds: ["s1"] }],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.highlights.themes[0].label).toBe("Theme")
    }
  })

  it("tolerates Go nil-slice (null) arrays via the arr() helper", () => {
    const result = InsightReportSchema.safeParse({
      id: "r1",
      kind: "import",
      highlights: {
        stats: { memories: 0, subjects: 0, sources: 0 },
        themes: null,
        bridges: null,
        sourceMix: null,
        timeline: null,
      },
      citations: null,
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.highlights.themes).toEqual([])
      expect(result.data.citations).toEqual([])
    }
  })

  it("rejects a report missing its id", () => {
    expect(InsightReportSchema.safeParse({ kind: "periodic" }).success).toBe(
      false
    )
  })

  it("relabels raw 'unknown'/'' provenance to 'Ditto' and merges sourceMix", () => {
    const result = InsightReportSchema.safeParse({
      id: "r1",
      kind: "periodic",
      highlights: {
        stats: { memories: 0, subjects: 0, sources: 0 },
        themes: [],
        bridges: [
          {
            subjectId: "s1",
            subject: "Bridge",
            sources: ["unknown", "ChatGPT"],
          },
        ],
        sourceMix: [
          { source: "unknown", pairs: 20 },
          { source: "", pairs: 10 },
          { source: "ChatGPT", pairs: 5 },
        ],
        timeline: [],
      },
      citations: [],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      const mix = result.data.highlights.sourceMix
      // "unknown" + "" collapse into a single "Ditto" row summing their pairs.
      expect(mix).toContainEqual({ source: "Ditto", pairs: 30 })
      expect(mix).toContainEqual({ source: "ChatGPT", pairs: 5 })
      expect(mix.some((m) => m.source === "unknown" || m.source === "")).toBe(
        false
      )
      expect(result.data.highlights.bridges[0].sources).toEqual([
        "Ditto",
        "ChatGPT",
      ])
    }
  })
})
