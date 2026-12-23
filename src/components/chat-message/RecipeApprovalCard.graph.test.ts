import { describe, expect, it } from "vitest"
import { parseRecipeApprovalProposal } from "./recipeApprovalCardProtocol"

/**
 * The in-chat proposal card used to declare its own reduced spec schema
 * (agentic|script steps, no edges). A graph proposal therefore failed safeParse
 * and the card rendered NOTHING — the raw tool JSON fell through into the
 * message. Worse, had it parsed, the missing `edges` would have been dropped and
 * Apply would have silently created a flattened, linear workflow.
 *
 * These tests pin both halves: a graph proposal must parse, and its edges and
 * control nodes must survive into the spec the Apply button POSTs.
 */

const graphProposal = {
  kind: "recipe_proposal",
  status: "awaiting_confirmation",
  spec: {
    name: "Research and verify",
    steps: [
      { key: "gather", name: "Gather", kind: "agentic", goal: "research" },
      { key: "check", name: "Enough?", kind: "router" },
      {
        key: "fan",
        name: "Per source",
        kind: "fanout",
        control: { sourceKey: "sources", subGoal: "read it", maxItems: 10 },
      },
      { key: "report", name: "Report", kind: "agentic", goal: "write up" },
    ],
    edges: [
      { from: "gather", to: "check", kind: "seq", ordinal: 0 },
      {
        from: "check",
        to: "fan",
        kind: "branch",
        ordinal: 0,
        guard: { key: "sources", op: "truthy" },
      },
      { from: "check", to: "report", kind: "branch", ordinal: 1 },
      { from: "fan", to: "check", kind: "loop_back", maxIterations: 2 },
    ],
    inputSchema: [{ name: "topic", type: "string", required: true }],
  },
  stepSummary: ["Gather (agentic): → Enough?"],
}

describe("parseRecipeApprovalProposal", () => {
  it("accepts a graph proposal with control nodes and typed edges", () => {
    const parsed = parseRecipeApprovalProposal(graphProposal)
    expect(parsed).not.toBeNull()
    expect(parsed!.spec.steps).toHaveLength(4)
    expect(parsed!.spec.steps[1].kind).toBe("router")
    expect(parsed!.spec.steps[2].control?.maxItems).toBe(10)
  })

  it("preserves edges so Apply cannot flatten the graph", () => {
    const parsed = parseRecipeApprovalProposal(graphProposal)
    expect(parsed!.spec.edges).toHaveLength(4)
    const loop = parsed!.spec.edges.find((e) => e.kind === "loop_back")
    expect(loop?.maxIterations).toBe(2)
    const guarded = parsed!.spec.edges.find((e) => e.to === "fan")
    expect(guarded?.guard?.key).toBe("sources")
  })

  it("preserves step keys, which are what edges reference", () => {
    const parsed = parseRecipeApprovalProposal(graphProposal)
    expect(parsed!.spec.steps.map((s) => s.key)).toEqual([
      "gather",
      "check",
      "fan",
      "report",
    ])
  })

  it("preserves the declared input signature", () => {
    const parsed = parseRecipeApprovalProposal(graphProposal)
    expect(parsed!.spec.inputSchema).toHaveLength(1)
    expect(parsed!.spec.inputSchema[0].required).toBe(true)
  })

  it("still accepts a plain linear proposal with no edges", () => {
    const parsed = parseRecipeApprovalProposal({
      kind: "recipe_proposal",
      status: "awaiting_confirmation",
      spec: {
        name: "Two step",
        steps: [
          { name: "One", kind: "agentic", goal: "a" },
          { name: "Two", kind: "script", script: "return 1" },
        ],
      },
      stepSummary: ["1. One (agentic)", "2. Two (script)"],
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.spec.edges).toEqual([])
  })

  it("rejects a payload that is not a recipe proposal", () => {
    expect(parseRecipeApprovalProposal({ kind: "something_else" })).toBeNull()
    expect(parseRecipeApprovalProposal("nope")).toBeNull()
  })
})
