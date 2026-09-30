import { describe, expect, it } from "vitest"
import { RecipeSynthesisSchema } from "@/api/recipes"
import { simpleStepsToSpec } from "./simpleStepSpec"
import { synthesisToWorkflowDraft } from "./workflowDraft"

const synthesis = (raw: Record<string, unknown>) =>
  RecipeSynthesisSchema.parse({ issues: null, ...raw })

describe("synthesisToWorkflowDraft", () => {
  it("fills the simple step list for a linear draft, keeping what later steps read", () => {
    const answer = {
      type: "object",
      properties: { headlines: { type: "array" } },
    }
    const d = synthesisToWorkflowDraft(
      synthesis({
        name: "Morning news",
        steps: [
          {
            name: "Find",
            kind: "agentic",
            goal: "Find today's headlines",
            outputKey: "news",
            allowedTools: ["search_web"],
            outputSchema: answer,
            suggestNextSteps: true,
            onError: "continue",
          },
          {
            name: "Format",
            kind: "script",
            script: "return context.items",
            outputKey: "digest",
            inputMapping: { items: "news" },
          },
        ],
      }),
      "New workflow"
    )
    expect(d.needsGraph).toBe(false)
    expect(d.name).toBe("Morning news")
    expect(d.steps).toMatchObject([
      {
        type: "agentic",
        goal: "Find today's headlines",
        name: "Find",
        outputKey: "news",
        allowedTools: ["search_web"],
        outputSchema: answer,
        suggestNextSteps: true,
        onError: "continue",
      },
      {
        type: "script",
        script: "return context.items",
        outputKey: "digest",
        inputMapping: { items: "news" },
      },
    ])

    // And they survive the simple editor's save: a drafted AI step keeps the
    // answer shape it promised (this was dropped on the linear branch).
    const [find, format] = simpleStepsToSpec(
      d.steps.map((s) => ({ ...s, goal: s.goal ?? "", script: s.script ?? "" }))
    )
    expect(find).toMatchObject({
      outputKey: "news",
      outputSchema: answer,
      suggestNextSteps: true,
      onError: "continue",
    })
    expect(format).toMatchObject({
      outputKey: "digest",
      inputMapping: { items: "news" },
      onError: "stop",
    })
    expect(format.outputSchema).toBeUndefined()
  })

  it("opens the graph editor for edges, control nodes, or declared inputs", () => {
    const step = { name: "A", key: "a", kind: "agentic", goal: "Do A" }
    expect(
      synthesisToWorkflowDraft(
        synthesis({
          steps: [step, { ...step, key: "b" }],
          edges: [{ from: "a", to: "b", kind: "parallel" }],
        }),
        "New workflow"
      ).needsGraph
    ).toBe(true)
    expect(
      synthesisToWorkflowDraft(
        synthesis({
          steps: [{ name: "Each", key: "f", kind: "fanout" }],
        }),
        "New workflow"
      ).needsGraph
    ).toBe(true)
    // The simple list has no inputs, so "things that change each time" would
    // be lost there.
    const withInputs = synthesisToWorkflowDraft(
      synthesis({
        steps: [step],
        inputSchema: [{ name: "repo", type: "string", default: "ditto-app" }],
      }),
      "New workflow"
    )
    expect(withInputs.needsGraph).toBe(true)
    expect(withInputs.spec.inputSchema).toMatchObject([
      { name: "repo", default: "ditto-app" },
    ])
  })

  it("builds the full graph spec, falling back to the given name", () => {
    const d = synthesisToWorkflowDraft(
      synthesis({
        name: "  ",
        description: "Checks PRs",
        steps: [
          {
            name: "Route",
            key: "r",
            kind: "router",
            condition: { key: "x", op: "equals", value: "y" },
          },
          {
            name: "Ask",
            key: "q",
            kind: "agentic",
            goal: "Ask",
            autoApproveTools: ["send_email"],
            outputSchema: { type: "object" },
          },
        ],
        edges: [
          {
            from: "r",
            to: "q",
            kind: "branch",
            guard: { key: "x", op: "equals", value: "y" },
          },
        ],
      }),
      "New workflow"
    )
    expect(d.name).toBe("New workflow")
    expect(d.spec).toMatchObject({
      name: "New workflow",
      description: "Checks PRs",
      status: "draft",
      steps: [
        { key: "r", kind: "router", condition: { key: "x" } },
        { key: "q", kind: "agentic", outputSchema: { type: "object" } },
      ],
      edges: [{ from: "r", to: "q", kind: "branch", guard: { key: "x" } }],
    })
    // Pre-authorizing a gated tool needs consent the editor does not ask for.
    expect(d.spec.steps[1].autoApproveTools).toBeUndefined()
  })
})
