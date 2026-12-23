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
