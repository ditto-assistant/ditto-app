import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Tolerate Go's nil-slice -> null marshaling: treat null/undefined as [].
const arr = <T extends z.ZodTypeAny>(schema: T) =>
  z
    .array(schema)
    .nullish()
    .transform((v) => v ?? [])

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

const ThemeSchema = z.object({
  label: z.string().default(""),
  blurb: z.string().optional(),
  subjectIds: arr(z.string()),
  subjectTexts: arr(z.string()),
  pairCount: z.number().default(0),
})
export type InsightTheme = z.infer<typeof ThemeSchema>

const BridgeSchema = z.object({
  subjectId: z.string().default(""),
  subject: z.string().default(""),
  sources: arr(z.string()),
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

const HighlightsSchema = z.object({
  stats: StatsSchema,
  themes: arr(ThemeSchema),
  bridges: arr(BridgeSchema),
  sourceMix: arr(SourceCountSchema),
  timeline: arr(MonthCountSchema),
})
export type InsightHighlights = z.infer<typeof HighlightsSchema>

const CitationSchema = z.object({
  ref: z.string(),
  subjectIds: arr(z.string()),
})

export const InsightReportSchema = z.object({
  id: z.string(),
  kind: z.string(),
  vendor: z.string().optional(),
  title: z.string().default(""),
  summary: z.string().default(""),
  highlights: HighlightsSchema,
  citations: arr(CitationSchema),
  createdAt: z.string().optional(),
})
export type InsightReport = z.infer<typeof InsightReportSchema>

/**
 * Fetch the most recent synthesized memory insight report for the user.
 * Returns a 404 (mapped to a DittoHTTPError) when none exists yet — callers
 * should treat that as "no report" rather than a hard error.
 */
export function getLatestInsight(): Promise<Result<InsightReport>> {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/insights/latest`,
    InsightReportSchema
  )
}

/**
 * Generate a fresh on-demand digest over the user's current memory graph
 * (kind=periodic) and return it. Synchronous on the backend (one synthesis LLM
 * call), so treat it as an explicit user action.
 */
export function generateInsight(): Promise<Result<InsightReport>> {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/insights/generate`,
    InsightReportSchema,
    { method: "POST" }
  )
}
