import type { Automation } from "@/api/automations"
import { msg, type TranslateFn } from "@/i18n"

/** Whether this workflow's schedule finished because it hit its run cap or end time. */
export function isCompletedByLimit(a: Pick<Automation, "status">): boolean {
  return a.status === "completed_by_limit"
}

/**
 * Whether a one-time schedule is over because it ran. The server turns it off
 * then, which looks like a pause; one turned off before its time is a pause.
 */
export function isOneTimeDone(
  a: Pick<
    Automation,
    "triggerType" | "enabled" | "runAt" | "nextRunAt" | "lastRunAt"
  >
): boolean {
  return (
    a.triggerType === "once" &&
    !a.enabled &&
    !a.nextRunAt &&
    !!a.runAt &&
    !!a.lastRunAt &&
    Date.parse(a.lastRunAt) >= Date.parse(a.runAt)
  )
}

/** Whether the server has started a scheduled run that it hasn't recorded yet. */
function hasRunUnderway(
  a: Pick<Automation, "runCount" | "runsCompleted" | "runsReserved">
): boolean {
  return (a.runsReserved ?? 0) > (a.runsCompleted ?? a.runCount)
}

/**
 * Whether a one-time schedule's run is going right now. The server turns the
 * schedule off when the run starts, so until the run is recorded the row looks
 * like one a person paused.
 */
export function isOneTimeRunning(
  a: Pick<
    Automation,
    | "triggerType"
    | "enabled"
    | "nextRunAt"
    | "runCount"
    | "runsCompleted"
    | "runsReserved"
  >
): boolean {
  return (
    a.triggerType === "once" && !a.enabled && !a.nextRunAt && hasRunUnderway(a)
  )
}

const DUE_GRACE_MS = 5_000
const MIN_RECHECK_MS = 30_000
// Also keeps the delay below what a browser timer can hold (about 24 days).
const MAX_RECHECK_MS = 24 * 60 * 60 * 1000

/**
 * How long until a schedule may have changed by itself, in ms, or false when it
 * won't: just after its next run is due, then every 30 seconds while that run
 * hasn't started or been recorded, less often the longer it takes.
 */
export function scheduleRecheckDelay(
  a: Pick<
    Automation,
    | "enabled"
    | "nextRunAt"
    | "updatedAt"
    | "runCount"
    | "runsCompleted"
    | "runsReserved"
  >,
  now: number
): number | false {
  const since =
    a.enabled && a.nextRunAt
      ? a.nextRunAt
      : hasRunUnderway(a)
        ? a.updatedAt
        : undefined
  const at = since ? Date.parse(since) : NaN
  if (Number.isNaN(at)) return false
  const untilDue = at + DUE_GRACE_MS - now
  const delay =
    untilDue > 0 ? untilDue : Math.max(MIN_RECHECK_MS, (now - at) / 4)
  return Math.min(delay, MAX_RECHECK_MS)
}

/** Number of scheduled runs left before a bounded workflow stops, or null if unlimited. */
export function runsRemainingOf(
  a: Pick<
    Automation,
    "maxRuns" | "runCount" | "runsCompleted" | "runsReserved" | "runsRemaining"
  >
): number | null {
  if (a.maxRuns <= 0) return null
  if (typeof a.runsRemaining === "number") return Math.max(0, a.runsRemaining)
  const completed = a.runsCompleted ?? a.runCount
  const used = Math.max(completed, a.runsReserved ?? 0)
  return Math.max(0, a.maxRuns - used)
}

/** Short label shown on the workflow row and detail page, e.g. "3 of 5 runs left". */
export function runsLeftLabel(
  a: Pick<
    Automation,
    "maxRuns" | "runCount" | "runsCompleted" | "runsReserved" | "runsRemaining"
  >,
  t: TranslateFn
): string | null {
  const remaining = runsRemainingOf(a)
  if (remaining === null) return null
  return t(msg("{{remaining}} of {{total}} runs left"), {
    remaining,
    total: a.maxRuns,
  })
}

/** Plain explanation of why a completed_by_limit workflow stopped on its own. */
export function completionSummaryText(
  a: Pick<
    Automation,
    "completionReason" | "maxRuns" | "runCount" | "runsCompleted"
  >,
  t: TranslateFn
): string {
  const completed = a.runsCompleted ?? a.runCount
  if (a.completionReason === "expired") {
    if (completed === 1) {
      return t(
        msg(
          "Finished because the end time passed after 1 scheduled run. Schedule is turned off."
        )
      )
    }
    if (completed > 1) {
      return t(
        msg(
          "Finished because the end time passed after {{count}} scheduled runs. Schedule is turned off."
        ),
        { count: completed }
      )
    }
    return t(
      msg("Finished because the end time passed. Schedule is turned off.")
    )
  }
  const total = a.maxRuns > 0 ? a.maxRuns : completed
  if (total === 1) {
    return t(msg("Finished its 1 scheduled run and turned off its schedule."))
  }
  if (total > 1) {
    return t(
      msg("Finished all {{count}} scheduled runs and turned off its schedule."),
      { count: total }
    )
  }
  return t(msg("Finished its run limit and turned off its schedule."))
}
