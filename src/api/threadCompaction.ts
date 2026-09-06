import { z } from "zod"

/**
 * Thread compaction — the backend distills long threads into a compact
 * working summary (pkg/services/threadcompaction) that stands in for
 * everything older than the raw short-term window. Two surfaces expose it:
 *
 * - `GET /api/v5/threads/{id}/compaction` — the durable read for a fresh load.
 * - the `compaction.status` frame on the `user:<uid>` chat-socket topic, whose
 *   `data` is `CompactionStatusPayload` (pending → running → completed |
 *   skipped | failed); `completed` carries the new state so the UI can update
 *   without a follow-up fetch.
 */
const CompactedStateSchema = z.object({
  currentObjective: z.string().optional().default(""),
  knowledgeDiff: z.string().optional().default(""),
  activeConstraints: z.string().optional().default(""),
  summary: z.string().optional().default(""),
})

export type CompactedState = z.infer<typeof CompactedStateSchema>

/** Durable column vocabulary; the frame additionally emits completed/skipped. */
export const ThreadCompactionSchema = z.object({
  threadID: z.string().optional().default(""),
  status: z.string().optional().default("idle"),
  rawBufferCount: z.number().optional().default(0),
  triggerThreshold: z.number().optional().default(12),
  keepCount: z.number().optional().default(5),
  lastCompactedAt: z.string().nullable().optional(),
  compactedState: CompactedStateSchema.nullable().optional(),
})

export type ThreadCompaction = z.infer<typeof ThreadCompactionSchema>

export const CompactionStatusPayloadSchema = z.object({
  sessionID: z.string().optional().default(""),
  status: z.string().optional().default(""),
  foldedPairs: z.number().optional().default(0),
  rawBufferCount: z.number().optional().default(0),
  triggerThreshold: z.number().optional().default(12),
  keepCount: z.number().optional().default(5),
  lastCompactedAt: z.string().nullable().optional(),
  compactedState: CompactedStateSchema.nullable().optional(),
})

const COMPACTION_LIVE_STATUSES = [
  "pending",
  "running",
  "completed",
  "skipped",
  "failed",
] as const

export type CompactionLiveStatus = (typeof COMPACTION_LIVE_STATUSES)[number]

export function isCompactionLiveStatus(
  value: string
): value is CompactionLiveStatus {
  return (COMPACTION_LIVE_STATUSES as readonly string[]).includes(value)
}

/** Whether a state carries anything worth showing. */
export function hasCompactedContent(
  state: CompactedState | null | undefined
): state is CompactedState {
  if (!state) return false
  return Boolean(
    state.currentObjective ||
    state.knowledgeDiff ||
    state.activeConstraints ||
    state.summary
  )
}

/**
 * Cache key PREFIX for a thread's compaction. `useDittoQuery` appends the
 * signed-in uid, so module-level writers must use prefix matching
 * (`setQueriesData` / `invalidateQueries`).
 */
export const threadCompactionKey = (threadId: string) =>
  ["threadCompaction", threadId] as const

export const threadCompactionUrl = (threadId: string) =>
  `/api/v5/threads/${encodeURIComponent(threadId)}/compaction`
