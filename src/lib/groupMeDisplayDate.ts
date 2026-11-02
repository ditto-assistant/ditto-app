/** Keep provider date/zone syntax out of conversation details. */
const dateAt = (value: string) => {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

const zoneOptions = (timeZone: string): Intl.DateTimeFormatOptions =>
  timeZone ? { timeZone } : {}

/** Shift a wall-calendar date, without making a 24-hour assumption about its zone. */
export function groupMeShiftCalendarDate(value: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return ""
  const date = dateAt(`${value}T12:00:00Z`)
  if (!date || date.toISOString().slice(0, 10) !== value) return ""
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** A timed interval ending at midnight excludes that new calendar day. */
export function groupMeInclusiveAllDayEnd(value: string): string {
  const date = value.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}T00:00(?::00(?:\.0{1,3})?)?$/.test(value)
    ? groupMeShiftCalendarDate(date, -1)
    : date
}

export function groupMeDisplayDate(
  value: string,
  timeZone = "",
  locale?: string
): string {
  const date = dateAt(value)
  if (!date) return ""
  try {
    return new Intl.DateTimeFormat(locale, {
      ...zoneOptions(timeZone),
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date)
  } catch {
    return ""
  }
}

export function groupMeDisplayEventDate(
  event: {
    startsAt: string
    endsAt: string
    isAllDay: boolean
    timeZone: string
  },
  locale?: string
): string {
  const start = dateAt(event.startsAt)
  if (!start) return ""
  const end = dateAt(event.endsAt)
  try {
    const format = new Intl.DateTimeFormat(locale, {
      ...zoneOptions(event.timeZone),
      dateStyle: "medium",
      ...(event.isAllDay ? {} : { timeStyle: "short" as const }),
    })
    if (!end || end <= start) return format.format(start)
    // GroupMe all-day ends are exclusive. Subtract at the instant boundary,
    // then format in the event's zone, so 23/25-hour days stay one local day.
    const last = event.isAllDay ? new Date(end.getTime() - 1) : end
    return format.formatRange(start, last)
  } catch {
    return ""
  }
}

export function groupMeDisplayTimeZone(
  timeZone: string,
  value = "",
  locale?: string
): string {
  if (!timeZone) return ""
  try {
    return (
      new Intl.DateTimeFormat(locale, {
        timeZone,
        timeZoneName: "longGeneric",
      })
        .formatToParts(dateAt(value) ?? new Date())
        .find((part) => part.type === "timeZoneName")?.value ?? ""
    )
  } catch {
    return ""
  }
}
