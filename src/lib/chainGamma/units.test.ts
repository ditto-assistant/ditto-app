import { describe, expect, it } from "vitest"
import {
  formatCoinUnits,
  formatGammaUsd,
  minAmountOut,
  parseCoinUnits,
  parseUnitsString,
  spendAllowed,
} from "./units"

describe("chain gamma units", () => {
  it("parses decimal TAO into exact rao", () => {
    expect(parseCoinUnits("1")).toBe(1_000_000_000n)
    expect(parseCoinUnits("1.5")).toBe(1_500_000_000n)
    expect(parseCoinUnits("0.000000001")).toBe(1n)
    expect(parseCoinUnits(".25")).toBe(250_000_000n)
    expect(parseCoinUnits(" 2. ")).toBe(2_000_000_000n)
    // Past float precision: still exact.
    expect(parseCoinUnits("12345678.123456789")).toBe(12_345_678_123_456_789n)
  })

  it("refuses what is not a plain non-negative decimal", () => {
    for (const text of [
      "",
      "-1",
      "+1",
      "1e3",
      "1,5",
      "0.0000000001",
      "abc",
      "1.2.3",
      ".",
    ]) {
      expect(parseCoinUnits(text), text).toBeNull()
    }
  })

  it("reads backend unit strings", () => {
    expect(parseUnitsString("12500000000")).toBe(12_500_000_000n)
    expect(parseUnitsString("0")).toBe(0n)
    expect(parseUnitsString("12.5")).toBeNull()
    expect(parseUnitsString(undefined)).toBeNull()
  })

  it("formats units back to the shortest exact decimal", () => {
    expect(formatCoinUnits(1_500_000_000n)).toBe("1.5")
    expect(formatCoinUnits(2_000_000_000n)).toBe("2")
    expect(formatCoinUnits(1n)).toBe("0.000000001")
    expect(formatCoinUnits(0n)).toBe("0")
    expect(parseCoinUnits(formatCoinUnits(123_456_789_012n))).toBe(
      123_456_789_012n
    )
  })

  it("shows gamma as dollars, rounded down to the cent", () => {
    expect(formatGammaUsd(12_509_999_999n)).toBe("$12.50")
    expect(formatGammaUsd(300_000_000n)).toBe("$0.30")
    expect(formatGammaUsd(1_234_000_000_000n)).toBe("$1,234.00")
    expect(formatGammaUsd(9_999_999n)).toBe("$0.00")
  })

  it("sets min_amount_out to 95% of the quote, rounded down", () => {
    expect(minAmountOut(1_000_000_000n)).toBe(950_000_000n)
    expect(minAmountOut(19n)).toBe(18n)
    expect(minAmountOut(0n)).toBe(0n)
  })

  it("counts $DITTO (SN118 alpha) in the same 1e9 units", () => {
    expect(parseCoinUnits("12.5")).toBe(12_500_000_000n)
    // Max writes the exact position back into the field.
    const held = 123_456_789_012n
    expect(parseCoinUnits(formatCoinUnits(held))).toBe(held)
  })

  it("allows a spend of at least 0.1 gamma or the whole balance", () => {
    expect(spendAllowed(100_000_000n, 500_000_000n)).toBe(true)
    expect(spendAllowed(99_999_999n, 500_000_000n)).toBe(false)
    expect(spendAllowed(50_000_000n, 50_000_000n)).toBe(true)
    expect(spendAllowed(0n, 0n)).toBe(false)
    // An inconsistent read: more spendable than the deposit holds.
    expect(spendAllowed(200_000_000n, 100_000_000n)).toBe(false)
  })
})
