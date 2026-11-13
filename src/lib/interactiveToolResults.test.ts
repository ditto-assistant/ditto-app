import { describe, expect, it } from "vitest"
import { findStructuredOutputRecord } from "./structuredToolOutput"
import { isUnresolvedInteractiveResult } from "./interactiveToolResults"

describe("authoring result compatibility", () => {
  const proposal = {
    kind: "workflow_authoring_proposal",
    proposal: { kind: "recipe_proposal", status: "awaiting_confirmation" },
  }

  it("does not expose a legacy actionable card through transport unwrapping", () => {
    expect(
      findStructuredOutputRecord(
        { result: JSON.stringify(proposal) },
        (record) => record.kind === "recipe_proposal"
      )
    ).toBeNull()
  })

  it("tracks the nested authoritative lifecycle", () => {
    expect(isUnresolvedInteractiveResult(proposal)).toBe(true)
    expect(
      isUnresolvedInteractiveResult({
        ...proposal,
        proposal: { ...proposal.proposal, status: "superseded" },
      })
    ).toBe(false)
  })
})
