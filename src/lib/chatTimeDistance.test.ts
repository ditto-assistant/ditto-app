import { describe, expect, it } from "vitest"
import {
  calendarDaysBetween,
  compactChatTime,
  chatTimeDistance,
  formatChatDayLabel,
  formatChatTimeDistance,
  localDayKey,
  timestampMs,
} from "./chatTimeDistance"

const t = (key: string) => key
// Local-time constructors keep these independent of the runner's timezone.
const at = (
  year: number,
  month: number,
  day: number,
  hour = 12,
  minute = 0
): number => new Date(year, month - 1, day, hour, minute).getTime()

const NOW = at(2026, 10, 3, 15, 0) // Saturday

describe("chatTimeDistance", () => {
  it("says nothing for a message under an hour old", () => {
    expect(chatTimeDistance(at(2026, 10, 3, 14, 30), NOW)).toEqual({
      kind: "recent",
    })
  })

  it("says nothing for a timestamp ahead of the clock", () => {
    expect(chatTimeDistance(at(2026, 10, 3, 16, 0), NOW)).toEqual({
      kind: "recent",
    })
  })

  it("counts whole hours within the same day", () => {
    expect(chatTimeDistance(at(2026, 10, 3, 12, 20), NOW)).toEqual({
      kind: "hours",
      hours: 2,
    })
  })

  it("keeps counting hours across midnight while the gap is short", () => {
    const justAfterMidnight = at(2026, 10, 3, 1, 0)
    expect(chatTimeDistance(at(2026, 10, 2, 23, 0), justAfterMidnight)).toEqual(
      { kind: "hours", hours: 2 }
    )
  })

  it("calls the previous calendar day yesterday", () => {
    expect(chatTimeDistance(at(2026, 10, 2, 9, 0), NOW)).toEqual({
      kind: "yesterday",
    })
  })

  it("names the weekday for two to six days back", () => {
    expect(chatTimeDistance(at(2026, 10, 1), NOW).kind).toBe("weekday")
    expect(chatTimeDistance(at(2026, 9, 27), NOW).kind).toBe("weekday")
  })

  it("says a week ago for seven to thirteen days back", () => {
    expect(chatTimeDistance(at(2026, 9, 26), NOW).kind).toBe("week")
    expect(chatTimeDistance(at(2026, 9, 20), NOW).kind).toBe("week")
  })

  it("falls back to the date, with the year only when it differs", () => {
    expect(chatTimeDistance(at(2026, 9, 19), NOW)).toEqual({
      kind: "date",
      sameYear: true,
    })
    expect(chatTimeDistance(at(2025, 12, 31), NOW)).toEqual({
      kind: "date",
      sameYear: false,
    })
  })
})

describe("formatChatTimeDistance", () => {
  it("is null while the message is recent", () => {
    expect(
      formatChatTimeDistance(at(2026, 10, 3, 14, 45), NOW, t, "en")
    ).toBeNull()
  })

  it("pairs each relative label with the exact half it leaves out", () => {
    expect(
      formatChatTimeDistance(at(2026, 10, 3, 12, 20), NOW, t, "en")
    ).toEqual({ label: "2 hours ago", detail: "12:20 PM" })
    expect(formatChatTimeDistance(at(2026, 10, 2, 9, 5), NOW, t, "en")).toEqual(
      { label: "Yesterday", detail: "9:05 AM" }
    )
    expect(formatChatTimeDistance(at(2026, 9, 29), NOW, t, "en")).toEqual({
      label: "Tuesday",
      detail: "Sep 29",
    })
    expect(formatChatTimeDistance(at(2026, 9, 24), NOW, t, "en")).toEqual({
      label: "A week ago",
      detail: "Sep 24",
    })
  })

  it("shows the bare date once relative words stop helping", () => {
    expect(formatChatTimeDistance(at(2026, 9, 12), NOW, t, "en")).toEqual({
      label: "Sep 12",
    })
    expect(formatChatTimeDistance(at(2025, 9, 12), NOW, t, "en")).toEqual({
      label: "Sep 12, 2025",
    })
  })

  it("uses singular hour", () => {
    expect(
      formatChatTimeDistance(at(2026, 10, 3, 13, 30), NOW, t, "en")?.label
    ).toBe("1 hour ago")
  })
})

describe("formatChatDayLabel", () => {
  it("names today, yesterday, the weekday, then the date", () => {
    expect(formatChatDayLabel(at(2026, 10, 3, 1), NOW, t, "en")).toBe("Today")
    expect(formatChatDayLabel(at(2026, 10, 2), NOW, t, "en")).toBe("Yesterday")
    expect(formatChatDayLabel(at(2026, 9, 29), NOW, t, "en")).toBe("Tuesday")
    expect(formatChatDayLabel(at(2026, 9, 24), NOW, t, "en")).toBe("Sep 24")
    expect(formatChatDayLabel(at(2025, 9, 24), NOW, t, "en")).toBe(
      "Sep 24, 2025"
    )
  })
})

describe("calendar helpers", () => {
  it("counts calendar days, not 24-hour spans", () => {
    expect(
      calendarDaysBetween(at(2026, 10, 2, 23, 59), at(2026, 10, 3, 0, 1))
    ).toBe(1)
  })

  it("keys a day in local time and rejects unusable timestamps", () => {
    expect(localDayKey(at(2026, 3, 7, 23, 30))).toBe("2026-03-07")
    expect(localDayKey(Number.POSITIVE_INFINITY)).toBe("")
  })
})

describe("compactChatTime", () => {
  const compact = (value: number) =>
    compactChatTime(value, NOW, t as never, "en-US")

  it("reads like a messaging app's chat list", () => {
    expect(compact(NOW - 20_000)).toBe("now")
    expect(compact(at(2026, 10, 3, 14, 55))).toBe("5m")
    expect(compact(at(2026, 10, 3, 12, 0))).toBe("3h")
    expect(compact(at(2026, 9, 30, 9, 0))).toBe("Wed")
    expect(compact(at(2026, 9, 2, 9, 0))).toBe("Sep 2")
    expect(compact(at(2025, 9, 2, 9, 0))).toBe("Sep 2, 25")
  })

  it("keeps a short gap across midnight in hours", () => {
    const justAfterMidnight = at(2026, 10, 3, 0, 30)
    expect(
      compactChatTime(
        at(2026, 10, 2, 23, 0),
        justAfterMidnight,
        t as never,
        "en-US"
      )
    ).toBe("1h")
  })

  it("never shows a time for a timestamp it cannot read", () => {
    expect(compact(Number.NaN)).toBe("")
  })
})

describe("timestampMs", () => {
  it("reads a Date, an ISO string or a number, and rejects anything else", () => {
    const ms = Date.parse("2026-10-30T10:00:00Z")
    expect(timestampMs(new Date(ms))).toBe(ms)
    expect(timestampMs("2026-10-30T10:00:00Z")).toBe(ms)
    expect(timestampMs(ms)).toBe(ms)
    for (const bad of [undefined, null, "", "not a date", {}, new Date("x")])
      expect(timestampMs(bad)).toBeNull()
  })
})
