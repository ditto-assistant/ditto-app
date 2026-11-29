import { describe, expect, it } from "vitest"
import { FAILURE_OUTPUT_FORMAT, FAILURE_WALLET_RESERVED } from "@/api/recipes"
import { runAgainFixes } from "./runPresentation"

describe("runAgainFixes", () => {
  it("recommends running again for output_format and wallet_funds_reserved failures", () => {
    expect(runAgainFixes({ code: FAILURE_OUTPUT_FORMAT })).toBe(true)
    expect(runAgainFixes({ code: FAILURE_WALLET_RESERVED })).toBe(true)
  })

  it("does not recommend running again for non-transient failures", () => {
    expect(runAgainFixes({ code: "org_spend_cap_exhausted" })).toBe(false)
    expect(runAgainFixes({ code: "" })).toBe(false)
  })
})
