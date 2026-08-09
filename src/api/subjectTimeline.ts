import { z } from "zod"

// Go marshals a nil slice as null, so every array tolerates null and lands as [].
const arr = <T extends z.ZodTypeAny>(schema: T) =>
  z
    .array(schema)
    .nullish()
    .transform((v) => v ?? [])

// One non-empty (subject, month) cell. `m` indexes SubjectTimelineResponse.months
// and `n` is the memory-pair count. Single-letter keys because these dominate the
// payload — a 200-subject view carries a few thousand of them.
export const TimelineBucketSchema = z.object({
  m: z.number(),
  n: z.number(),
})
export type TimelineBucket = z.infer<typeof TimelineBucketSchema>

export const SubjectTimelineLaneSchema = z.object({
  id: z.string(),
  title: z.string(),
  // Only months with at least one memory, ascending by `m`. Never null.
  buckets: arr(TimelineBucketSchema),
  // pairCount is all-time (what the Subjects tab shows); pairs is in-window.
  // They differ only when a from/to window is applied.
  pairCount: z.number().default(0),
  pairs: z.number().default(0),
  isKey: z.boolean().default(false),
  // Persisted whole-graph community — the same id the Atlas colours nodes by, so
  // the two surfaces agree on what a "theme" is.
  clusterId: z.number().optional(),
  // In-window span, absent when the subject has no dated memories in range.
  // Plain z.string() for the same reason as GraphNodeSchema: Go emits a numeric
  // offset for non-UTC times, which Zod's .datetime() rejects by default.
  firstSeen: z.string().optional(),
  lastSeen: z.string().optional(),
})
export type SubjectTimelineLane = z.infer<typeof SubjectTimelineLaneSchema>

export const TimelineClusterSchema = z.object({
  id: z.number(),
  label: z.string().default(""),
  size: z.number().default(0),
  coherence: z.number().default(0),
})
export type TimelineCluster = z.infer<typeof TimelineClusterSchema>

export const SubjectTimelineResponseSchema = z.object({
  subjects: arr(SubjectTimelineLaneSchema),
  // Shared ascending "YYYY-MM" axis; every bucket references it by index.
  months: arr(z.string()),
  clusters: arr(TimelineClusterSchema),
  metadata: z
    .object({
      timezone: z.string().default("UTC"),
      limit: z.number().default(0),
      subjectCount: z.number().default(0),
      monthCount: z.number().default(0),
      totalPairs: z.number().default(0),
      from: z.string().optional(),
      to: z.string().optional(),
    })
    .default(() => ({
      timezone: "UTC",
      limit: 0,
      subjectCount: 0,
      monthCount: 0,
      totalPairs: 0,
    })),
})
export type SubjectTimelineResponse = z.infer<
  typeof SubjectTimelineResponseSchema
>
