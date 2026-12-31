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
