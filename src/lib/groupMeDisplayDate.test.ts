import { describe, expect, it } from "vitest"
import {
  groupMeDisplayDate,
  groupMeDisplayEventDate,
  groupMeDisplayTimeZone,
} from "./groupMeDisplayDate"

describe("GroupMe dates", () => {
  it("shows a readable date and time without seconds", () => {
    expect(groupMeDisplayDate("2026-12-01T12:34:56Z", "UTC", "en-US")).toBe(
      "Dec 1, 2026, 12:34 PM"
    )
    expect(groupMeDisplayDate("not a date", "UTC", "en-US")).toBe("")
  })

  it.each([
    ["2026-11-01T00:00:00-04:00", "2026-11-02T00:00:00-05:00", "Nov 1, 2026"],
    ["2026-03-08T00:00:00-05:00", "2026-03-09T00:00:00-04:00", "Mar 8, 2026"],
    ["2026-11-01T00:00:00+14:00", "2026-11-02T00:00:00+14:00", "Nov 1, 2026"],
  ])(
    "keeps an all-day event on its local date",
    (startsAt, endsAt, expected) => {
      expect(
        groupMeDisplayEventDate(
          {
            startsAt,
            endsAt,
            isAllDay: true,
            timeZone: startsAt.endsWith("+14:00")
              ? "Pacific/Kiritimati"
              : "America/New_York",
          },
          "en-US"
        )
      ).toBe(expected)
    }
  )

  it("does not include the exclusive final day in an all-day range", () => {
    const text = groupMeDisplayEventDate(
      {
        startsAt: "2026-11-01T00:00:00-04:00",
        endsAt: "2026-11-04T00:00:00-05:00",
        isAllDay: true,
        timeZone: "America/New_York",
      },
      "en-US"
    )
    expect(text).toContain("Nov 1")
    expect(text).toContain("3, 2026")
    expect(text).not.toContain("4")
  })

  it("uses a human time zone name without exposing an IANA identifier", () => {
    expect(groupMeDisplayTimeZone("America/New_York", "", "en-US")).toBe(
      "Eastern Time"
    )
    expect(groupMeDisplayTimeZone("not/a-zone", "", "en-US")).toBe("")
    expect(
      groupMeDisplayEventDate({
        startsAt: "invalid",
        endsAt: "",
        isAllDay: false,
        timeZone: "UTC",
      })
    ).toBe("")
  })
})
