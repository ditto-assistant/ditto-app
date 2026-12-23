import { describe, expect, test } from "vitest"
import { parseBrowserActionProposal } from "./browserActionApprovalCardProtocol"

describe("parseBrowserActionProposal", () => {
  test("accepts a backend-bound consequential action", () => {
    expect(
      parseBrowserActionProposal({
        kind: "browser_action_proposal",
        status: "awaiting_confirmation",
        confirmationToken: "single-use-token",
        action: "click",
        classification: "externally_consequential",
        dry_run: {
          action: "click",
          target: { element_id: "p1-e2", role: "button", name: "Post" },
          description: "Posts only after confirmation",
        },
      })
    ).not.toBeNull()
  })

  test("rejects proposals without a confirmation token", () => {
    expect(
      parseBrowserActionProposal({
        kind: "browser_action_proposal",
        status: "awaiting_confirmation",
        action: "click",
        classification: "externally_consequential",
        dry_run: { action: "click", target: {}, description: "" },
      })
    ).toBeNull()
  })
})
