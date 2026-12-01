import type { Automation } from "@/api/automations"

/** Whether this workflow's schedule finished because it hit its run cap or end time. */
export function isCompletedByLimit(a: Pick<Automation, "status">): boolean {
  return a.status === "completed_by_limit"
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
  >
): string | null {
  const remaining = runsRemainingOf(a)
  if (remaining === null) return null
  return `${remaining} of ${a.maxRuns} runs left`
}

/** Plain explanation of why a completed_by_limit workflow stopped on its own. */
export function completionSummaryText(
  a: Pick<
    Automation,
    "completionReason" | "maxRuns" | "runCount" | "runsCompleted"
  >
): string {
  const completed = a.runsCompleted ?? a.runCount
  if (a.completionReason === "expired") {
    if (completed === 1) {
      return "Finished because the end time passed after 1 scheduled run. Schedule is turned off."
    }
    if (completed > 1) {
      return `Finished because the end time passed after ${completed} scheduled runs. Schedule is turned off.`
    }
    return "Finished because the end time passed. Schedule is turned off."
  }
  const total = a.maxRuns > 0 ? a.maxRuns : completed
  if (total === 1) {
    return "Finished its 1 scheduled run and turned off its schedule."
  }
  if (total > 1) {
    return `Finished all ${total} scheduled runs and turned off its schedule.`
  }
  return "Finished its run limit and turned off its schedule."
}
