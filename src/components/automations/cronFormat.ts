import { DOW_LABELS, missingFromSchedule, parseCron } from "./CronBuilder"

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
  // 7 is a valid Sunday alias in cron (0 and 7 both mean Sunday); normalize it
  // to 0 so it reads "Sun" rather than a literal "7".
  const sorted = [...new Set(days.map((d) => (d === 7 ? 0 : d)))].sort(
    (a, b) => a - b
  )
  const key = sorted.join(",")
  if (key === "0,1,2,3,4,5,6") return "every day"
  if (key === "1,2,3,4,5") return "weekdays"
  if (key === "0,6") return "weekends"
  return joinDays(sorted.map((d) => DOW_LABELS[d] ?? String(d)))
}

const MONTH_NAMES = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
]
const DOW_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
const CRON_DESCRIPTORS = [
  "@hourly",
  "@daily",
  "@midnight",
  "@weekly",
  "@monthly",
  "@yearly",
  "@annually",
]

// tokenValid checks a single value (a number in range, or an accepted name).
function tokenValid(
  v: string,
  min: number,
  max: number,
  names?: string[]
): boolean {
  if (/^\d+$/.test(v)) {
    const n = Number(v)
    return n >= min && n <= max
  }
  return !!names && names.includes(v.toLowerCase())
}

// fieldValid checks one cron field, supporting lists (a,b), ranges (a-b),
// steps (*/n, a-b/n), wildcards (*), and (for month/weekday) names.
function fieldValid(
  field: string,
  min: number,
  max: number,
  names?: string[]
): boolean {
  if (!field) return false
  return field.split(",").every((part) => {
    if (!part) return false
    const [range, step, ...rest] = part.split("/")
    if (rest.length) return false // at most one '/'
    if (step !== undefined && !/^\d+$/.test(step)) return false
    if (range === "*") return true
    const bounds = range.split("-")
    if (bounds.length > 2) return false
    return bounds.every((b) => tokenValid(b, min, max, names))
  })
}

/**
 * cronError validates a cron expression and returns a short, human-readable
 * error string, or null when the expression is valid. Accepts standard 5-field
 * cron plus the common @descriptors — the same forms the backend's cron parser
 * (robfig/cron ParseStandard) and CronBuilder accept.
 */
export function cronError(expr: string): string | null {
  const c = (expr || "").trim()
  if (!c) return "A schedule is required."
  if (c.startsWith("@")) {
    return CRON_DESCRIPTORS.includes(c)
      ? null
      : `Unknown shortcut "${c}". Try @daily, @hourly, or @weekly.`
  }
  const f = c.split(/\s+/)
  if (f.length !== 5)
    return "A cron expression needs 5 fields (minute hour day month weekday), e.g. 0 9 * * *."
  const [m, h, dom, mon, dow] = f
  if (!fieldValid(m, 0, 59)) return "Invalid minute field (expected 0–59)."
  if (!fieldValid(h, 0, 23)) return "Invalid hour field (expected 0–23)."
  if (!fieldValid(dom, 1, 31))
    return "Invalid day-of-month field (expected 1–31)."
  if (!fieldValid(mon, 1, 12, MONTH_NAMES))
    return "Invalid month field (expected 1–12 or JAN–DEC)."
  if (!fieldValid(dow, 0, 7, DOW_NAMES))
    return "Invalid weekday field (expected 0–7 or SUN–SAT)."
  return null
}

/**
 * formatCron renders a cron expression as human text, optionally suffixed with
 * the timezone in parentheses for time-of-day schedules (where tz matters).
 * Returns the raw expression (with tz) for anything non-standard.
 */
export function formatCron(cron: string, timezone?: string): string {
  const tz = timezone ? ` (${timezone})` : ""
  // A step only describes a regular cadence if it divides its whole field.
  // For example, */40 runs at :00 and :40, not every 40 minutes.
  const fields = (cron || "").trim().split(/\s+/).join(" ")
  const minutes = Number(/^\*\/(\d+) \* \* \* \*$/.exec(fields)?.[1])
  if (minutes > 1 && 60 % minutes === 0 && minutes < 60)
    return `Every ${minutes} minutes${tz}`
  const hours = Number(/^0 \*\/(\d+) \* \* \*$/.exec(fields)?.[1])
  if (hours > 1 && 24 % hours === 0 && hours < 24)
    return `Every ${hours} hours from midnight${tz}`
  // Something is still blank: there is no schedule to describe.
  if (missingFromSchedule(cron)) return `${(cron || "").trim()}${tz}`
  const b = parseCron(cron)
  switch (b.freq) {
    case "hourly":
      return b.minute === 0 ? "Every hour" : `Every hour at :${pad(b.minute)}`
    case "daily":
      return `Daily at ${time12(b.hour, b.minute)}${tz}`
    case "weekly": {
      const days = weeklyDays(b.days)
      const lead =
        days === "every day"
          ? "Every day"
          : days === "weekdays" || days === "weekends"
            ? days.charAt(0).toUpperCase() + days.slice(1)
            : `Weekly on ${days}`
      return `${lead} at ${time12(b.hour, b.minute)}${tz}`
    }
    case "monthly":
      return `Monthly on the ${ordinal(b.dom)} at ${time12(b.hour, b.minute)}${tz}`
    default:
      // Custom / unrepresentable: show the raw expression rather than guess.
      return `${(cron || "").trim()}${tz}`
  }
}
