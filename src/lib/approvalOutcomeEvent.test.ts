import { describe, expect, it } from "vitest"
import {
  approvalOutcomeMarker,
  approvalOutcomeTone,
} from "./approvalOutcomeEvent"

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

  it("never leaves half an emoji at the cut", () => {
    // "Approved · " is 11 units; 147 more puts the emoji's high surrogate at
    // unit 158, the last one kept before the ellipsis.
    const prompt = `Approved · ${"x".repeat(147)}😀${"y".repeat(40)}`
    const marker = approvalOutcomeMarker(prompt, "approval_outcome")
    expect(marker).not.toBeNull()
    expect(marker!.length).toBeLessThanOrEqual(160)
    expect(marker).toMatch(/x…$/)
    expect(marker).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  })
})

describe("approvalOutcomeTone", () => {
  it("reads a declined, dismissed or failed decision as negative", () => {
    expect(approvalOutcomeTone("Declined · Delete Contact")).toBe("negative")
    expect(approvalOutcomeTone("Dismissed · Bug report")).toBe("negative")
    expect(approvalOutcomeTone("Approved, but it failed · Send Email")).toBe(
      "negative"
    )
  })

  it("reads approved, always allowed, applied, sent and saved as positive", () => {
    expect(approvalOutcomeTone("Approved · Get Calendar Events")).toBe(
      "positive"
    )
    expect(approvalOutcomeTone("Always allowed")).toBe("positive")
    expect(approvalOutcomeTone("Applied · Theme")).toBe("positive")
    expect(approvalOutcomeTone("Sent · FB-12")).toBe("positive")
    expect(approvalOutcomeTone("Saved · Chutes API key")).toBe("positive")
  })

  it("is neutral for a verb it does not know", () => {
    expect(approvalOutcomeTone("Decided · Something")).toBe("neutral")
  })
})
