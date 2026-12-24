import { describe, expect, it } from "vitest"
import {
  CREDITS_PER_USD,
  formatCredits,
  formatCreditsUSD,
  parseCreditsInput,
  PeerPriceSchema,
} from "@/lib/peerPrice"

describe("formatCreditsUSD", () => {
  it("uses 1e9 credits per dollar", () => {
    expect(CREDITS_PER_USD).toBe(1_000_000_000)
    expect(formatCreditsUSD(1_000_000_000)).toBe("$1.00")
  })

  it("keeps micro-dollar precision for small fees", () => {
    expect(formatCreditsUSD(1_000)).toBe("$0.000001")
    expect(formatCreditsUSD(1_000_000)).toBe("$0.001")
    expect(formatCreditsUSD(1_234_567)).toBe("$0.001235")
    expect(formatCreditsUSD(50_000_000)).toBe("$0.05")
  })

  it("shows at least cents and groups large amounts", () => {
    expect(formatCreditsUSD(2_500_000_000)).toBe("$2.50")
    expect(formatCreditsUSD(100_000_000_000)).toBe("$100.00")
    expect(formatCreditsUSD(1_234_000_000_000)).toBe("$1,234.00")
  })

  it("handles zero, dust and negatives", () => {
    expect(formatCreditsUSD(0)).toBe("$0.00")
    expect(formatCreditsUSD(999)).toBe("<$0.000001")
    expect(formatCreditsUSD(1)).toBe("<$0.000001")
    expect(formatCreditsUSD(-1_000_000)).toBe("-$0.001")
  })
})

describe("formatCredits", () => {
  it("groups thousands", () => {
    expect(formatCredits(0)).toBe("0")
    expect(formatCredits(1_000_000)).toBe("1,000,000")
    expect(formatCredits(100_000_000_000)).toBe("100,000,000,000")
  })
})

describe("parseCreditsInput", () => {
  const max = 100_000_000_000

  it("reads whole credits with grouping", () => {
    expect(parseCreditsInput("1000000", max)).toEqual({
      ok: true,
      credits: 1_000_000,
    })
    expect(parseCreditsInput(" 1,000,000 ", max)).toEqual({
      ok: true,
      credits: 1_000_000,
    })
    expect(parseCreditsInput("1_000 000", max)).toEqual({
      ok: true,
      credits: 1_000_000,
    })
  })

  it("requires explicit zero and rejects ambiguous grouping", () => {
    expect(parseCreditsInput("0", max)).toEqual({ ok: true, credits: 0 })
    for (const text of ["", "  ", ",", "0,10", "2 00", "1__000", "2,"]) {
      expect(parseCreditsInput(text, max)).toEqual({
        ok: false,
        reason: "invalid",
      })
    }
  })

  it("refuses fractions, signs and words", () => {
    for (const text of ["1.5", "-1", "+1", "1e6", "abc", "$1"]) {
      expect(parseCreditsInput(text, max), text).toEqual({
        ok: false,
        reason: "invalid",
      })
    }
  })

  it("refuses a fee above the maximum, at the boundary too", () => {
    expect(parseCreditsInput(String(max), max)).toEqual({
      ok: true,
      credits: max,
    })
    expect(parseCreditsInput(String(max + 1), max)).toEqual({
      ok: false,
      reason: "max",
    })
    expect(parseCreditsInput("9".repeat(20), max)).toEqual({
      ok: false,
      reason: "max",
    })
  })

  it("leaves the limit to the backend when none was sent", () => {
    expect(parseCreditsInput("123456789012", 0)).toEqual({
      ok: true,
      credits: 123_456_789_012,
    })
    // Too large to send exactly is not a number of credits, with no limit to
    // be over.
    expect(parseCreditsInput("9".repeat(20), 0)).toEqual({
      ok: false,
      reason: "invalid",
    })
  })
})

describe("PeerPriceSchema", () => {
  it("parses the contract's price object", () => {
    expect(
      PeerPriceSchema.parse({
        fee_credits: 1_000_000,
        fee_usd: "$0.001",
        fee_label: "1,000,000 credits (≈ $0.001)",
      })
    ).toEqual({
      fee_credits: 1_000_000,
      fee_usd: "$0.001",
      fee_label: "1,000,000 credits (≈ $0.001)",
    })
  })

  it("refuses negative or fractional credits", () => {
    const base = { fee_usd: "", fee_label: "" }
    expect(
      PeerPriceSchema.safeParse({ ...base, fee_credits: -1 }).success
    ).toBe(false)
    expect(
      PeerPriceSchema.safeParse({ ...base, fee_credits: 1.5 }).success
    ).toBe(false)
  })
})
