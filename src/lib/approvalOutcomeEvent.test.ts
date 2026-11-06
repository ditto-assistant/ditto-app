import { describe, expect, it } from "vitest"
import { approvalOutcomeMarker } from "./approvalOutcomeEvent"

describe("approvalOutcomeMarker", () => {
  it("draws the marker line of an approval outcome turn", () => {
    expect(
      approvalOutcomeMarker(
        'Approved · Get Calendar Events\n{"kind":"tool"}',
        "approval_outcome"
      )
    ).toBe("Approved · Get Calendar Events")
  })

  it("never applies to a typed message, whatever it says", () => {
    expect(approvalOutcomeMarker("Approved · Send Email")).toBeNull()
    expect(approvalOutcomeMarker("Approved · Send Email", "mcp")).toBeNull()
  })

  it("bounds a long marker", () => {
    const marker = approvalOutcomeMarker(
      `Approved · ${"x".repeat(400)}`,
      "approval_outcome"
    )
    expect(marker?.length).toBe(160)
  })
})
