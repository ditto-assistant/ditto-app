/**
 * Get user's timezone offset in minutes
 * Returns negative value for timezones ahead of UTC (e.g., -300 for EST which is UTC-5)
 * Returns positive value for timezones behind UTC (e.g., +540 for JST which is UTC+9)
 * This matches JavaScript's getTimezoneOffset() behavior
 */
export function getUserTimezoneOffset(): number {
  return new Date().getTimezoneOffset()
}

/**
 * Resolve the browser/device IANA timezone, or undefined when unavailable.
 */
export function resolveBrowserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

/** Get the browser/device timezone, falling back to UTC for display logic. */
export function getBrowserTimezone(): string {
  return resolveBrowserTimezone() ?? "UTC"
}

/**
 * Get the current hour (0-23) in the given IANA timezone.
 * Falls back to the browser/device timezone if no timezone is provided or invalid.
 */
export function getHourInTimezone(timezone?: string): number {
  const tz =
    timezone && timezone.trim().length > 0 ? timezone : getBrowserTimezone()
  try {
    const date = new Date()
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "2-digit",
      hourCycle: "h23",
    })
    const hourString =
      formatter.formatToParts(date).find((part) => part.type === "hour")
        ?.value ?? formatter.format(date)
    const hour = Number.parseInt(hourString, 10)
    return Number.isNaN(hour) ? date.getHours() : hour % 24
  } catch {
    return new Date().getHours()
  }
}

/**
 * Return a time-of-day greeting for a given hour (0-23).
 */
export function getGreetingForHour(hour: number): string {
  if (hour < 5 || hour >= 22) return "Good night"
  if (hour < 12) return "Good morning"
  if (hour < 17) return "Good afternoon"
  return "Good evening"
}

/**
 * Return a time-of-day greeting appropriate to the user's local hour.
 * Uses the configured timezone if provided, otherwise the browser/device timezone.
 */
export function getGreeting(timezone?: string): string {
  return getGreetingForHour(getHourInTimezone(timezone))
}

/**
 * Format timestamp for display in chat messages
 * Shows different formats based on when the message was sent:
 * - Sent today (same calendar day): time only (HH:MM)
 * - Sent within last 7 days: weekday + time
 * - Older: month/day + time
 */
export function formatChatTimestamp(timestamp: number | Date): string {
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp)
  const now = new Date()

  // Check if message was sent today (same calendar day)
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear()

  if (isToday) {
    // Today: show time only
    return date.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })
  }

  // Check if within last 7 days
  const diffInHours = Math.abs(now.getTime() - date.getTime()) / 36e5
  if (diffInHours < 168) {
    // Within 7 days: show weekday + time
    return (
      date.toLocaleDateString([], { weekday: "short" }) +
      " " +
      date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    )
  } else {
    // Older: show month/day + time
    return (
      date.toLocaleDateString([], { month: "short", day: "numeric" }) +
      " " +
      date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    )
  }
}

/**
 * Format seconds to MM:SS display format for media players
 * Used in audio/video controls for time display
 */
export function formatMediaTime(seconds: number): string {
  if (!isFinite(seconds) || isNaN(seconds)) return "0:00"
  const isNegative = seconds < 0
  const absSeconds = Math.abs(seconds)
  const mins = Math.floor(absSeconds / 60)
  const secs = Math.floor(absSeconds % 60)
  const sign = isNegative ? "-" : ""
  return `${sign}${mins}:${secs.toString().padStart(2, "0")}`
}

/**
 * Format a timestamp string for display
 * Returns empty string for null/invalid timestamps
 */
export function formatTimestamp(timestamp: string | null): string {
  if (!timestamp) return ""
  try {
    return new Date(timestamp).toLocaleString()
  } catch {
    return ""
  }
}

/**
 * Format a date string with full details
 * Returns "Unknown" for null/invalid dates
 * Format: "Jan 15, 2024, 02:30 PM"
 */
export function formatDateTime(
  dateString: string | null,
  fallback = "Unknown"
): string {
  if (!dateString) return fallback
  try {
    return new Date(dateString).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return fallback
  }
}

/**
 * Format a date string without year
 * Returns "Never" for null/invalid dates
 * Format: "Jan 15, 02:30 PM"
 */
export function formatShortDateTime(
  dateString: string | null,
  fallback = "Never"
): string {
  if (!dateString) return fallback
  try {
    return new Date(dateString).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return fallback
  }
}
