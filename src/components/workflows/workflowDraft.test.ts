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

  it("opens the graph editor for edges or control nodes", () => {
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
  })

  it("keeps a step with a condition in the simple editor, condition intact", () => {
    // A watch delivers only when there is something to tell: still a
    // straight list, and the condition must survive into the save.
    const condition = {
      key: "a",
      op: "truthy" as const,
      value: "",
      otherwise: "skip" as const,
    }
    const draft = synthesisToWorkflowDraft(
      synthesis({
        steps: [
          { name: "A", key: "a", kind: "agentic", goal: "Do A" },
          { name: "B", key: "b", kind: "agentic", goal: "Do B", condition },
        ],
      }),
      "New workflow"
    )
    expect(draft.needsGraph).toBe(false)
    expect(draft.steps[1].condition).toEqual(condition)
    expect(simpleStepsToSpec(draft.steps as never)[1].condition).toEqual(
      condition
    )
  })

  it("keeps a linear draft with inputs in the simple editor, inputs intact", () => {
    // What "Save as workflow" usually produces: the chat's per-run values
    // become inputs with the values it used as their defaults.
    const inputSchema = [
      {
        name: "repo",
        type: "string",
        required: true,
        default: "ditto-app",
        description: "Which repository",
      },
      { name: "labels", type: "array", default: ["bug", "p1"] },
    ]
    const d = synthesisToWorkflowDraft(
      synthesis({
        steps: [
          {
            name: "Find",
            key: "a",
            kind: "script",
            script: "return context.inputs.repo",
            outputKey: "prs",
          },
          { name: "Sum up", key: "b", kind: "agentic", goal: "Summarize prs" },
        ],
        inputSchema,
      }),
      "New workflow"
    )
    expect(d.needsGraph).toBe(false)
    expect(d.steps).toHaveLength(2)
    expect(d.spec.inputSchema).toEqual([
      inputSchema[0],
      { ...inputSchema[1], required: false, description: "" },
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
    // A step's pre-authorized tools survive into the editor, which shows them
    // above Create (consent) instead of letting save fail without them.
    expect(d.spec.steps[1].autoApproveTools).toEqual(["send_email"])
    expect(d.spec.steps[0].autoApproveTools).toEqual([])
    expect(d.steps[1].autoApproveTools).toEqual(["send_email"])
  })
})

describe("a draft step that finishes with suggested next steps", () => {
  // As the backend returns a spec: the goal as written, the flag, no schema.
  const authored = (suggestNextSteps?: boolean) =>
    synthesisToWorkflowDraft(
      synthesis({
        name: "Pricing comparison",
        steps: [
          {
            name: "Research and compare pricing",
            kind: "agentic",
            goal: "Compare what each service charges.",
            outputKey: "pricing",
            ...(suggestNextSteps === undefined ? {} : { suggestNextSteps }),
          },
          { name: "Format", kind: "script", script: "return context.pricing" },
        ],
      }),
      "New workflow"
    )

  it("says so on both the graph spec and the simple steps, goal untouched", () => {
    const d = authored(true)
    expect(d.spec.steps[0]).toMatchObject({
      goal: "Compare what each service charges.",
      suggestNextSteps: true,
    })
    expect(d.spec.steps[0].outputSchema).toBeUndefined()
    expect(d.steps[0].suggestNextSteps).toBe(true)
    const [saved] = simpleStepsToSpec(
      d.steps.map((s) => ({ ...s, goal: s.goal ?? "", script: s.script ?? "" }))
    )
    expect(saved).toMatchObject({
      goal: "Compare what each service charges.",
      suggestNextSteps: true,
    })
  })

  it("says false when the draft turned them off", () => {
    const d = authored(false)
    expect(d.spec.steps[0].suggestNextSteps).toBe(false)
    expect(d.steps[0].suggestNextSteps).toBe(false)
  })

  it("leaves it out when the draft never said, and never puts it on a code step", () => {
    const d = authored()
    expect(d.spec.steps[0].suggestNextSteps).toBeUndefined()
    expect(d.spec.steps[1].suggestNextSteps).toBeUndefined()
    expect(d.steps[1].suggestNextSteps).toBeUndefined()
  })
})
