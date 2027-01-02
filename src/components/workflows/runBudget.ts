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

/** Whether someone (or repeated failures) paused a schedule that isn't over. */
export const isSchedulePaused = (
  a: Pick<
    Automation,
    "status" | "triggerType" | "enabled" | "runAt" | "nextRunAt" | "lastRunAt"
  >
): boolean => !a.enabled && !isCompletedByLimit(a) && !isOneTimeDone(a)

// The server gives up on a run after this long (staleRunCutoff in the backend).
const RUN_WINDOW_MS = 45 * 60 * 1000

/**
 * When the run the server has started but not recorded yet runs out of time, or
 * undefined when there is none. A cancelled or lost run is never recorded, so
 * the counts alone would say it is going forever.
 */
function runWindowEnd(
  a: Pick<
    Automation,
    "updatedAt" | "runCount" | "runsCompleted" | "runsReserved"
  >,
  now: number
): number | undefined {
  if ((a.runsReserved ?? 0) <= (a.runsCompleted ?? a.runCount)) return undefined
  // Starting a run is what last touched the schedule.
  const end = Date.parse(a.updatedAt) + RUN_WINDOW_MS
  return end > now ? end : undefined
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
    | "runAt"
    | "nextRunAt"
    | "updatedAt"
    | "runCount"
    | "runsCompleted"
    | "runsReserved"
  >,
  now: number
): boolean {
  return (
    a.triggerType === "once" &&
    !a.enabled &&
    !a.nextRunAt &&
    !!a.runAt &&
    Date.parse(a.runAt) <= now &&
    runWindowEnd(a, now) !== undefined
  )
}

const DUE_GRACE_MS = 5_000
const MIN_RECHECK_MS = 30_000
// Also keeps the delay below what a browser timer can hold (about 24 days).
const MAX_RECHECK_MS = 24 * 60 * 60 * 1000

const recheckAfter = (waited: number) => Math.max(MIN_RECHECK_MS, waited / 4)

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
  const due = a.enabled && a.nextRunAt ? Date.parse(a.nextRunAt) : NaN
  if (!Number.isNaN(due)) {
    const untilRead = due + DUE_GRACE_MS - now
    return Math.min(
      untilRead > 0 ? untilRead : recheckAfter(now - due),
      MAX_RECHECK_MS
    )
  }
  const end = runWindowEnd(a, now)
  if (end === undefined) return false
  // One last read once the window is over, so the card stops saying it runs.
  return Math.min(
    recheckAfter(now - (end - RUN_WINDOW_MS)),
    end - now + DUE_GRACE_MS
  )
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
