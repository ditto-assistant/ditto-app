import { describe, expect, it } from "vitest"
import { readWorkflowRefusal } from "./workflowRefusal"

const steps = [
  { name: "Collect merged pull requests", outputKey: "merged" },
  { name: "Write the digest", outputKey: "digest" },
]

describe("readWorkflowRefusal", () => {
  it("reads a refusal about approvals as the step and the tools to allow", () => {
    expect(
      readWorkflowRefusal(
        "step 1 (Collect merged pull requests): this script calls read_links, create_image, which needs approval before it runs. A script cannot pause to ask…",
        steps
      )
    ).toEqual({
      kind: "needsApproval",
      step: 1,
      tools: ["read_links", "create_image"],
    })
  })

  it("does not point at a step the editor doesn't have", () => {
    expect(
      readWorkflowRefusal(
        "step 7 (Gone): this script calls read_links, which needs approval before it runs.",
        steps
      ).kind
    ).toBe("other")
  })

  it("capitalises anything else and names steps by number", () => {
    expect(
      readWorkflowRefusal(
        'step 2 (Write the digest): reads "merged", which step 3 never writes',
        steps
      )
    ).toEqual({
      kind: "other",
      text: "Step 2: reads Step 1, which Step 3 never writes",
    })
  })
})
