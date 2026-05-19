import { describe, expect, it } from "vitest"
import { isVendorEnabled, VENDOR_DETAILS } from "./vendorDetails"

describe("vendorDetails", () => {
  it("ships with all five Phase-1 adapters declared", () => {
    expect(Object.keys(VENDOR_DETAILS).sort()).toEqual([
      "chatgpt",
      "claude",
      "ditto",
      "gemini",
      "paste",
    ])
  })

  it("enables chatgpt, ditto, and paste", () => {
    expect(isVendorEnabled("chatgpt")).toBe(true)
    expect(isVendorEnabled("ditto")).toBe(true)
    expect(isVendorEnabled("paste")).toBe(true)
  })

  it("gates claude and gemini behind enabled=false until QA passes", () => {
    expect(isVendorEnabled("claude")).toBe(false)
    expect(isVendorEnabled("gemini")).toBe(false)
  })
})
