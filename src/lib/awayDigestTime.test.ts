import { describe, expect, it } from "vitest"
import { awayDigestAsOf } from "./awayDigestTime"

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
