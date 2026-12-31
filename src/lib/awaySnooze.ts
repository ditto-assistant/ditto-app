/** When a snoozed row can come back, in local time. */
export type SnoozeChoice = {
  kind: "hours" | "tomorrow" | "week"
  until: Date
}

/** Hours until "In 3 hours", and the hour a morning starts. */
const LATER_HOURS = 3
const MORNING = 9

const morning = (now: Date, days: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, MORNING)

/** Three hours from now, tomorrow morning, and the Monday after that. */
export function snoozeChoices(now = new Date()): SnoozeChoice[] {
  const monday = (8 - now.getDay()) % 7 || 7
  return [
    {
      kind: "hours",
      until: new Date(now.getTime() + LATER_HOURS * 3_600_000),
    },
    { kind: "tomorrow", until: morning(now, 1) },
    // On a Sunday tomorrow is Monday already, so this is the one after.
    { kind: "week", until: morning(now, monday === 1 ? 8 : monday) },
  ]
}

/** "9:00 AM", or with its day: "Mon, Jan 4, 9:00 AM". */
export function snoozeTime(at: Date, locale?: string, day = true): string {
  const options: Intl.DateTimeFormatOptions = {
    ...(day && { weekday: "short", month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  }
  try {
    return new Intl.DateTimeFormat(locale, options).format(at)
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(at)
  }
}

/** Whether something put off until then is still away. */
export const isSnoozed = (
  item: { state?: string; snoozedUntil?: string } | undefined,
  now: number
): boolean =>
  !item?.state && !!item?.snoozedUntil && Date.parse(item.snoozedUntil) > now
