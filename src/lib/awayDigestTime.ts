/**
 * When a "while you were away" summary was taken, in local time. The date is
 * always there: the same turn stays on screen past midnight and in history.
 * Empty when the time is missing or unreadable.
 */
export function awayDigestAsOf(
  at: string | number | Date | null | undefined,
  locale?: string
): string {
  if (at === null || at === undefined || at === "") return ""
  const date = new Date(at)
  // Go's zero time (year 1) means "unknown", not a date to show.
  if (Number.isNaN(date.getTime()) || date.getFullYear() < 2000) return ""
  const options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }
  try {
    return new Intl.DateTimeFormat(locale, options).format(date)
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(date)
  }
}

/** The time alone when it was today, and with its date otherwise. */
export function awayMoment(
  at: string | number | Date | null | undefined,
  locale?: string,
  now = new Date()
): string {
  const full = awayDigestAsOf(at, locale)
  if (!full) return ""
  const date = new Date(at!)
  if (date.toDateString() !== now.toDateString()) return full
  const options: Intl.DateTimeFormatOptions = {
    hour: "numeric",
    minute: "2-digit",
  }
  try {
    return new Intl.DateTimeFormat(locale, options).format(date)
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(date)
  }
}

/** How long they were away, in the largest unit that reads naturally. */
export function awaySpan(
  since: string | number | Date,
  until: string | number | Date
): { unit: "minutes" | "hours" | "days"; count: number } | undefined {
  const minutes = Math.round(
    (new Date(until).getTime() - new Date(since).getTime()) / 60_000
  )
  if (!Number.isFinite(minutes) || minutes < 1) return undefined
  if (minutes < 60) return { unit: "minutes", count: minutes }
  const hours = Math.round(minutes / 60)
  if (hours < 48) return { unit: "hours", count: hours }
  return { unit: "days", count: Math.round(hours / 24) }
}
