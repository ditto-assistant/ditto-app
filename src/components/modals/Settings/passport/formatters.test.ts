import { describe, expect, it } from "vitest"
import { formatBytes, formatRelative } from "./formatters"

describe("formatBytes", () => {
  it("renders bytes below 1 KiB without a suffix", () => {
    expect(formatBytes(0)).toBe("0 B")
    expect(formatBytes(512)).toBe("512 B")
  })

  it("renders KB to one decimal", () => {
    expect(formatBytes(1024)).toBe("1.0 KB")
    expect(formatBytes(1536)).toBe("1.5 KB")
  })

  it("renders MB to one decimal", () => {
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB")
  })

  it("renders GB to two decimals", () => {
    expect(formatBytes(1024 * 1024 * 1024 * 2.5)).toBe("2.50 GB")
  })
})

describe("formatRelative", () => {
  it("returns empty string when no date is supplied", () => {
    expect(formatRelative(undefined)).toBe("")
    expect(formatRelative(null)).toBe("")
  })

  it("calls less than a minute 'just now'", () => {
    const now = new Date(Date.now() - 5_000)
    expect(formatRelative(now)).toBe("just now")
  })

  it("renders minute counts", () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60_000)
    expect(formatRelative(fiveMinAgo)).toMatch(/^5m ago$/)
  })

  it("renders hour counts up to 48h", () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000)
    expect(formatRelative(twoHoursAgo)).toMatch(/^2h ago$/)
  })

  it("falls back to an absolute date past 48h", () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60_000)
    expect(formatRelative(tenDaysAgo)).not.toMatch(/ago/)
  })
})
