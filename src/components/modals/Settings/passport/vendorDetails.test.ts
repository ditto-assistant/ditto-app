import { describe, expect, it } from "vitest"
import { PassportVendorIDSchema } from "@/api/passport"
import { isVendorEnabled, orderVendors, VENDOR_DETAILS } from "./vendorDetails"

describe("vendorDetails", () => {
  // Derive from the schema so adding a vendor in one place forces the other to
  // keep up — the dropdown indexes VENDOR_DETAILS[selectedVendor()] directly,
  // so a server-advertised vendor missing an entry would crash the panel.
  it("has a detail entry for every vendor in the schema", () => {
    expect(Object.keys(VENDOR_DETAILS).sort()).toEqual(
      [...PassportVendorIDSchema.options].sort()
    )
  })

  it("enables every declared adapter", () => {
    for (const id of PassportVendorIDSchema.options) {
      expect(isVendorEnabled(id)).toBe(true)
    }
  })
  it("shows one Claude option for both export formats without changing other vendors", () => {
    const vendors = [
      { id: "claude_code" as const, label: "Claude Code (.jsonl)" },
      { id: "chatgpt" as const, label: "ChatGPT export (.zip)" },
      { id: "claude" as const, label: "Claude export (.zip)" },
    ]
    expect(orderVendors(vendors)).toEqual([
      { id: "chatgpt", label: "ChatGPT export (.zip)" },
      { id: "claude", label: "Claude / Claude Code" },
    ])
    expect(vendors).toHaveLength(3)
    expect(VENDOR_DETAILS.claude.accept.split(",")).toEqual(
      expect.arrayContaining([".json", "application/json", ".jsonl", ".zip"])
    )
    expect(VENDOR_DETAILS.claude.supportsFolder).toBe(true)
  })
})
