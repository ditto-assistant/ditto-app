/**
 * The summary a bounded v5 feed turn carries about the parts it did not send
 * (DITTO-2802; backend docs/conversation-feed-api.md §2). Kept apart from
 * conversationFeed.ts so MemorySchema can name it without an import cycle.
 */
import { z } from "zod"

export const FeedMoreSchema = z.object({
  before: z.number(),
  count: z.number(),
})

export const FeedSideStatsSchema = z.object({
  total: z.number().default(0),
  hidden: z.number().default(0),
  more: FeedMoreSchema.optional(),
})

export const FeedActivitySummarySchema = z.object({
  revision: z.string().default(""),
  total: z.number().default(0),
  toolCallCount: z.number().default(0),
  answerStart: z.number().default(0),
  toolResultCount: z.number().default(0),
  reasoningCount: z.number().default(0),
  failedToolCount: z.number().default(0),
  pendingToolCallCount: z.number().default(0),
  lastToolName: z.string().optional(),
  toolNames: z.array(z.string()).optional(),
  toolNamesTruncated: z.boolean().optional(),
})
export type FeedActivitySummary = z.infer<typeof FeedActivitySummarySchema>

/** The fields a feed turn adds to a v2 pair (wire names). */
export const FeedFieldsSchema = z.object({
  revision: z.coerce.string().default(""),
  inputStats: FeedSideStatsSchema.default({ total: 0, hidden: 0 }),
  outputStats: FeedSideStatsSchema.default({ total: 0, hidden: 0 }),
  activity: FeedActivitySummarySchema.optional().catch(undefined),
  seedMemoryCount: z.number().optional(),
  inference: z
    .object({
      supersedesOutputOf: z.string().optional(),
      hidePrompt: z.boolean().optional(),
    })
    .optional()
    .catch(undefined),
  omittedFields: z.array(z.string()).optional(),
})

/** A feed turn's summary, plus the scope its lazy reads must use. */
export const MemoryFeedSummarySchema = FeedFieldsSchema.extend({
  /** The graph selector the page was read with ("" = omitted, Main). */
  graph: z.string().default(""),
  /** The thread the page was read from. */
  session: z.string().default("main"),
})
export type FeedSummary = z.infer<typeof MemoryFeedSummarySchema>

/** Markers a feed part may carry beyond the v2 content shape. */
export type FeedPartMarkers = {
  index?: number
  truncated?: { field: string; shownBytes: number; totalBytes: number }
  deferred?: { bytes: number }
  callName?: string
  callIndex?: number
}
