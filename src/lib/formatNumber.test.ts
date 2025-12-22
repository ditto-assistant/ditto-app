import { describe, expect, it } from "bun:test"
import { formatLargeNumber } from "./formatNumber"

describe("formatLargeNumber", () => {
  describe("small numbers (< 1000)", () => {
    it("returns the number as-is for single digits", () => {
      expect(formatLargeNumber(0)).toBe("0")
      expect(formatLargeNumber(1)).toBe("1")
      expect(formatLargeNumber(9)).toBe("9")
    })

    it("returns the number as-is for double/triple digits", () => {
      expect(formatLargeNumber(42)).toBe("42")
      expect(formatLargeNumber(100)).toBe("100")
      expect(formatLargeNumber(999)).toBe("999")
    })
  })

  describe("thousands (K)", () => {
    it("formats 1000 as 1.00K", () => {
      expect(formatLargeNumber(1000)).toBe("1.00K")
    })

    it("formats mid-range thousands correctly", () => {
      expect(formatLargeNumber(1500)).toBe("1.50K")
      expect(formatLargeNumber(12345)).toBe("12.35K")
      expect(formatLargeNumber(999999)).toBe("1000.00K")
    })
  })

  describe("millions (M)", () => {
    it("formats 1 million correctly", () => {
      expect(formatLargeNumber(1_000_000)).toBe("1.00M")
    })

    it("formats mid-range millions correctly", () => {
      expect(formatLargeNumber(2_500_000)).toBe("2.50M")
      expect(formatLargeNumber(123_456_789)).toBe("123.46M")
    })
  })

  describe("billions (B)", () => {
    it("formats 1 billion correctly", () => {
      expect(formatLargeNumber(1_000_000_000)).toBe("1.00B")
    })

    it("formats mid-range billions correctly", () => {
      expect(formatLargeNumber(7_800_000_000)).toBe("7.80B")
    })
  })

  describe("trillions (T)", () => {
    it("formats 1 trillion correctly", () => {
      expect(formatLargeNumber(1_000_000_000_000)).toBe("1.00T")
    })
  })

  describe("quadrillions (Q)", () => {
    it("formats 1 quadrillion correctly", () => {
      expect(formatLargeNumber(1_000_000_000_000_000)).toBe("1.00Q")
    })

    it("handles numbers beyond quadrillions by staying at Q", () => {
      // Numbers beyond Q should still use Q suffix
      expect(formatLargeNumber(1_000_000_000_000_000_000)).toBe("1000.00Q")
    })
  })

  describe("negative numbers", () => {
    it("handles negative small numbers", () => {
      expect(formatLargeNumber(-1)).toBe("-1")
      expect(formatLargeNumber(-42)).toBe("-42")
      expect(formatLargeNumber(-999)).toBe("-999")
    })

    it("handles negative large numbers", () => {
      expect(formatLargeNumber(-1000)).toBe("-1.00K")
      expect(formatLargeNumber(-1_000_000)).toBe("-1.00M")
      expect(formatLargeNumber(-1_000_000_000)).toBe("-1.00B")
    })
  })

  describe("rounding behavior", () => {
    it("rounds to two decimal places", () => {
      expect(formatLargeNumber(1234)).toBe("1.23K")
      expect(formatLargeNumber(1235)).toBe("1.24K") // rounds up
      expect(formatLargeNumber(1994)).toBe("1.99K")
      expect(formatLargeNumber(1995)).toBe("2.00K") // rounds up
    })
  })
})
