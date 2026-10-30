import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import catalog from "@/simulator/fixtures/workflowTemplates.json"
import { WorkflowTemplatesResponseSchema } from "@/api/workflowTemplates"
import { parseInput } from "./RecipeApprovalCard"

const offers = WorkflowTemplatesResponseSchema.parse(catalog)

vi.mock("@/hooks/useWorkflowTemplates", () => ({
  useWorkflowTemplates: () => ({ isSuccess: true, data: offers }),
}))
// The inline card and the connect button have their own tests; here only the
// picker's behaviour matters.
vi.mock("./RecipeApprovalCard", async (orig) => ({
  ...(await orig<typeof import("./RecipeApprovalCard")>()),
  RecipeApprovalCard: (p: {
    proposal: { spec: { name: string }; templateId?: string }
    idempotencyKey?: string
    recordToChat?: boolean
  }) => (
    <div data-testid="approval">
      {p.proposal.spec.name}|{p.proposal.templateId}|{p.idempotencyKey}|
      {String(p.recordToChat)}
    </div>
  ),
}))
vi.mock("@/components/workflows/ConnectAppButton", () => ({
  ConnectAppButton: (p: { requirement: { app: string } }) => (
    <button type="button">Connect {p.requirement.app}</button>
  ),
}))

import { WorkflowTemplateListCard } from "./WorkflowTemplateListCard"

const summary = (id: string) => {
  const o = offers.templates.find((t) => t.id === id)!
  return {
    id: o.id,
    label: o.label,
    description: o.description,
    category: o.category,
    apps: o.apps,
    steps: o.spec.steps.length,
    ready: o.ready,
    missing: o.missing,
  }
}

describe("WorkflowTemplateListCard", () => {
  it("opens the picked template in place, without a model round trip", () => {
    render(() => (
      <WorkflowTemplateListCard
        toolCallId="tc1"
        list={{
          kind: "workflow_template_list",
          templates: [summary("morning-brief"), summary("weekly-review")],
          total: 2,
        }}
      />
    ))
    fireEvent.click(screen.getAllByRole("button", { name: /Set up/ })[0])
    flush()
    // Its own idempotency key under the tool call, and no chat-card row to
    // record on — it isn't a tool result itself.
    expect(screen.getByTestId("approval").textContent).toBe(
      "Morning brief|morning-brief|tc1:morning-brief|false"
    )
  })

  it("offers Connect for a template that needs an app", () => {
    render(() => (
      <WorkflowTemplateListCard
        list={{
          kind: "workflow_template_list",
          templates: [summary("inbox-triage-with-reply-drafts")],
          total: 1,
        }}
      />
    ))
    expect(screen.getByRole("button", { name: "Connect Gmail" })).toBeTruthy()
  })
})

describe("parseInput", () => {
  const p = (type: "string" | "number" | "boolean" | "array" | "object") => ({
    name: "x",
    type,
    required: false,
    description: "",
  })
  it("reads a field as its input type", () => {
    expect(parseInput(p("array"), "#general, product ,")).toEqual([
      "general",
      "product",
    ])
    expect(parseInput(p("array"), '["a","b"]')).toEqual(["a", "b"])
    expect(parseInput(p("number"), "25")).toBe(25)
    expect(parseInput(p("number"), "lots")).toBeUndefined()
    expect(parseInput(p("boolean"), "yes")).toBe(true)
    expect(parseInput(p("string"), "  ")).toBeUndefined()
  })
})
