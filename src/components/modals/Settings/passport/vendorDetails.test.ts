import { describe, expect, it } from "vitest"
import { isVendorEnabled, VENDOR_DETAILS } from "./vendorDetails"

describe("vendorDetails", () => {
  it("ships with all declared adapters", () => {
    expect(Object.keys(VENDOR_DETAILS).sort()).toEqual([
      "chatgpt",
      "claude",
      "ditto",
      "gemini",
      "markdown",
      "paste",
    ])
  })

  it("enables every declared adapter", () => {
    expect(isVendorEnabled("chatgpt")).toBe(true)
    expect(isVendorEnabled("ditto")).toBe(true)
    expect(isVendorEnabled("paste")).toBe(true)
    expect(isVendorEnabled("claude")).toBe(true)
    expect(isVendorEnabled("gemini")).toBe(true)
    expect(isVendorEnabled("markdown")).toBe(true)
  })
})
