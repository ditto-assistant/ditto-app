import { z } from "zod"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useFeature } from "@/hooks/useFeatures"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** Feature flag for Rewind (backend `featureflags.FlagMemoryRewind`). */
export const FLAG_MEMORY_REWIND = "memory_rewind"

const instant = z.string().datetime({ offset: true })

const CountSchema = z.object({ key: z.string(), count: z.number().int() })
const SubjectSchema = z.object({
  id: z.string(),
  label: z.string(),
  count: z.number().int(),
})
export const RewindQuoteSchema = z.object({
  pairID: z.string(),
  text: z.string(),
  at: instant,
  source: z.string().optional(),
})

/**
 * GET /api/v5/rewind. Counts are database aggregates; the three narrative
 * cards come from one cached model pass and are absent when the year does
 * not support them. Every quote is a receipt: a pair id, its date and source.
 */
export const RewindSchema = z.object({
  year: z.number().int(),
  kgID: z.string(),
  timezone: z.string(),
  from: instant,
  to: instant,
  generatedAt: instant,
  cached: z.boolean(),
  complete: z.boolean(),
  total: z.number().int(),
  firstAt: instant.optional(),
  lastAt: instant.optional(),
  sources: z.array(CountSchema),
  subjects: z.array(SubjectSchema),
  person: SubjectSchema.optional(),
  weeks: z.array(CountSchema),
  busiestWeek: CountSchema.optional(),
  changedMind: z
    .object({
      topic: z.string(),
      before: RewindQuoteSchema,
      after: RewindQuoteSchema,
    })
    .optional(),
  droppedGoal: z
    .object({
      goal: z.string(),
      mentions: z.number().int(),
      lastAt: instant,
      quotes: z.array(RewindQuoteSchema),
    })
    .optional(),
  repeatedQuestion: z
    .object({
      question: z.string(),
      times: z.number().int(),
      quotes: z.array(RewindQuoteSchema),
    })
    .optional(),
})

export type Rewind = z.infer<typeof RewindSchema>
export type RewindQuote = z.infer<typeof RewindQuoteSchema>

const localZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

/** The year Rewind is about: this one, until a new year has a week in it. */
export function rewindYear(now = new Date()): number {
  return now.getMonth() === 0 && now.getDate() < 8
    ? now.getFullYear() - 1
    : now.getFullYear()
}

/**
 * The active graph's Rewind. One query key per graph and year, cached for
 * the session: the server keeps the narrative, so a reopen is a cheap read.
 */
export function useRewind(enabled: () => boolean = () => true) {
  const graph = useActiveGraphState()
  const flag = useFeature(FLAG_MEMORY_REWIND)
  const year = rewindYear()
  const tz = localZone()
  return useDittoQuery({
    queryKey: () => [
      "rewind",
      year,
      tz,
      graph().ready ? graph().kgID : undefined,
    ],
    url: () => {
      const params = new URLSearchParams({ year: String(year), tz })
      const kg = graph().kgID
      if (kg) params.set("graph", kg)
      return `/api/v5/rewind?${params}`
    },
    schema: RewindSchema,
    enabled: () => flag() && graph().ready && enabled(),
    staleTime: 30 * 60_000,
    retry: 1,
  })
}
