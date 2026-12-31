import { describe, expect, it } from "vitest"
import { awayDigestAsOf, awayMoment, awaySpan } from "./awayDigestTime"

describe("awayDigestAsOf", () => {
  it("dates the snapshot in local time, always with the day", () => {
    const at = new Date(2026, 10, 22, 9, 5)
    const label = awayDigestAsOf(at.toISOString(), "en")
    expect(label).toContain("Nov 22")
    expect(label).toContain("9:05")
    expect(awayDigestAsOf(at.getTime(), "not a locale")).toContain("22")
  })

  it("shows nothing for a missing, unreadable or zero time", () => {
    for (const at of [undefined, null, "", "soon", "0001-01-01T00:00:00Z"])
      expect(awayDigestAsOf(at, "en")).toBe("")
  })
})

describe("awayMoment", () => {
  const now = new Date(2026, 11, 29, 14, 0)
  it("drops the date only for today", () => {
    expect(awayMoment(new Date(2026, 11, 29, 13, 52), "en-US", now)).toMatch(
      /^1:52\sPM$/
    )
    expect(awayMoment(new Date(2026, 11, 28, 13, 52), "en-US", now)).toMatch(
      /^Dec 28, 1:52\sPM$/
    )
    expect(awayMoment("", "en-US", now)).toBe("")
  })
})

describe("awaySpan", () => {
  const until = "2026-12-29T12:00:00Z"
  it.each([
    ["2026-12-29T11:20:00Z", { unit: "minutes", count: 40 }],
    ["2026-12-29T08:05:00Z", { unit: "hours", count: 4 }],
    ["2026-12-26T12:00:00Z", { unit: "days", count: 3 }],
    ["2026-12-29T12:00:00Z", undefined],
    ["", undefined],
  ])("reads %s", (since, expected) => {
    expect(awaySpan(since, until)).toEqual(expected)
  })
})
