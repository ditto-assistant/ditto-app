import { msg, type TranslateFn } from "@/i18n"

const HOUR_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * HOUR_MS

/**
 * A late-night message read just after midnight is "2 hours ago", not
 * "Yesterday": below this age the clock distance reads truer than the
 * calendar one.
 */
const HOURS_ACROSS_MIDNIGHT_MS = 6 * HOUR_MS

export type ChatTimeDistance =
  /** Under an hour old, or in the future (clock skew): nothing worth saying. */
  | { kind: "recent" }
  | { kind: "hours"; hours: number }
  | { kind: "yesterday" }
  /** Two to six calendar days back: the day's name is unambiguous. */
  | { kind: "weekday" }
  /** Seven to thirteen calendar days back. */
  | { kind: "week" }
  | { kind: "date"; sameYear: boolean }

const startOfLocalDay = (ms: number) => {
  const date = new Date(ms)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/** `2026-09-30` in the reader's own timezone; "" for an unusable timestamp. */
export const localDayKey = (ms: number): string => {
  if (!Number.isFinite(ms)) return ""
  const date = new Date(ms)
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

/** Whole calendar days from `at` to `now`. Rounded, so a DST day counts once. */
export const calendarDaysBetween = (at: number, now: number): number =>
  Math.round((startOfLocalDay(now) - startOfLocalDay(at)) / DAY_MS)

/**
 * How far back a moment in a chat is, in the coarsest unit that is still
 * exact: hours within the day, then "yesterday", the weekday, "a week ago",
 * and finally the date itself.
 */
export const chatTimeDistance = (at: number, now: number): ChatTimeDistance => {
  const age = now - at
  if (!Number.isFinite(age) || age < HOUR_MS) return { kind: "recent" }
  const days = calendarDaysBetween(at, now)
  if (days <= 0 || age < HOURS_ACROSS_MIDNIGHT_MS) {
    return { kind: "hours", hours: Math.floor(age / HOUR_MS) }
  }
  if (days === 1) return { kind: "yesterday" }
  if (days < 7) return { kind: "weekday" }
  if (days < 14) return { kind: "week" }
  return {
    kind: "date",
    sameYear: new Date(at).getFullYear() === new Date(now).getFullYear(),
  }
}

const formatDate = (at: number, locale: string, withYear: boolean) =>
  new Date(at).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  })

const formatTime = (at: number, locale: string) =>
  new Date(at).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  })

const formatWeekday = (at: number, locale: string) =>
  new Date(at).toLocaleDateString(locale, { weekday: "long" })

export interface ChatTimeDistanceLabel {
  /** "2 hours ago", "Yesterday", "Tuesday", "A week ago", "Sep 12". */
  label: string
  /** The exact half the label leaves out: a time of day, or the date. */
  detail?: string
}

/**
 * The reading-position label: how long ago the message at the top of the
 * viewport was sent. Null while it is recent enough that saying so is noise.
 */
export const formatChatTimeDistance = (
  at: number,
  now: number,
  t: TranslateFn,
  locale: string
): ChatTimeDistanceLabel | null => {
  const distance = chatTimeDistance(at, now)
  switch (distance.kind) {
    case "recent":
      return null
    case "hours":
      return {
        label: new Intl.RelativeTimeFormat(locale, {
          numeric: "always",
        }).format(-distance.hours, "hour"),
        detail: formatTime(at, locale),
      }
    case "yesterday":
      return { label: t(msg("Yesterday")), detail: formatTime(at, locale) }
    case "weekday":
      return {
        label: formatWeekday(at, locale),
        detail: formatDate(at, locale, false),
      }
    case "week":
      return {
        label: t(msg("A week ago")),
        detail: formatDate(at, locale, false),
      }
    case "date":
      return { label: formatDate(at, locale, !distance.sameYear) }
  }
}

/**
 * A whole day's name, for the divider above its first message and for the
 * jump menu: "Today", "Yesterday", "Tuesday", then the date.
 */
export const formatChatDayLabel = (
  at: number,
  now: number,
  t: TranslateFn,
  locale: string
): string => {
  const days = calendarDaysBetween(at, now)
  if (days <= 0) return t(msg("Today"))
  if (days === 1) return t(msg("Yesterday"))
  if (days < 7) return formatWeekday(at, locale)
  return formatDate(
    at,
    locale,
    new Date(at).getFullYear() !== new Date(now).getFullYear()
  )
}

/** "Sep 30" beside a relative day name; "" once the name is the date itself. */
export const formatChatDayDetail = (
  at: number,
  now: number,
  locale: string
): string =>
  calendarDaysBetween(at, now) < 7 ? formatDate(at, locale, false) : ""

/**
 * A chat list's time column, as short as a messaging app's: "now", "5m",
 * "3h", then the weekday within a week and the date after that. Units use
 * the locale's narrow relative-time style, so they translate themselves.
 */
export function compactChatTime(
  at: number,
  now: number,
  t: TranslateFn,
  locale: string
): string {
  const age = now - at
  if (!Number.isFinite(age)) return ""
  if (age < MINUTE_MS) return t(msg("now"))
  const narrow = (value: number, unit: "minute" | "hour"): string =>
    new Intl.NumberFormat(locale, {
      style: "unit",
      unit,
      unitDisplay: "narrow",
    })
      .format(value)
      .replace(/\s+/g, "")
  if (age < HOUR_MS) return narrow(Math.floor(age / MINUTE_MS), "minute")
  // Same rule as chatTimeDistance: a short gap across midnight stays in
  // hours rather than jumping to yesterday's weekday.
  const days = calendarDaysBetween(at, now)
  if (days <= 0 || age < HOURS_ACROSS_MIDNIGHT_MS)
    return narrow(Math.floor(age / HOUR_MS), "hour")
  if (days < 7)
    return new Intl.DateTimeFormat(locale, { weekday: "short" }).format(at)
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    ...(new Date(at).getFullYear() === new Date(now).getFullYear()
      ? {}
      : { year: "2-digit" }),
  }).format(at)
}

/**
 * Milliseconds for a timestamp that should be a Date but may arrive as an
 * ISO string or a number: query data restored by the persisted cache is not
 * re-parsed by its Zod schema, so a `z.coerce.date()` field can come back as
 * a string. Null when it is missing or not a real time.
 */
export const timestampMs = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === "number" || typeof value === "string"
        ? new Date(value).getTime()
        : Number.NaN
  return Number.isFinite(ms) ? ms : null
}
