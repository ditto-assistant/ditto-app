/**
 * A to-do's due date is a calendar day, stored as a moment: noon in the time
 * zone of whoever set it, so it reads as the same day almost anywhere. Agents
 * and memory scans store it the same way (older scans stored midnight), which
 * is why it is always read in the viewer's own zone, never in UTC.
 */
const parse = (dueAt: string | undefined): Date | undefined => {
  const date = new Date(dueAt ?? "")
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** The day as a date field holds it, "2027-03-15", or "" without one. */
export function dueDay(dueAt: string | undefined): string {
  const date = parse(dueAt)
  if (!date) return ""
  const two = (part: number) => String(part).padStart(2, "0")
  const year = String(date.getFullYear()).padStart(4, "0")
  return `${year}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** What to save for a day picked in a date field; null clears the date. */
export function dueAtForDay(day: string): string | null {
  return day ? new Date(`${day}T12:00:00`).toISOString() : null
}

/** "Mar 15", with the year unless it is this one. */
export function dueLabel(dueAt: string | undefined): string {
  const date = parse(dueAt)
  if (!date) return ""
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === new Date().getFullYear()
      ? {}
      : { year: "numeric" }),
  })
}

/** Whether a due date has passed or is today. `today` is a day as in `dueDay`. */
export function dueUrgency(
  dueAt: string | undefined,
  today: string
): "overdue" | "today" | undefined {
  const day = dueDay(dueAt)
  if (!day || day > today) return undefined
  return day === today ? "today" : "overdue"
}
