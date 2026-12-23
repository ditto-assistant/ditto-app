import { createSignal } from "solid-js"
import type {
  RecommendationCadence,
  RecommendationOccurrence,
  WorkflowRecommendation,
} from "@/api/workflowRecommendations"
import { msg, type TranslateFn } from "@/i18n"

/**
 * Pure rules for suggested workflows (DITTO-121 §10.6): the evidence and
 * rhythm lines and which suggestions the Workflows nav still counts.
 * Per-user memory lives in
 * localStorage; every read and write tolerates storage being unavailable.
 */

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

/** "Sep 2", or "Sep 2, 2025" outside the current year. */
export function shortDate(iso: string, now = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  })
}

/**
 * "You asked for this 4 times since Sep 2": how many times it came up, from
 * the oldest occurrence the server sent (occurrences are newest first).
 */
export function evidenceLine(
  occurrences: RecommendationOccurrence[],
  t: TranslateFn,
  now = new Date()
): string {
  const count = occurrences.length
  if (count === 0) return ""
  const date = shortDate(occurrences[count - 1].at, now)
  if (!date) return ""
  if (count === 1) return t(msg("You asked for this on {{date}}"), { date })
  return t(msg("You asked for this {{count}} times since {{date}}"), {
    count,
    date,
  })
}

const cadenceLabel = (
  kind: RecommendationCadence["kind"],
  t: TranslateFn
): string => {
  switch (kind) {
    case "daily":
      return t(msg("Looks daily"))
    case "weekdays":
      return t(msg("Looks like weekdays"))
    case "weekly":
      return t(msg("Looks weekly"))
    case "monthly":
      return t(msg("Looks monthly"))
    case "irregular":
      return ""
  }
}

/**
 * "Looks weekly · Mondays". Only a regular rhythm is named; the server's note
 * adds the day when it says more than the rhythm itself. With no rhythm, the
 * proposed schedule's note (if any) stands alone.
 */
export function cadenceLine(
  recommendation: Pick<WorkflowRecommendation, "cadence" | "suggestedSchedule">,
  t: TranslateFn
): string {
  const { kind, note } = recommendation.cadence
  const label = cadenceLabel(kind, t)
  const detail = (note || recommendation.suggestedSchedule?.note || "").trim()
  if (!label) return detail
  if (!detail) return label
  // "Weekly" or "Every week" would only repeat the label.
  const plain = detail.toLowerCase().replace(/^every\s+/, "")
  return SAME_RHYTHM[kind].includes(plain) ? label : `${label} · ${detail}`
}

const SAME_RHYTHM: Record<RecommendationCadence["kind"], string[]> = {
  daily: ["daily", "day"],
  weekdays: ["weekdays", "weekday"],
  weekly: ["weekly", "week"],
  monthly: ["monthly", "month"],
  irregular: [],
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

const SEEN_PREFIX = "ditto.workflowRecommendations.seen."
/** Enough to cover every open suggestion (≤ 10) and a long tail of old ones. */
const SEEN_LIMIT = 100

function readJSON<T>(key: string): T | undefined {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    return raw ? (JSON.parse(raw) as T) : undefined
  } catch {
    return undefined
  }
}

function writeJSON(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value))
  } catch {
    // Private mode or a full quota: the count simply comes back next visit.
  }
}

// One revision signal for every reader, so the nav count updates the moment
// the Workflows page marks suggestions seen.
const [seenRevision, setSeenRevision] = createSignal(0)

/** Suggestion ids this person has already seen on the Workflows page. */
export function seenRecommendationIds(uid: string): Set<string> {
  seenRevision()
  const stored = readJSON<unknown>(SEEN_PREFIX + uid)
  return new Set(
    Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === "string")
      : []
  )
}

/** Remember these suggestions as seen (newest last, capped). */
export function markRecommendationsSeen(uid: string, ids: string[]): void {
  if (!uid || ids.length === 0) return
  const seen = [...seenRecommendationIds(uid)]
  const fresh = ids.filter((id) => !seen.includes(id))
  if (fresh.length === 0) return
  writeJSON(SEEN_PREFIX + uid, [...seen, ...fresh].slice(-SEEN_LIMIT))
  setSeenRevision((n) => n + 1)
}

/** Open suggestions the person hasn't seen yet: the nav's quiet count. */
export function unseenRecommendationCount(
  uid: string,
  recommendations: Pick<WorkflowRecommendation, "id">[]
): number {
  if (!uid) return 0
  const seen = seenRecommendationIds(uid)
  return recommendations.filter((r) => !seen.has(r.id)).length
}
