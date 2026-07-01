import { DOW_LABELS, parseCron } from "./CronBuilder"

/**
 * cronFormat turns a cron expression into plain, human-readable schedule text
 * ("Daily at 9:00 AM", "Weekly on Mon & Fri at 8:30 AM"). It reuses the
 * CronBuilder's parseCron so the phrasing always matches what the builder can
 * represent; anything it can't (a genuinely custom expression) falls back to the
 * raw cron string so nothing is ever mislabeled.
 */

const pad = (n: number) => String(n).padStart(2, "0")

// 24h -> "9:00 AM" / "12:30 PM". Minutes always shown for an unambiguous read.
function time12(hour: number, minute: number): string {
  const period = hour < 12 ? "AM" : "PM"
  const h = hour % 12 === 0 ? 12 : hour % 12
  return `${h}:${pad(minute)} ${period}`
}

function ordinal(n: number): string {
  const rem100 = n % 100
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`
  switch (n % 10) {
    case 1:
      return `${n}st`
    case 2:
      return `${n}nd`
    case 3:
      return `${n}rd`
    default:
      return `${n}th`
  }
}

// "Mon", "Mon & Fri", "Mon, Wed & Fri".
function joinDays(labels: string[]): string {
  if (labels.length <= 1) return labels.join("")
  if (labels.length === 2) return `${labels[0]} & ${labels[1]}`
  return `${labels.slice(0, -1).join(", ")} & ${labels[labels.length - 1]}`
}

// Recognize the common weekly day-sets so we can say "every weekday" instead of
// spelling out Mon–Fri.
function weeklyDays(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b)
  const key = sorted.join(",")
  if (key === "0,1,2,3,4,5,6") return "every day"
  if (key === "1,2,3,4,5") return "weekdays"
  if (key === "0,6") return "weekends"
  return joinDays(sorted.map((d) => DOW_LABELS[d] ?? String(d)))
}

/**
 * formatCron renders a cron expression as human text, optionally suffixed with
 * the timezone in parentheses for time-of-day schedules (where tz matters).
 * Returns the raw expression (with tz) for anything non-standard.
 */
export function formatCron(cron: string, timezone?: string): string {
  const tz = timezone ? ` (${timezone})` : ""
  const b = parseCron(cron)
  switch (b.freq) {
    case "hourly":
      return b.minute === 0 ? "Every hour" : `Every hour at :${pad(b.minute)}`
    case "daily":
      return `Daily at ${time12(b.hour, b.minute)}${tz}`
    case "weekly": {
      const days = weeklyDays(b.days.length ? b.days : [1])
      const lead = days === "every day" ? "Every day" : `Weekly on ${days}`
      return `${lead} at ${time12(b.hour, b.minute)}${tz}`
    }
    case "monthly":
      return `Monthly on the ${ordinal(b.dom)} at ${time12(b.hour, b.minute)}${tz}`
    default:
      // Custom / unrepresentable: show the raw expression rather than guess.
      return `${(cron || "").trim()}${tz}`
  }
}
