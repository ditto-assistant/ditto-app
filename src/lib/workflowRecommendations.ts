import { createSignal } from "solid-js"
import type {
  RecommendationCadence,
  RecommendationOccurrence,
  WorkflowRecommendation,
} from "@/api/workflowRecommendations"
import { msg, type TranslateFn } from "@/i18n"

/**
 * Pure rules for suggested workflows (DITTO-121 §10.6): the evidence and
 * rhythm lines, which suggestions the Workflows nav still counts, and the
 * once-a-week starter prompt on the empty chat home. Per-user memory lives in
 * localStorage; every read and write tolerates storage being unavailable.
 */

const DAY_MS = 24 * 60 * 60 * 1000
export const STARTER_WINDOW_MS = 7 * DAY_MS
/** A starter prompt is only offered for a suggestion this sure. */
export const STARTER_MIN_CONFIDENCE = 0.85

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

/**
 * "Turn your weekly PR digest into a workflow". The title's first letter is
 * lowered unless it starts an acronym or a name ("PR digest", "GitHub …").
 */
export function starterLabel(title: string, t: TranslateFn): string {
  const trimmed = title.trim()
  const lowered =
    /^[A-Z][a-z]/.test(trimmed) && !/^[A-Z][a-z]+[A-Z]/.test(trimmed)
      ? trimmed.charAt(0).toLowerCase() + trimmed.slice(1)
      : trimmed
  return t(msg("Turn your {{title}} into a workflow"), { title: lowered })
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

const SEEN_PREFIX = "ditto.workflowRecommendations.seen."
const STARTER_PREFIX = "ditto.workflowRecommendations.starter."
const STARTER_DISMISSED_PREFIX =
  "ditto.workflowRecommendations.starterDismissed."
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

// ---------------------------------------------------------------------------
// The weekly starter prompt
// ---------------------------------------------------------------------------

/** The one suggestion offered as a starter this week, and whether it was used. */
export interface StarterRecord {
  id: string
  /** When this week's offer was first shown (ms). */
  at: number
  /** Tapped: nothing more is offered until the week is over. */
  used?: boolean
}

export function readStarterRecord(uid: string): StarterRecord | undefined {
  const stored = readJSON<StarterRecord>(STARTER_PREFIX + uid)
  return stored && typeof stored.id === "string" && Number.isFinite(stored.at)
    ? stored
    : undefined
}

export function writeStarterRecord(uid: string, record: StarterRecord): void {
  if (uid) writeJSON(STARTER_PREFIX + uid, record)
}

/**
 * Suggestions whose starter prompt this person closed (its small ×). A closed
 * one is never offered as a starter again; it stays on the Workflows page.
 */
export function dismissedStarterIds(uid: string): Set<string> {
  const stored = readJSON<unknown>(STARTER_DISMISSED_PREFIX + uid)
  return new Set(
    Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === "string")
      : []
  )
}

/** Remember that this suggestion's starter prompt was closed. */
export function dismissStarter(uid: string, id: string): void {
  if (!uid || !id) return
  const dismissed = dismissedStarterIds(uid)
  if (dismissed.has(id)) return
  writeJSON(
    STARTER_DISMISSED_PREFIX + uid,
    [...dismissed, id].slice(-SEEN_LIMIT)
  )
}

/** The strongest open suggestion sure enough to offer, if any. */
export function strongestRecommendation(
  recommendations: WorkflowRecommendation[],
  dismissed: ReadonlySet<string> = new Set()
): WorkflowRecommendation | undefined {
  let best: WorkflowRecommendation | undefined
  for (const r of recommendations) {
    if (r.status !== "open" || r.confidence < STARTER_MIN_CONFIDENCE) continue
    if (dismissed.has(r.id)) continue
    if (!best || r.confidence > best.confidence) best = r
  }
  return best
}

/**
 * At most one starter a week. Within a week of first offering one, only that
 * same suggestion may be offered again (and not after it was used or closed);
 * once the week is over, the strongest suggestion that was never closed
 * starts a new week. Returns the one to show, and the record to store when
 * showing it starts a new week.
 */
export function starterDecision(
  recommendations: WorkflowRecommendation[],
  record: StarterRecord | undefined,
  now: number,
  dismissed: ReadonlySet<string> = new Set()
): { show?: WorkflowRecommendation; start?: StarterRecord } {
  if (record && now - record.at < STARTER_WINDOW_MS) {
    if (record.used || dismissed.has(record.id)) return {}
    const same = recommendations.find(
      (r) => r.id === record.id && r.status === "open"
    )
    return same ? { show: same } : {}
  }
  const best = strongestRecommendation(recommendations, dismissed)
  return best ? { show: best, start: { id: best.id, at: now } } : {}
}
