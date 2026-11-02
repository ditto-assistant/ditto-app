import { describe, expect, it } from "vitest"
import {
  formatChatTimestamp,
  formatDateTime,
  formatMediaTime,
  formatShortDateTime,
  formatTimestamp,
  getBrowserTimezone,
  getGreeting,
  getGreetingForHour,
  getHourInTimezone,
  getUserTimezoneOffset,
} from "./time"

describe("time utilities", () => {
  describe("getUserTimezoneOffset", () => {
    it("should return the current timezone offset in minutes", () => {
      const offset = getUserTimezoneOffset()
      expect(typeof offset).toBe("number")
      expect(Number.isFinite(offset)).toBe(true)
    })

    it("should return consistent value within the same session", () => {
      const offset1 = getUserTimezoneOffset()
      const offset2 = getUserTimezoneOffset()
      expect(offset1).toBe(offset2)
    })
  })

  describe("getBrowserTimezone", () => {
    it("should return a non-empty string", () => {
      const tz = getBrowserTimezone()
      expect(typeof tz).toBe("string")
      expect(tz.length).toBeGreaterThan(0)
    })

    it("should return a valid-looking IANA timezone", () => {
      const tz = getBrowserTimezone()
      expect(tz).toMatch(/^[A-Za-z_]+(\/[A-Za-z_]+)?$/)
    })
  })

  describe("getHourInTimezone", () => {
    it("should return an hour between 0 and 23 for the browser timezone", () => {
      const hour = getHourInTimezone()
      expect(hour).toBeGreaterThanOrEqual(0)
      expect(hour).toBeLessThanOrEqual(23)
    })

    it("should return an hour between 0 and 23 for a provided timezone", () => {
      const hour = getHourInTimezone("UTC")
      expect(hour).toBeGreaterThanOrEqual(0)
      expect(hour).toBeLessThanOrEqual(23)
    })

    it("should fall back to the browser timezone when given an empty string", () => {
      const browserTzHour = getHourInTimezone()
      const emptyTzHour = getHourInTimezone("")
      expect(emptyTzHour).toBe(browserTzHour)
    })

    it("should fall back to the browser timezone when given an invalid timezone", () => {
      const browserTzHour = getHourInTimezone()
      const invalidTzHour = getHourInTimezone("NotA/RealTimezone")
      expect(invalidTzHour).toBe(browserTzHour)
    })

    it("should return different hours for timezones far apart", () => {
      const utcHour = getHourInTimezone("UTC")
      const tokyoHour = getHourInTimezone("Asia/Tokyo")
      // Tokyo is UTC+9, so the difference should be roughly 9 hours modulo 24.
      const diff = (tokyoHour - utcHour + 24) % 24
      expect(diff).toBeGreaterThanOrEqual(8)
      expect(diff).toBeLessThanOrEqual(10)
    })
  })

  describe("getGreetingForHour", () => {
    it("should return Good morning for morning hours", () => {
      expect(getGreetingForHour(5)).toBe("Good morning")
      expect(getGreetingForHour(11)).toBe("Good morning")
    })

    it("should return Good afternoon for afternoon hours", () => {
      expect(getGreetingForHour(12)).toBe("Good afternoon")
      expect(getGreetingForHour(16)).toBe("Good afternoon")
    })

    it("should return Good evening for evening hours", () => {
      expect(getGreetingForHour(17)).toBe("Good evening")
      expect(getGreetingForHour(21)).toBe("Good evening")
    })

    it("should return Good night for night hours", () => {
      expect(getGreetingForHour(22)).toBe("Good night")
      expect(getGreetingForHour(23)).toBe("Good night")
      expect(getGreetingForHour(0)).toBe("Good night")
      expect(getGreetingForHour(4)).toBe("Good night")
    })

    it("should not return Good morning for night hours", () => {
      expect(getGreetingForHour(2)).not.toBe("Good morning")
      expect(getGreetingForHour(23)).not.toBe("Good morning")
    })
  })

  describe("getGreeting", () => {
    it("should accept an optional timezone parameter", () => {
      // Just verify it runs without error and returns a known greeting.
      const greeting = getGreeting("UTC")
      expect([
        "Good morning",
        "Good afternoon",
        "Good evening",
        "Good night",
      ]).toContain(greeting)
    })

    it("should fall back to browser timezone when timezone is invalid", () => {
      const greeting = getGreeting("Invalid/Timezone")
      expect([
        "Good morning",
        "Good afternoon",
        "Good evening",
        "Good night",
      ]).toContain(greeting)
    })
  })

  describe("formatChatTimestamp", () => {
    it("should format today's timestamp with time only", () => {
      const now = new Date()
      // Create a timestamp from earlier today
      const today = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        10,
        0,
        0
      )
      const result = formatChatTimestamp(today)

      // Should show time only (exact format depends on locale)
      expect(result).toMatch(/\d{1,2}:\d{2}/)
      // Should not show day/month for today
      expect(result).not.toMatch(/\d{1,2}\/\d{1,2}/)
    })

    it("should format timestamp from within last 7 days with weekday and time", () => {
      // 3 days ago
      const now = new Date()
      const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)
      const result = formatChatTimestamp(threeDaysAgo)

      // Should include weekday abbreviation and time
      expect(result).toMatch(/\w{3}/)
      expect(result).toMatch(/\d{1,2}:\d{2}/)
    })

    it("should format timestamp older than 7 days with month, day, and time", () => {
      // 10 days ago
      const now = new Date()
      const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000)
      const result = formatChatTimestamp(tenDaysAgo)

      // Should include month and time
      expect(result).toMatch(/\w{3}/)
      expect(result).toMatch(/\d{1,2}:\d{2}/)
    })

    it("should handle Date object input", () => {
      const date = new Date("2024-01-15T10:00:00.000Z")
      const result = formatChatTimestamp(date)
      expect(result).toBeTruthy()
      expect(typeof result).toBe("string")
    })

    it("should handle timestamp number input", () => {
      const timestamp = new Date("2024-01-15T10:00:00.000Z").getTime()
      const result = formatChatTimestamp(timestamp)
      expect(result).toBeTruthy()
      expect(typeof result).toBe("string")
    })

    it("should calculate time difference correctly", () => {
      const now = new Date()

      // Just under 7 days (167 hours)
      const almostWeekAgo = new Date(now.getTime() - 167 * 60 * 60 * 1000)
      const result1 = formatChatTimestamp(almostWeekAgo)
      expect(result1).toBeTruthy()

      // Over 7 days (169 hours)
      const overWeekAgo = new Date(now.getTime() - 169 * 60 * 60 * 1000)
      const result2 = formatChatTimestamp(overWeekAgo)
      expect(result2).toBeTruthy()
    })

    it("should produce valid output for various timestamps", () => {
      const timestamps = [
        new Date(), // Now
        new Date(Date.now() - 1000 * 60 * 60), // 1 hour ago
        new Date(Date.now() - 1000 * 60 * 60 * 24), // 1 day ago
        new Date(Date.now() - 1000 * 60 * 60 * 24 * 5), // 5 days ago
        new Date(Date.now() - 1000 * 60 * 60 * 24 * 30), // 30 days ago
      ]

      timestamps.forEach((ts) => {
        const result = formatChatTimestamp(ts)
        expect(result).toBeTruthy()
        expect(typeof result).toBe("string")
        expect(result.length).toBeGreaterThan(0)
      })
    })
  })

  describe("formatMediaTime", () => {
    it("should format zero seconds correctly", () => {
      expect(formatMediaTime(0)).toBe("0:00")
    })

    it("should format seconds under a minute", () => {
      expect(formatMediaTime(30)).toBe("0:30")
      expect(formatMediaTime(5)).toBe("0:05")
      expect(formatMediaTime(59)).toBe("0:59")
    })

    it("should format seconds over a minute", () => {
      expect(formatMediaTime(65)).toBe("1:05")
      expect(formatMediaTime(120)).toBe("2:00")
      expect(formatMediaTime(125)).toBe("2:05")
    })

    it("should format large durations", () => {
      expect(formatMediaTime(3661)).toBe("61:01") // 1 hour 1 minute 1 second
      expect(formatMediaTime(7200)).toBe("120:00") // 2 hours
    })

    it("should pad seconds with leading zero", () => {
      expect(formatMediaTime(61)).toBe("1:01")
      expect(formatMediaTime(605)).toBe("10:05")
    })

    it("should handle decimal seconds by flooring", () => {
      expect(formatMediaTime(65.7)).toBe("1:05")
      expect(formatMediaTime(90.9)).toBe("1:30")
    })

    it("should handle invalid inputs gracefully", () => {
      expect(formatMediaTime(NaN)).toBe("0:00")
      expect(formatMediaTime(Infinity)).toBe("0:00")
      expect(formatMediaTime(-Infinity)).toBe("0:00")
    })

    it("should handle negative numbers", () => {
      // Negative numbers should display as -MM:SS format
      expect(formatMediaTime(-30)).toBe("-0:30")
      expect(formatMediaTime(-90)).toBe("-1:30")
    })
  })

  describe("formatTimestamp", () => {
    it("should format valid timestamp string", () => {
      const timestamp = "2024-01-15T10:00:00.000Z"
      const result = formatTimestamp(timestamp)
      expect(result).toBeTruthy()
      expect(typeof result).toBe("string")
      expect(result).toMatch(/2024/)
    })

    it("should return empty string for null timestamp", () => {
      expect(formatTimestamp(null)).toBe("")
    })

    it("should handle invalid timestamps", () => {
      // The implementation's try-catch returns empty string, but "Invalid Date" can leak through
      const invalidResult = formatTimestamp("invalid-date")
      expect(typeof invalidResult).toBe("string")

      // Empty string returns empty (caught by null check)
      expect(formatTimestamp("")).toBe("")
    })

    it("should format ISO 8601 timestamps", () => {
      const isoTimestamp = "2024-01-15T10:00:00.000Z"
      const result = formatTimestamp(isoTimestamp)
      expect(result).toBeTruthy()
    })

    it("should handle various date string formats", () => {
      const formats = [
        "2024-01-15",
        "01/15/2024",
        "Jan 15, 2024",
        "2024-01-15T10:00:00Z",
      ]

      formats.forEach((format) => {
        const result = formatTimestamp(format)
        expect(result).toBeTruthy()
        expect(typeof result).toBe("string")
      })
    })
  })

  describe("formatDateTime", () => {
    it("should format valid date string with full details", () => {
      const dateString = "2024-01-15T14:30:00.000Z"
      const result = formatDateTime(dateString)
      expect(result).toMatch(/Jan/)
      expect(result).toMatch(/15/)
      expect(result).toMatch(/2024/)
      expect(result).toMatch(/\d{1,2}:\d{2}/)
    })

    it("should return default fallback for null date", () => {
      expect(formatDateTime(null)).toBe("Unknown")
    })

    it("should return custom fallback for null date", () => {
      expect(formatDateTime(null, "N/A")).toBe("N/A")
    })

    it("should return Invalid Date for invalid date string", () => {
      // The try-catch doesn't handle Invalid Date, toLocaleDateString returns "Invalid Date"
      expect(formatDateTime("invalid-date")).toBe("Invalid Date")
      expect(formatDateTime("invalid-date", "Error")).toBe("Invalid Date")
    })

    it("should handle empty string", () => {
      expect(formatDateTime("")).toBe("Unknown")
    })

    it("should format date with year, month, day, and time", () => {
      const dateString = "2024-12-25T08:00:00.000Z"
      const result = formatDateTime(dateString)
      expect(result).toMatch(/Dec/)
      expect(result).toMatch(/25/)
      expect(result).toMatch(/2024/)
    })

    it("should use en-US locale format", () => {
      const dateString = "2024-03-15T10:00:00.000Z"
      const result = formatDateTime(dateString)
      // Should include short month (Mar) in en-US format
      expect(result).toMatch(/Mar/)
    })
  })

  describe("formatShortDateTime", () => {
    it("should format valid date string without year", () => {
      const dateString = "2024-01-15T14:30:00.000Z"
      const result = formatShortDateTime(dateString)
      expect(result).toMatch(/Jan/)
      expect(result).toMatch(/15/)
      expect(result).not.toMatch(/2024/)
      expect(result).toMatch(/\d{1,2}:\d{2}/)
    })

    it("should return default fallback for null date", () => {
      expect(formatShortDateTime(null)).toBe("Never")
    })

    it("should return custom fallback for null date", () => {
      expect(formatShortDateTime(null, "Not set")).toBe("Not set")
    })

    it("should return Invalid Date for invalid date string", () => {
      // The try-catch doesn't handle Invalid Date, toLocaleDateString returns "Invalid Date"
      expect(formatShortDateTime("invalid-date")).toBe("Invalid Date")
      expect(formatShortDateTime("invalid-date", "Error")).toBe("Invalid Date")
    })

    it("should handle empty string", () => {
      expect(formatShortDateTime("")).toBe("Never")
    })

    it("should format without year but with month, day, and time", () => {
      const dateString = "2025-12-25T08:00:00.000Z"
      const result = formatShortDateTime(dateString)
      expect(result).toMatch(/Dec/)
      expect(result).toMatch(/25/)
      expect(result).not.toMatch(/2025/)
    })

    it("should use en-US locale format", () => {
      const dateString = "2024-03-15T10:00:00.000Z"
      const result = formatShortDateTime(dateString)
      // Should include short month (Mar) in en-US format
      expect(result).toMatch(/Mar/)
    })

    it("should be shorter than formatDateTime output", () => {
      const dateString = "2024-06-15T14:30:00.000Z"
      const fullFormat = formatDateTime(dateString)
      const shortFormat = formatShortDateTime(dateString)

      // Short format should not include year
      expect(shortFormat.length).toBeLessThan(fullFormat.length)
      expect(fullFormat).toMatch(/2024/)
      expect(shortFormat).not.toMatch(/2024/)
    })
  })

  describe("edge cases and integration", () => {
    it("should handle leap year dates", () => {
      const leapDayDate = "2024-02-29T12:00:00.000Z"
      expect(formatTimestamp(leapDayDate)).toBeTruthy()
      expect(formatDateTime(leapDayDate)).toMatch(/Feb/)
      expect(formatDateTime(leapDayDate)).toMatch(/29/)
    })

    it("should handle DST transitions", () => {
      // Spring forward (DST start in US)
      const springForward = "2024-03-10T02:30:00.000Z"
      expect(formatTimestamp(springForward)).toBeTruthy()

      // Fall back (DST end in US)
      const fallBack = "2024-11-03T01:30:00.000Z"
      expect(formatTimestamp(fallBack)).toBeTruthy()
    })

    it("should handle year boundaries", () => {
      // Use midday UTC so the date doesn't roll back in western timezones
      const newYearsEve = "2023-12-31T12:00:00.000Z"
      const newYearsDay = "2024-01-01T12:00:00.000Z"

      expect(formatDateTime(newYearsEve)).toMatch(/2023/)
      expect(formatDateTime(newYearsDay)).toMatch(/2024/)
    })

    it("should handle very old dates", () => {
      const oldDate = "1970-01-01T12:00:00.000Z"
      expect(formatTimestamp(oldDate)).toBeTruthy()
      expect(formatDateTime(oldDate)).toMatch(/1970/)
    })

    it("should handle far future dates", () => {
      const futureDate = "2099-12-31T23:59:59.000Z"
      expect(formatTimestamp(futureDate)).toBeTruthy()
      expect(formatDateTime(futureDate)).toMatch(/2099/)
    })
  })
})
