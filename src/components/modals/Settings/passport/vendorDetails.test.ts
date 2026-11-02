import { describe, expect, it } from "vitest"
import { PassportVendorIDSchema } from "@/api/passport"
import { isVendorEnabled, VENDOR_DETAILS } from "./vendorDetails"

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
})
