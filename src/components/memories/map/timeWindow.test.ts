import { describe, expect, it } from "vitest"
import {
  computeTimeDomain,
  countInWindow,
  isOutsideWindow,
  parseSpan,
  type TimeWindow,
} from "./timeWindow"

const ms = (iso: string) => Date.parse(iso)
const JAN = "2026-01-15T00:00:00Z"
const JUN = "2026-06-15T00:00:00Z"
const DEC = "2026-12-15T00:00:00Z"

describe("parseSpan", () => {
  it("parses both bounds", () => {
    expect(parseSpan(JAN, JUN)).toEqual([ms(JAN), ms(JUN)])
  })

  it("accepts epoch-ms numbers (the graph stores them pre-parsed)", () => {
    expect(parseSpan(ms(JAN), ms(JUN))).toEqual([ms(JAN), ms(JUN)])
  })

  it("collapses to a point when only one bound is present", () => {
    expect(parseSpan(JAN, undefined)).toEqual([ms(JAN), ms(JAN)])
    expect(parseSpan(undefined, JUN)).toEqual([ms(JUN), ms(JUN)])
  })

  it("returns null for an undated subject", () => {
    expect(parseSpan(undefined, undefined)).toBeNull()
    expect(parseSpan("not a date", undefined)).toBeNull()
  })

  it("un-inverts a swapped span rather than hiding the subject forever", () => {
    expect(parseSpan(JUN, JAN)).toEqual([ms(JAN), ms(JUN)])
  })
})

describe("isOutsideWindow", () => {
  const window: TimeWindow = [
    ms("2026-03-01T00:00:00Z"),
    ms("2026-09-01T00:00:00Z"),
  ]

  it("keeps a span fully inside the window", () => {
    expect(isOutsideWindow(parseSpan(JUN, JUN), window)).toBe(false)
  })

  it("hides a span entirely before or after the window", () => {
    expect(isOutsideWindow(parseSpan(JAN, JAN), window)).toBe(true)
    expect(isOutsideWindow(parseSpan(DEC, DEC), window)).toBe(true)
  })

  // The headline rule: overlap, not containment.
  it("keeps a span that merely overlaps the window", () => {
    expect(isOutsideWindow(parseSpan(JAN, JUN), window)).toBe(false)
    expect(isOutsideWindow(parseSpan(JUN, DEC), window)).toBe(false)
  })

  it("keeps a span that straddles the whole window", () => {
    expect(isOutsideWindow(parseSpan(JAN, DEC), window)).toBe(false)
  })

  it("treats the window bounds as inclusive", () => {
    expect(isOutsideWindow([window[1], window[1] + 1000], window)).toBe(false)
    expect(isOutsideWindow([window[0] - 1000, window[0]], window)).toBe(false)
    expect(isOutsideWindow([window[1] + 1, window[1] + 2], window)).toBe(true)
  })

  // Missing data is not evidence of absence.
  it("never hides an undated subject", () => {
    expect(isOutsideWindow(null, window)).toBe(false)
  })

  it("hides nothing when there is no window", () => {
    expect(isOutsideWindow(parseSpan(JAN, JAN), null)).toBe(false)
    expect(isOutsideWindow(null, null)).toBe(false)
  })
})

describe("computeTimeDomain", () => {
  it("spans the earliest and latest dated node", () => {
    expect(
      computeTimeDomain([
        { firstSeen: JUN, lastSeen: DEC },
        { firstSeen: JAN, lastSeen: JUN },
        { firstSeen: undefined, lastSeen: undefined },
      ])
    ).toEqual([ms(JAN), ms(DEC)])
  })

  it("returns null when nothing is dated, so the scrubber can hide", () => {
    expect(computeTimeDomain([{}, {}])).toBeNull()
    expect(computeTimeDomain([])).toBeNull()
  })

  it("pads a single-instant corpus to a usable range", () => {
    const domain = computeTimeDomain([{ firstSeen: JAN, lastSeen: JAN }])
    expect(domain).not.toBeNull()
    expect(domain![1] - domain![0]).toBe(86_400_000)
    expect(domain![0]).toBeLessThan(ms(JAN))
    expect(domain![1]).toBeGreaterThan(ms(JAN))
  })
})

describe("countInWindow", () => {
  const nodes = [
    { firstSeen: JAN, lastSeen: JAN }, // before
    { firstSeen: JUN, lastSeen: JUN }, // inside
    { firstSeen: JAN, lastSeen: DEC }, // straddles
    {}, // undated
  ]

  it("counts everything when unfiltered", () => {
    expect(countInWindow(nodes, null)).toBe(4)
  })

  it("counts overlap + undated, matching what the reducers draw", () => {
    const window: TimeWindow = [
      ms("2026-05-01T00:00:00Z"),
      ms("2026-07-01T00:00:00Z"),
    ]
    // inside + straddles + undated = 3; only the January point drops out.
    expect(countInWindow(nodes, window)).toBe(3)
  })

  it("still counts undated subjects when the window excludes everything else", () => {
    const window: TimeWindow = [
      ms("2030-01-01T00:00:00Z"),
      ms("2030-02-01T00:00:00Z"),
    ]
    expect(countInWindow(nodes, window)).toBe(1)
  })
})
