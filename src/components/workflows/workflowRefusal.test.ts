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

  it("reads a step whose name has parentheses of its own", () => {
    expect(
      readWorkflowRefusal(
        "step 2 (Collect (merged) pull requests): it opens web pages without asking (read_links) and holds your private data.",
        steps
      )
    ).toEqual({ kind: "webAndPrivate", step: 2, tools: ["read_links"] })
    expect(
      readWorkflowRefusal(
        "step 1 (Collect (merged) pull requests): this script calls read_links, which needs approval before it runs.",
        steps
      )
    ).toEqual({ kind: "needsApproval", step: 1, tools: ["read_links"] })
  })

  it("drops a step name that holds parentheses and a colon", () => {
    expect(
      readWorkflowRefusal(
        "step 1 (Merge (stale): recheck): the name is too long",
        steps
      )
    ).toEqual({ kind: "other", text: "Step 1: the name is too long" })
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

  it("reads web reading beside private data as that step's problem", () => {
    const raw =
      'step 2 (Write the digest): it opens web pages without asking (read_links, browser_open) and is handed what "Collect my notes" read from your private data. A web page could then trick it into sending that data out. Read the web in an earlier step, before your private data is read, or stop read_links running without asking on this step.'
    expect(readWorkflowRefusal(raw, steps)).toEqual({
      kind: "webAndPrivate",
      step: 2,
      tools: ["read_links", "browser_open"],
    })
    // A step the editor doesn't have: shown as written.
    expect(
      readWorkflowRefusal(raw.replace("step 2", "step 9"), steps).kind
    ).toBe("other")
  })
})
