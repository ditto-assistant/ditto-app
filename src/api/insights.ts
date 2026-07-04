import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Tolerate Go's nil-slice -> null marshaling: treat null/undefined as [].
const arr = <T extends z.ZodTypeAny>(schema: T) =>
  z
    .array(schema)
    .nullish()
    .transform((v) => v ?? [])

// Mirror the backend's friendly provenance label: native memories carry the
// raw code "unknown" (or "") which we surface as "Ditto". Applied defensively
// here so reports stored before the backend mapping still render cleanly.
export function friendlySource(source: string): string {
  return source === "" || source === "unknown" ? "Ditto" : source
}

// Relabel sources to their friendly names and dedupe (preserving order).
function friendlySources(sources: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const s of sources) {
    const f = friendlySource(s)
    if (!seen.has(f)) {
      seen.add(f)
      out.push(f)
    }
  }
  return out
}

const StatsSchema = z.object({
  memories: z.number().default(0),
  subjects: z.number().default(0),
  sources: z.number().default(0),
  mergedSubjects: z.number().default(0),
  mergedConcepts: z.number().default(0),
  earliest: z.string().optional(),
  latest: z.string().optional(),
})
export type InsightStats = z.infer<typeof StatsSchema>

// A theme's recency classification. The backend marks a theme "emerging" when
// most of its activity is recent (recentShare >= 0.6) and "core" when it is
// long-standing (recentShare <= 0.2); steady/unknown themes carry no label and
// the backend omits the field. Kept as a loose string union so an unexpected
// future value degrades to "no badge" rather than failing validation.
const ThemeSchema = z.object({
  label: z.string().default(""),
  blurb: z.string().optional(),
  subjectIds: arr(z.string()),
  subjectTexts: arr(z.string()),
  pairCount: z.number().default(0),
  recency: z.string().optional(), // "emerging" | "core" | absent
  recentShare: z.number().optional(), // 0..1 fraction of activity inside the window
})
export type InsightTheme = z.infer<typeof ThemeSchema>

const BridgeSchema = z.object({
  subjectId: z.string().default(""),
  subject: z.string().default(""),
  sources: arr(z.string()).transform(friendlySources),
  pairCount: z.number().default(0),
  blurb: z.string().optional(),
})
export type InsightBridge = z.infer<typeof BridgeSchema>

const SourceCountSchema = z.object({
  source: z.string(),
  pairs: z.number().default(0),
})
export type InsightSourceCount = z.infer<typeof SourceCountSchema>

const MonthCountSchema = z.object({
  month: z.string(),
  pairs: z.number().default(0),
})
export type InsightMonthCount = z.infer<typeof MonthCountSchema>

// A niche, personal long-tail topic the high-frequency themes miss — surfaced so
// a large graph's report feels personal, not generic. Big-graph feature only:
// absent on small reports (the backend omits the slice).
const DistinctiveTopicSchema = z.object({
  subjectId: z.string().default(""),
  subject: z.string().default(""),
  description: z.string().optional(),
  pairCount: z.number().default(0),
})
export type InsightDistinctiveTopic = z.infer<typeof DistinctiveTopicSchema>

// How much of the graph the themes account for. With Louvain clustering this
// approaches 100% of topics; `clipped` is set when the graph exceeded the
// node cap, so the themes span a (large) sample rather than literally every
// topic — the UI softens "all your topics" accordingly.
const CoverageSchema = z.object({
  subjectsInThemes: z.number().default(0),
  totalSubjects: z.number().default(0),
  clipped: z.boolean().default(false),
})
export type InsightCoverage = z.infer<typeof CoverageSchema>
const EMPTY_COVERAGE: InsightCoverage = {
  subjectsInThemes: 0,
  totalSubjects: 0,
  clipped: false,
}

// Concrete data points derived from the timeline + bridges: the busiest month
// and the strongest cross-tool topic. The backend marshals it omitzero, so
// every field can be absent.
const ActivitySchema = z.object({
  busiestMonth: z.string().optional(), // "YYYY-MM"
  busiestMonthPairs: z.number().default(0),
  topBridgeSubject: z.string().optional(),
  topBridgeSources: arr(z.string()).transform(friendlySources),
})
export type InsightActivity = z.infer<typeof ActivitySchema>
const EMPTY_ACTIVITY: InsightActivity = {
  busiestMonthPairs: 0,
  topBridgeSources: [],
}

// Zero-valued stats for a report with no data yet (e.g. a pending build whose
// highlights blob is still `{}`). zod v4's .default() takes the output value, so
// this is spelled out explicitly.
const EMPTY_STATS: InsightStats = {
  memories: 0,
  subjects: 0,
  sources: 0,
  mergedSubjects: 0,
  mergedConcepts: 0,
}

const HighlightsSchema = z.object({
  // A pending report carries an empty `{}` highlights blob until its build
  // finishes, so every field must tolerate being absent.
  stats: StatsSchema.default(EMPTY_STATS),
  themes: arr(ThemeSchema),
  bridges: arr(BridgeSchema),
  // Relabel raw provenance ("unknown"/"") to "Ditto" and merge rows that
  // collapse to the same friendly name, summing their pair counts.
  sourceMix: arr(SourceCountSchema).transform((rows) => {
    const merged = new Map<string, number>()
    for (const r of rows) {
      const f = friendlySource(r.source)
      merged.set(f, (merged.get(f) ?? 0) + r.pairs)
    }
    return Array.from(merged, ([source, pairs]) => ({ source, pairs }))
  }),
  timeline: arr(MonthCountSchema),
  distinctive: arr(DistinctiveTopicSchema),
  coverage: CoverageSchema.default(EMPTY_COVERAGE),
  activity: ActivitySchema.default(EMPTY_ACTIVITY),
})
export type InsightHighlights = z.infer<typeof HighlightsSchema>

const CitationSchema = z.object({
  ref: z.string(),
  subjectIds: arr(z.string()),
})

// Records the window/subject group a report was built over. Absent (or all
// fields empty) on a whole-graph report; the backend marshals it with
// omitzero/omitempty, so every field is optional here.
const ScopeSchema = z.object({
  start: z.string().optional(), // RFC3339, inclusive lower bound
  end: z.string().optional(), // RFC3339, exclusive upper bound
  subjectIds: arr(z.string()),
  label: z.string().optional(), // user-facing display name, e.g. "Q1 2026"
})
export type InsightScope = z.infer<typeof ScopeSchema>

// Mirror the backend's report `kind`. "import"/"periodic" cover the whole
// graph; "timeframe"/"subjects" are scoped digests.
export type InsightKind = "import" | "periodic" | "timeframe" | "subjects"

// Build state of a report. On-demand generation is async: a report is born
// "pending", and a background worker flips it to "ready" or "failed". Reports
// built synchronously (import) are always "ready".
export const ReportStatusSchema = z
  .enum(["pending", "ready", "failed"])
  .default("ready")
export type ReportStatus = z.infer<typeof ReportStatusSchema>

export const InsightReportSchema = z.object({
  id: z.string(),
  kind: z.string(),
  vendor: z.string().optional(),
  title: z.string().default(""),
  summary: z.string().default(""),
  status: ReportStatusSchema,
  error: z.string().optional(), // set only when status === "failed"
  scope: ScopeSchema.optional(),
  // A pending/failed report has an empty highlights blob; fall back to a fully
  // zero-valued payload so consumers can read .stats/.themes unconditionally.
  highlights: HighlightsSchema.default({
    stats: EMPTY_STATS,
    themes: [],
    bridges: [],
    sourceMix: [],
    timeline: [],
    distinctive: [],
    coverage: EMPTY_COVERAGE,
    activity: EMPTY_ACTIVITY,
  }),
  citations: arr(CitationSchema),
  createdAt: z.string().optional(),
})
export type InsightReport = z.infer<typeof InsightReportSchema>

/** True while a report's async build is still running. */
export function isPendingReport(report: InsightReport): boolean {
  return report.status === "pending"
}

function formatScopeMonth(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  // Scope boundaries are UTC instants (the backend stores them as such), so
  // format the month in UTC — otherwise a UTC-midnight boundary slips into the
  // previous month for users west of GMT.
  return d.toLocaleDateString(undefined, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}

/**
 * Short, human description of what a report covers — its label, time window,
 * topic group, or "Whole memory graph" for an unscoped report. Mirrors the
 * backend's scopePhrase so the UI labels stored reports consistently.
 */
export function scopeSummary(report: InsightReport): string {
  const sc = report.scope
  if (sc?.label) return sc.label
  if (sc?.start || sc?.end) {
    const s = formatScopeMonth(sc.start)
    // The window is half-open; the displayed end month is the last included one.
    // Guard the date math: a malformed sc.end yields NaN, and new Date(NaN)
    // .toISOString() throws a RangeError before formatScopeMonth can react.
    const e = (() => {
      if (!sc.end) return ""
      const endMs = new Date(sc.end).getTime()
      if (Number.isNaN(endMs)) return ""
      return formatScopeMonth(new Date(endMs - 1000).toISOString())
    })()
    if (s && e) return s === e ? s : `${s} – ${e}`
    if (s) return `${s} onward`
    if (e) return `Up to ${e}`
  }
  if ((sc?.subjectIds?.length ?? 0) > 0) {
    return `Selected topics (${sc?.subjectIds.length})`
  }
  return "Whole memory graph"
}

/**
 * Honest one-line description of how much of the graph the themes cover, e.g.
 * "12 themes across all 1,240 of your topics", softened to "…across a 5,000-topic
 * sample of your 18,300 topics" when the graph exceeded the clustering cap, or
 * "…covering 84 of 102 topics" when clustering left some subjects unthemed.
 * Returns "" when there's nothing trustworthy to say (no themes or no coverage
 * data — e.g. a legacy report stored before coverage was tracked).
 */
export function coveragePhrase(report: InsightReport): string {
  const cov = report.highlights.coverage
  const themeCount = report.highlights.themes.length
  if (themeCount === 0 || cov.totalSubjects <= 0) return ""
  const themes = `${themeCount} theme${themeCount === 1 ? "" : "s"}`
  const total = cov.totalSubjects.toLocaleString()
  const inThemes = cov.subjectsInThemes.toLocaleString()
  if (cov.clipped) {
    return `${themes} across a ${inThemes}-topic sample of your ${total} topics`
  }
  if (cov.subjectsInThemes >= cov.totalSubjects) {
    return `${themes} across all ${total} of your topics`
  }
  return `${themes} covering ${inThemes} of ${total} topics`
}

/**
 * User-facing label for a theme's recency classification, or "" for a
 * steady/unknown theme (no badge). Mirrors the backend's emerging/core split.
 */
export function recencyLabel(recency?: string): string {
  switch (recency) {
    case "emerging":
      return "Emerging"
    case "core":
      return "Core"
    default:
      return ""
  }
}

/**
 * Fetch the most recent synthesized memory insight report for the user.
 * Returns a 404 (mapped to a DittoHTTPError) when none exists yet — callers
 * should treat that as "no report" rather than a hard error.
 */
export function getLatestInsight(kg?: string): Promise<Result<InsightReport>> {
  return fetchDittoAPI((userId) => {
    const base = `/api/v4/users/${userId}/insights/latest`
    return kg && kg !== "main" ? `${base}?kg=${encodeURIComponent(kg)}` : base
  }, InsightReportSchema)
}

/**
 * Optional scope for a generated report. An empty/omitted scope covers the
 * whole graph (kind=periodic). A time window yields kind=timeframe; a subject
 * group yields kind=subjects (and takes precedence over a bare window).
 */
export interface InsightScopeInput {
  start?: string // RFC3339, inclusive lower bound
  end?: string // RFC3339, exclusive upper bound
  subjectIds?: string[] // subject group (UUIDs); backend caps at 200
  label?: string // display name, e.g. "Q1 2026"
}

/** True when the scope applies no filters (a whole-graph report). */
export function isWholeGraphScope(scope?: InsightScopeInput): boolean {
  if (!scope) return true
  return !scope.start && !scope.end && (scope.subjectIds?.length ?? 0) === 0
}

/**
 * Start a fresh on-demand digest over the user's memory graph. Pass a `scope` to
 * restrict it to a time window and/or subject group; omit it (or pass an empty
 * scope) for the whole graph. Async on the backend (HTTP 202): the returned
 * report is "pending" — poll getInsight(report.id) until its status leaves
 * "pending". Treat it as an explicit user action.
 */
export function generateInsight(
  scope?: InsightScopeInput,
  kg?: string
): Promise<Result<InsightReport>> {
  // Send only the fields the user set; an empty object is a valid whole-graph
  // request (the backend tolerates an empty body).
  const body: InsightScopeInput = {}
  if (scope?.start) body.start = scope.start
  if (scope?.end) body.end = scope.end
  if (scope?.subjectIds?.length) body.subjectIds = scope.subjectIds
  if (scope?.label) body.label = scope.label
  return fetchDittoAPI(
    (userId) => {
      const base = `/api/v4/users/${userId}/insights/generate`
      return kg && kg !== "main" ? `${base}?kg=${encodeURIComponent(kg)}` : base
    },
    InsightReportSchema,
    { method: "POST", body }
  )
}

/**
 * Fetch a single report by id (the user's own), including its build status, for
 * polling a pending async generation to completion. Returns a 404 (mapped to a
 * DittoHTTPError) when the id is unknown or not the user's.
 */
export function getInsight(reportId: string): Promise<Result<InsightReport>> {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/insights/${reportId}`,
    InsightReportSchema
  )
}

const InsightReportListSchema = arr(InsightReportSchema)

/**
 * List the user's stored insight reports, newest first, for browsing history.
 */
export function listInsights(
  opts: { limit?: number; offset?: number; kg?: string } = {}
): Promise<Result<InsightReport[]>> {
  const limit = opts.limit ?? 20
  const offset = opts.offset ?? 0
  return fetchDittoAPI((userId) => {
    let url = `/api/v4/users/${userId}/insights?limit=${limit}&offset=${offset}`
    if (opts.kg && opts.kg !== "main")
      url += `&kg=${encodeURIComponent(opts.kg)}`
    return url
  }, InsightReportListSchema)
}

// ---------------------------------------------------------------------------
// On-demand generation rate limit
//
// The backend caps on-demand insight generation (POST /insights/generate) at
// DAILY_ON_DEMAND_INSIGHT_LIMIT reports per user per rolling 24h window and
// returns HTTP 429 once the cap is hit. Synthesis runs an LLM call inline, so
// the cap bounds per-user cost/abuse. Import-kind reports are automatic and
// exempt — they neither count toward nor are blocked by the limit (mirrors the
// backend's insight.DailyOnDemandReportLimit / CountRecentOnDemandInsightReports).
//
// We mirror the accounting client-side from the report list so the UI can
// pre-disable the Generate button and explain when it frees up, rather than
// only learning the limit was hit via a failed request. The backend remains the
// source of truth — its 429 is the real enforcement; this is a best-effort UX
// signal computed from whatever reports the list endpoint returned.
// ---------------------------------------------------------------------------

/** Per-user cap on on-demand insight reports in a rolling 24h window. */
export const DAILY_ON_DEMAND_INSIGHT_LIMIT = 10

const DAY_MS = 24 * 60 * 60 * 1000

/** True for reports that count toward the daily cap (everything but imports). */
export function isOnDemandReport(report: InsightReport): boolean {
  return report.kind !== "import"
}

export interface InsightRateLimitStatus {
  /** On-demand reports generated in the trailing 24h. */
  used: number
  /** Reports remaining before the cap is reached. */
  remaining: number
  /** True once the cap has been reached — Generate should be disabled. */
  limited: boolean
  /**
   * When the next slot frees up (the oldest counted report ages out of the
   * rolling window), as an ISO string. Only set while `limited`.
   */
  resetsAt?: string
}

/**
 * Compute the on-demand generation rate-limit status from a list of reports
 * (any order). Counts non-import reports created within the trailing 24h.
 * `reports` should include at least the most recent on-demand reports — pass a
 * page large enough to cover the daily cap (see useInsightRateLimit).
 */
export function insightRateLimitStatus(
  reports: InsightReport[],
  now: number = Date.now()
): InsightRateLimitStatus {
  const windowStart = now - DAY_MS
  const inWindow = reports
    .filter(isOnDemandReport)
    .map((r) => (r.createdAt ? new Date(r.createdAt).getTime() : Number.NaN))
    .filter((t) => !Number.isNaN(t) && t > windowStart)
    .sort((a, b) => a - b) // oldest first
  const used = inWindow.length
  const remaining = Math.max(0, DAILY_ON_DEMAND_INSIGHT_LIMIT - used)
  const limited = used >= DAILY_ON_DEMAND_INSIGHT_LIMIT
  // Once capped, the next slot opens when the oldest counted report crosses the
  // 24h boundary.
  const resetsAt =
    limited && inWindow.length > 0
      ? new Date(inWindow[0] + DAY_MS).toISOString()
      : undefined
  return { used, remaining, limited, resetsAt }
}

/**
 * A short, human phrase for when the rate limit frees up, e.g. "in about 3
 * hours" or "in 12 min". Empty string when there's nothing to describe.
 */
export function describeRateLimitReset(
  resetsAt: string | undefined,
  now: number = Date.now()
): string {
  if (!resetsAt) return ""
  const t = new Date(resetsAt).getTime()
  if (Number.isNaN(t)) return ""
  const ms = t - now
  if (ms <= 0) return "shortly"
  const mins = Math.ceil(ms / 60_000)
  if (mins < 60) return `in ${mins} min`
  const hrs = Math.round(mins / 60)
  return `in about ${hrs} hour${hrs === 1 ? "" : "s"}`
}
