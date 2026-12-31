import { describe, expect, it } from "vitest"
import { isSnoozed, snoozeChoices, snoozeTime } from "./awaySnooze"

const at = (day: number, hour: number) => new Date(2027, 0, day, hour, 30)
const morning = (day: number) => new Date(2027, 0, day, 9)

describe("snoozeChoices", () => {
  it.each([
    // January 1, 2027 is a Friday.
    ["Friday", 1, 2, 4],
    ["Sunday, when tomorrow is Monday", 3, 4, 11],
    ["Monday", 4, 5, 11],
  ])("offers a later morning on %s", (_, today, tomorrow, week) => {
    const now = at(today, 14)
    expect(snoozeChoices(now).map((c) => c.until)).toEqual([
      at(today, 17),
      morning(tomorrow),
      morning(week),
    ])
  })

  it("names the time, and the day when it matters", () => {
    expect(snoozeTime(morning(4), "en-US")).toMatch(/^Mon, Jan 4,? .*9:00\sAM$/)
    expect(snoozeTime(morning(4), "en-US", false)).toMatch(/^9:00\sAM$/)
  })
})

it("hides what is put off until its time, unless it was handled", () => {
  const now = Date.parse("2027-01-01T09:00:00Z")
  const later = { snoozedUntil: "2027-01-01T09:00:01Z" }
  expect(isSnoozed(later, now)).toBe(true)
  expect(isSnoozed(later, now + 1_000)).toBe(false)
  expect(isSnoozed({ ...later, state: "skipped" }, now)).toBe(false)
  expect(isSnoozed({}, now)).toBe(false)
  expect(isSnoozed({ snoozedUntil: "soon" }, now)).toBe(false)
})
