import { describe, expect, it } from "vitest"
import { agentJobQueryMatchesScope } from "./useAgentJobs"

describe("agent jobs cache scope", () => {
  it("matches every status only for the exact account + canonical KG", () => {
    expect(
      agentJobQueryMatchesScope(
        ["agent-jobs", "all", "app_feedback_owner", "acting-member"],
        "acting-member",
        "app_feedback_owner"
      )
    ).toBe(true)
    expect(
      agentJobQueryMatchesScope(
        ["agent-jobs", "running", "app_feedback_owner", "acting-member"],
        "acting-member",
        "app_feedback_owner"
      )
    ).toBe(true)
    expect(
      agentJobQueryMatchesScope(
        ["agent-jobs", "all", "", "acting-member"],
        "acting-member",
        "app_feedback_owner"
      )
    ).toBe(false)
    expect(
      agentJobQueryMatchesScope(
        ["agent-jobs", "all", "app_feedback_owner", "owner-account"],
        "acting-member",
        "app_feedback_owner"
      )
    ).toBe(false)
  })
})
