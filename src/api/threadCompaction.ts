import { z } from "zod"

/**
 * Thread compaction — the backend distills long threads into a compact
 * working summary (pkg/services/threadcompaction) that stands in for
 * everything older than the raw short-term window. Every completed pass is
 * recorded with its anchor (the newest pair that was folded), so the client
 * can place a marker where the fold happened and browse the summaries.
 *
 * - `GET /api/v5/threads/{id}/compactions?kg=${encodeURIComponent(kgID)}` — history, newest first (a thread
 *   compacted before the history table existed yields one synthesized entry).
 * - the `compaction.status` frame on the `user:<uid>` chat-socket topic, whose
 *   `data` is `CompactionStatusPayloadSchema` (pending → running → completed |
 *   skipped | failed); `completed` carries the new entry so the UI updates
 *   without a follow-up fetch.
 */
const CompactedStateSchema = z.object({
  currentObjective: z.string().optional().default(""),
  knowledgeDiff: z.string().optional().default(""),
  activeConstraints: z.string().optional().default(""),
  summary: z.string().optional().default(""),
})

export type CompactedState = z.infer<typeof CompactedStateSchema>

export const ThreadCompactionEntrySchema = z.object({
  /** History row id; 0 for the synthesized legacy entry. */
  id: z.number().optional().default(0),
  createdAt: z.string().optional().default(""),
  foldedPairs: z.number().optional().default(0),
  anchorPairID: z.string().optional().default(""),
  /** Timestamp of the newest folded pair — where the marker belongs. */
  anchorTimestamp: z.string().nullable().optional(),
  compactedState: CompactedStateSchema.nullable().optional(),
})

export type ThreadCompactionEntry = z.infer<typeof ThreadCompactionEntrySchema>

export const ThreadCompactionsSchema = z.object({
  threadID: z.string().optional().default(""),
  items: z.array(ThreadCompactionEntrySchema).optional().default([]),
})

export type ThreadCompactions = z.infer<typeof ThreadCompactionsSchema>

/**
 * `thread`: the between-turns pass that folds whole user/assistant pairs into
 * the durable compacted state (history rows, timeline markers).
 * `turn`: a mid-turn working-context pass — the running agent turn cleared or
 * folded its own older tool rounds to keep going. This status is transient;
 * applied snapshots are separate chat.compaction frames and saved output parts.
 */
export const COMPACTION_SCOPES = ["thread", "turn"] as const
export type CompactionScope = (typeof COMPACTION_SCOPES)[number]

export const CompactionStatusPayloadSchema = z.object({
  sessionID: z.string().optional().default(""),
  status: z.string().optional().default(""),
  scope: z.enum(COMPACTION_SCOPES).catch("thread").default("thread"),
  /** turn scope only: "microcompact" (tool results cleared) or "fold" (LLM note). */
  stage: z.string().optional().default(""),
  turn: z.number().optional().default(0),
  charsBefore: z.number().optional().default(0),
  charsAfter: z.number().optional().default(0),
  foldedPairs: z.number().optional().default(0),
  rawBufferCount: z.number().optional().default(0),
  triggerThreshold: z.number().optional().default(8),
  keepCount: z.number().optional().default(3),
  compactionID: z.number().optional().default(0),
  anchorPairID: z.string().optional().default(""),
  anchorTimestamp: z.string().nullable().optional(),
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

/** Stable row key for an entry (history id, or the legacy synthesized one). */
export function compactionEntryKey(entry: ThreadCompactionEntry): string {
  return entry.id > 0
    ? `compaction:${entry.id}`
    : `compaction:legacy:${entry.createdAt || entry.anchorTimestamp || "0"}`
}

/**
 * Where the marker sorts in the timeline: just after the newest folded pair.
 * Falls back to the pass time when the anchor is unknown (legacy entries).
 */
export function compactionEntryTimestamp(entry: ThreadCompactionEntry): number {
  const anchor = Date.parse(entry.anchorTimestamp ?? "")
  if (Number.isFinite(anchor)) return anchor + 1
  const created = Date.parse(entry.createdAt)
  return Number.isFinite(created) ? created : Number.NEGATIVE_INFINITY
}

/**
 * Versioned graph/thread key excludes previously persisted unscoped history. `useDittoQuery` appends
 * the signed-in uid; socket writers append that uid and match exactly
 * (`setQueriesData` / `invalidateQueries`).
 */
export const threadCompactionsKey = (threadId: string, kgID = "") =>
  ["threadCompactions", "scope-v2", kgID, threadId] as const

export const threadCompactionsUrl = (threadId: string, kgID = "") =>
  `/api/v5/threads/${encodeURIComponent(threadId)}/compactions?kg=${encodeURIComponent(kgID)}`
