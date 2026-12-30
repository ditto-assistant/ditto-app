/// <reference lib="dom" />
import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createRecipe: vi.fn(),
  updateRecipe: vi.fn(),
  mobile: false,
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.mobile,
}))
vi.mock("@/hooks/useWorkflowTemplates", () => ({
  useWorkflowTemplates: () => ({
    isSuccess: true,
    data: { templates: [], categories: [] },
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeTools: () => ({
    data: { tools: [], defaultModel: "" },
    isLoading: false,
    isError: false,
  }),
}))
vi.mock("@/hooks/useModelsSync", () => ({
  useModelsSync: () => ({ allModels: () => [] }),
}))
vi.mock("@/api/recipes", async (orig) => {
  const actual = await orig<typeof import("@/api/recipes")>()
  return {
    ...actual,
    createRecipe: (...a: unknown[]) => mocks.createRecipe(...a),
    updateRecipe: (...a: unknown[]) => mocks.updateRecipe(...a),
    synthesizeRecipe: vi.fn(),
  }
})
vi.mock("@/components/automations/CodeModeEditor", () => ({
  CodeModeEditor: () => null,
}))
vi.mock("@/components/automations/CodeModeValidator", () => ({
  CodeModeValidator: () => null,
}))
vi.mock("@/components/automations/ToolAccessMatrix", () => ({
  ToolAccessMatrix: () => null,
}))
vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: () => null,
  priceLabel: () => "",
}))

import { toast } from "@/lib/toast"
import { computeParallelRewire } from "./recipeParallel"
import {
  listSetsOrder,
  RecipeForm,
  type RecipeFormHandle,
  restitchEdgesAfterRemoval,
  restoreEdgesAfterUndo,
  validateRecipeGraph,
} from "./RecipeForm"
import catalog from "@/simulator/fixtures/workflowTemplates.json"
import { WorkflowTemplatesResponseSchema } from "@/api/workflowTemplates"
import type { Recipe, RecipeWriteSpec } from "@/api/recipes"
import type { JSX } from "@solidjs/web"
import { recipeToWriteSpec } from "@/components/workflows/workflowEditSeed"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

it("uses the shared drawer for mobile step and connection inspectors", async () => {
  mocks.mobile = true
  let handle!: RecipeFormHandle
  const view = render(
    withQuery(() => (
      <RecipeForm
        embedded
        onDone={() => {}}
        onReady={(value) => {
          handle = value
        }}
        initialSpec={{
          name: "Mobile workflow",
          steps: [
            {
              key: "first",
              name: "First",
              kind: "agentic",
              goal: "First goal",
            },
            {
              key: "second",
              name: "Second",
              kind: "agentic",
              goal: "Second goal",
            },
          ],
          edges: [{ from: "first", to: "second", kind: "seq" }],
        }}
      />
    ))
  )
  try {
    const step = await screen.findByRole("dialog", {
      name: "Step settings: First",
    })
    expect(step.closest("#v2-top-drawer-root")).not.toBeNull()
    fireEvent.input(within(step).getByLabelText("Goal"), {
      target: { value: "Updated mobile draft" },
    })
    flush()
    expect(handle.spec().steps[0].goal).toBe("Updated mobile draft")
    fireEvent.click(within(step).getByLabelText("Close editor"))
    flush()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    fireEvent.click(
      screen.getByRole("button", {
        name: /Edit .* connection from First to Second/,
      })
    )
    flush()
    const connection = await screen.findByRole("dialog", {
      name: "Connection settings: 1. First to 2. Second",
    })
    expect(connection.closest("#v2-top-drawer-root")).not.toBeNull()
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    fireEvent.keyDown(connection, { key: "Escape" })
    flush()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(handle.spec().steps[0].goal).toBe("Updated mobile draft")
  } finally {
    view.unmount()
    mocks.mobile = false
  }
})

// A full EdgeForm for the pure re-stitch tests.
const edge = (from: string, to: string, kind = "seq") => ({
  from,
  to,
  kind: kind as "seq" | "branch" | "loop_back" | "parallel",
  guard: {
    enabled: false,
    key: "",
    op: "equals" as const,
    value: "",
    otherwise: "skip" as const,
  },
  maxIterations: kind === "loop_back" ? 1 : 0,
})

describe("restitchEdgesAfterRemoval (finding #1)", () => {
  it("prunes a deleted step's edges and re-links a→c when b is removed", () => {
    const edges = [edge("a", "b"), edge("b", "c")]
    const next = restitchEdgesAfterRemoval(edges, "b")
    // No edge references the deleted node...
    expect(next.some((e) => e.from === "b" || e.to === "b")).toBe(false)
    // ...and the chain stays connected a→c.
    expect(next.some((e) => e.from === "a" && e.to === "c")).toBe(true)
  })

  it("does not create a duplicate or self edge", () => {
    // a→b, b→c, a→c already exists — removing b must NOT add a second a→c.
    const edges = [edge("a", "b"), edge("b", "c"), edge("a", "c")]
    const next = restitchEdgesAfterRemoval(edges, "b")
    expect(next.filter((e) => e.from === "a" && e.to === "c").length).toBe(1)
  })

  it("re-links every predecessor to every successor (fan-in/out)", () => {
    // a→c, b→c, c→d, c→e — removing c bridges {a,b} → {d,e}.
    const edges = [
      edge("a", "c"),
      edge("b", "c"),
      edge("c", "d"),
      edge("c", "e"),
    ]
    const next = restitchEdgesAfterRemoval(edges, "c")
    for (const p of ["a", "b"])
      for (const s of ["d", "e"])
        expect(next.some((e) => e.from === p && e.to === s)).toBe(true)
  })
})

describe("validateRecipeGraph (finding #5)", () => {
  it("passes a simple linear recipe", () => {
    expect(
      validateRecipeGraph(
        [
          { key: "a", name: "A", kind: "agentic", outputKey: "x" },
          { key: "b", name: "B", kind: "script", outputKey: "y" },
        ],
        []
      )
    ).toBeNull()
  })

  it("catches a disconnected/orphaned node", () => {
    const err = validateRecipeGraph(
      [
        { key: "a", name: "Start", kind: "agentic" },
        { key: "b", name: "Middle", kind: "agentic" },
        { key: "c", name: "Orphan", kind: "agentic" },
      ],
      [{ from: "a", to: "b", kind: "seq" }]
    )
    expect(err).not.toBeNull()
    expect(err!.message).toMatch(/unreachable/i)
    expect(err!.nodeKey).toBe("c")
  })

  it("catches a fanout missing maxItems", () => {
    const err = validateRecipeGraph(
      [
        {
          key: "f",
          name: "Fan",
          kind: "fanout",
          outputKey: "out",
          control: { sourceKey: "items", subGoal: "do it" },
        },
      ],
      []
    )
    expect(err).not.toBeNull()
    expect(err!.message).toMatch(/max items/i)
    expect(err!.nodeKey).toBe("f")
  })

  it("catches two parallel nodes writing the same output key", () => {
    const err = validateRecipeGraph(
      [
        { key: "p", name: "Plan", kind: "script", outputKey: "plan" },
        { key: "x", name: "X", kind: "agentic", outputKey: "dup" },
        { key: "y", name: "Y", kind: "agentic", outputKey: "dup" },
        { key: "j", name: "Join", kind: "script" },
      ],
      [
        { from: "p", to: "x", kind: "parallel" },
        { from: "p", to: "y", kind: "parallel" },
        { from: "x", to: "j", kind: "seq" },
        { from: "y", to: "j", kind: "seq" },
      ]
    )
    expect(err).not.toBeNull()
    expect(err!.message).toMatch(/both write/i)
  })

  it("says which step needs one after it when a loop has no exit", () => {
    const steps = [
      { key: "a", name: "Draft", kind: "agentic" as const },
      { key: "b", name: "Review", kind: "agentic" as const },
      { key: "c", name: "Send", kind: "agentic" as const },
    ]
    const edges = [
      { from: "a", to: "b", kind: "seq" as const },
      { from: "b", to: "a", kind: "loop_back" as const, maxIterations: 3 },
    ]
    const err = validateRecipeGraph(steps.slice(0, 2), edges)
    expect(err?.nodeKey).toBe("b")
    expect(err?.message).toBe(
      "This workflow has no step to end on. Add a step after “Review” to run when the loop is over."
    )
    expect(
      validateRecipeGraph(steps, [
        ...edges,
        { from: "b", to: "c", kind: "seq" as const },
      ])
    ).toBeNull()
  })

  it("rejects a router with a loop_back out-edge", () => {
    const err = validateRecipeGraph(
      [
        { key: "r", name: "Route", kind: "router" },
        { key: "a", name: "A", kind: "agentic", outputKey: "a" },
      ],
      [
        { from: "r", to: "a", kind: "seq" },
        {
          from: "r",
          to: "a",
          kind: "loop_back",
          maxIterations: 3,
          guard: { key: "a", op: "exists", value: "", otherwise: "skip" },
        },
      ]
    )
    expect(err).not.toBeNull()
    expect(err!.message).toMatch(/loop-back/i)
  })

  it("rejects a guarded edge out of a non-router node", () => {
    const err = validateRecipeGraph(
      [
        { key: "a", name: "A", kind: "agentic", outputKey: "a" },
        { key: "b", name: "B", kind: "agentic", outputKey: "b" },
      ],
      [
        {
          from: "a",
          to: "b",
          kind: "branch",
          guard: { key: "a", op: "exists", value: "", otherwise: "skip" },
        },
      ]
    )
    expect(err).not.toBeNull()
    expect(err!.message).toMatch(/can't choose between paths by itself/i)
  })
})

// The backend template catalog (exported into the simulator fixture) must pass
// the client's graph validation too, or a template opens in an editor that
// refuses to save it.
describe("catalog templates pass client graph validation (finding #10)", () => {
  for (const t of WorkflowTemplatesResponseSchema.parse(catalog).templates) {
    it(`"${t.label}" is a valid graph`, () => {
      const err = validateRecipeGraph(
        t.spec.steps as RecipeWriteSpec["steps"],
        t.spec.edges as RecipeWriteSpec["edges"]
      )
      expect(err, err?.message).toBeNull()
    })
  }
})

describe("RecipeForm inspector (finding #4)", () => {
  beforeEach(() => {
    mocks.createRecipe.mockReset()
    mocks.updateRecipe.mockReset()
    mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
    mocks.updateRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
  })

  it("closes on the X and stays closed (no auto-reselect)", async () => {
    const spec: RecipeWriteSpec = {
      name: "R",
      steps: [{ name: "Only step", kind: "agentic", goal: "do a thing" }],
    }
    render(withQuery(() => <RecipeForm onDone={() => {}} initialSpec={spec} />))

    // The inspector auto-opens on mount, so its Close button is present.
    expect(screen.getByLabelText("Close editor")).toBeTruthy()
    fireEvent.click(screen.getByLabelText("Close editor"))
    flush()
    await sleep(50)
    // It must stay closed — the old effect re-selected keys[0] on every null.
    expect(screen.queryByLabelText("Close editor")).toBeNull()
  })
})

describe("RecipeForm fanout defaults (finding #6)", () => {
  beforeEach(() => {
    mocks.createRecipe.mockReset()
    mocks.updateRecipe.mockReset()
    mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
    mocks.updateRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
  })

  it("seeds control {maxItems:20, concurrency:4} when a step becomes fanout", async () => {
    const spec: RecipeWriteSpec = {
      name: "R",
      steps: [{ name: "Step", kind: "agentic", goal: "do it" }],
    }
    render(withQuery(() => <RecipeForm onDone={() => {}} initialSpec={spec} />))

    // Switch the open step's kind to fanout via the inspector Type select.
    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "fanout" },
    })
    flush()
    await sleep(1000) // past the autosave debounce

    expect(mocks.createRecipe).toHaveBeenCalled()
    const saved = mocks.createRecipe.mock.calls.at(-1)![1] as RecipeWriteSpec
    expect(saved.steps[0].control?.maxItems).toBe(20)
    expect(saved.steps[0].control?.concurrency).toBe(4)
  })
})

describe("RecipeForm keeps suggested next steps through the graph editor", () => {
  // The graph editor has no control for it: what was loaded is what is sent,
  // said out loud, so a save never drops it or turns it on by accident.
  const mount = (spec: RecipeWriteSpec) => {
    let handle: RecipeFormHandle | undefined
    render(
      withQuery(() => (
        <RecipeForm
          embedded
          initialSpec={spec}
          onReady={(h) => (handle = h)}
          onDone={() => {}}
        />
      ))
    )
    return handle!
  }
  const spec: RecipeWriteSpec = {
    name: "Pricing comparison",
    steps: [
      {
        id: "s1",
        key: "s1",
        name: "Research and compare pricing",
        kind: "agentic",
        goal: "Compare what each service charges.",
        suggestNextSteps: true,
      },
      {
        id: "s2",
        key: "s2",
        name: "Recommend one",
        kind: "agentic",
        goal: "Say which fits.",
        suggestNextSteps: false,
      },
      { id: "s3", key: "s3", name: "Plain", kind: "agentic", goal: "Tidy up." },
    ],
  }

  it("sends true when on, false when off, and nothing when never said", () => {
    const steps = mount(spec).spec().steps
    expect(steps.map((s) => s.suggestNextSteps)).toEqual([
      true,
      false,
      undefined,
    ])
    // The goal goes back as written: the answer format is the server's.
    expect(steps[0].goal).toBe("Compare what each service charges.")
    expect(steps[0].outputSchema).toBeUndefined()
  })

  it("preserves persisted step identity and execution limits on save", () => {
    const limits = {
      timeoutSeconds: 437,
      maxToolCalls: 19,
      maxTurns: 6,
      budgetMillicents: 12345,
    }
    const steps = mount({
      name: "Existing graph",
      steps: [
        {
          id: "persisted-step",
          key: "persisted-step",
          name: "First",
          kind: "agentic",
          goal: "Work",
          ...limits,
        },
        { key: "new-step", name: "Second", kind: "agentic", goal: "Continue" },
      ],
      edges: [{ from: "persisted-step", to: "new-step", kind: "seq" }],
    }).spec().steps
    expect(steps[0]).toMatchObject({ id: "persisted-step", ...limits })
    expect(steps[1].id).toBeUndefined()
  })

  it("includes a loaded graph step's limits in its editor seed", () => {
    const limits = {
      timeoutSeconds: 437,
      maxToolCalls: 19,
      maxTurns: 6,
      budgetMillicents: 12345,
    }
    const recipe = {
      name: "Existing graph",
      description: "",
      steps: [
        { id: "persisted-step", name: "First", kind: "agentic", ...limits },
      ],
      edges: [],
      inputSchema: [],
    } as unknown as Recipe
    expect(recipeToWriteSpec(recipe).steps[0]).toMatchObject({
      id: "persisted-step",
      ...limits,
    })
  })

  it("keeps it when a repaired spec is loaded in place", () => {
    const handle = mount({
      name: "Pricing comparison",
      steps: [{ name: "Old", kind: "agentic", goal: "Old goal" }],
    })
    handle.load(spec)
    flush()
    expect(handle.spec().steps.map((s) => s.suggestNextSteps)).toEqual([
      true,
      false,
      undefined,
    ])
  })

  it("turns it off when the step stops being an AI step", () => {
    const handle = mount({ ...spec, steps: [spec.steps[0]] })
    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "script" },
    })
    flush()
    expect(handle.spec().steps[0]).toMatchObject({
      kind: "script",
      suggestNextSteps: false,
    })
  })
})

// A decision step asks a model one question and branches on its answer. The
// editor holds it to what the backend checks on save (recipes/decision.go),
// so a decision that would be refused is named here, on its node.
describe("decision steps", () => {
  const triageSchema = {
    type: "object",
    properties: {
      worth_acting: { type: "boolean" },
      reason: { type: "string" },
      category: {
        type: "string",
        enum: ["spam", "abuse", "actionable", "other"],
      },
    },
    required: ["worth_acting", "reason", "category"],
  }
  const g = (key: string, op: string, value = "") => ({
    key,
    op: op as never,
    value,
    otherwise: "skip" as const,
  })
  const graph = (
    edges: Parameters<typeof validateRecipeGraph>[1],
    decision: Partial<Parameters<typeof validateRecipeGraph>[0][number]> = {}
  ) =>
    validateRecipeGraph(
      [
        { key: "fetch", name: "Fetch", kind: "script", outputKey: "report" },
        {
          key: "decide",
          name: "Triage",
          kind: "decision",
          outputKey: "triage",
          outputSchema: triageSchema,
          ...decision,
        },
        { key: "spam", name: "Close", kind: "script", outputKey: "closed" },
        { key: "file", name: "File", kind: "script", outputKey: "closed" },
      ],
      [{ from: "fetch", to: "decide", kind: "seq" }, ...(edges ?? [])]
    )

  it("passes guarded branches on its answer and one default", () => {
    expect(
      graph([
        {
          from: "decide",
          to: "spam",
          kind: "branch",
          guard: g("triage.category", "equals", "spam"),
        },
        // Exclusive branches may write the same key, as a router's may.
        { from: "decide", to: "file", kind: "seq" },
      ])
    ).toBeNull()
  })

  it.each([
    [
      "a guard on another step's output",
      g("report.category", "equals", "spam"),
      /this decision's answer/,
    ],
    [
      "a size compared with a word",
      g("triage.category", "gt", "ten"),
      /Enter a number to compare with/,
    ],
    [
      "a value the answer can't be",
      g("triage.category", "equals", "bug"),
      /can't be/,
    ],
    [
      "a yes/no field compared with a word",
      g("triage.worth_acting", "equals", "yes"),
      /true or false/,
    ],
    [
      "a field the answer doesn't have",
      g("triage.severity", "truthy"),
      /not one of/,
    ],
  ])("names %s on the decision's node", (_, guard, why) => {
    const err = graph([
      { from: "decide", to: "spam", kind: "branch", guard },
      { from: "decide", to: "file", kind: "seq" },
    ])
    expect(err?.nodeKey).toBe("decide")
    expect(err?.message).toMatch(why)
  })

  it("allows only one branch without a condition", () => {
    const err = graph([
      { from: "decide", to: "spam", kind: "seq" },
      { from: "decide", to: "file", kind: "seq" },
    ])
    expect(err?.message).toMatch(/at most one branch without a condition/)
  })

  it("refuses a loop-back out of a decision", () => {
    const err = graph([
      {
        from: "decide",
        to: "fetch",
        kind: "loop_back",
        maxIterations: 2,
        guard: g("triage.worth_acting", "falsy"),
      },
      { from: "decide", to: "spam", kind: "seq" },
      { from: "spam", to: "file", kind: "seq" },
    ])
    expect(err?.message).toMatch(/decision can't have a loop-back/)
  })

  it("needs an output key and answer fields", () => {
    const edges = [
      { from: "decide", to: "spam", kind: "seq" as const },
      { from: "spam", to: "file", kind: "seq" as const },
    ]
    expect(graph(edges, { outputKey: "" })?.message).toMatch(
      /needs an output key/
    )
    expect(graph(edges, { outputKey: "my.triage" })?.message).toMatch(
      /can't contain a dot/
    )
    expect(
      graph(edges, { outputSchema: { type: "object", properties: {} } })
        ?.message
    ).toMatch(/at least one answer field/)
  })

  it("may end the workflow with no branches", () => {
    expect(
      validateRecipeGraph(
        [
          {
            key: "decide",
            name: "Triage",
            kind: "decision",
            outputKey: "triage",
            outputSchema: triageSchema,
          },
        ],
        []
      )
    ).toBeNull()
  })

  const mount = (spec: RecipeWriteSpec) => {
    let handle: RecipeFormHandle | undefined
    render(
      withQuery(() => (
        <RecipeForm
          embedded
          initialSpec={spec}
          onReady={(h) => (handle = h)}
          onDone={() => {}}
        />
      ))
    )
    return handle!
  }

  it("saves its question and answer shape, and no tools", () => {
    const steps = mount({
      name: "Triage",
      steps: [
        {
          id: "d1",
          key: "d1",
          name: "Triage",
          kind: "decision",
          goal: "Is this worth acting on?",
          outputKey: "triage",
          outputSchema: triageSchema,
          allowedTools: ["search_web"],
        },
      ],
    }).spec().steps
    expect(steps[0]).toMatchObject({
      kind: "decision",
      goal: "Is this worth acting on?",
      outputKey: "triage",
      outputSchema: triageSchema,
      allowedTools: [],
      autoApproveTools: [],
    })
  })

  it("names each new decision's answer apart", () => {
    const handle = mount({
      name: "Two",
      steps: [
        { key: "a", name: "A", kind: "agentic", goal: "First?" },
        { key: "b", name: "B", kind: "agentic", goal: "Second?" },
      ],
    })
    for (const name of ["A", "B"]) {
      fireEvent.click(screen.getAllByText(name)[0])
      flush()
      fireEvent.change(screen.getAllByLabelText("Type").at(-1)!, {
        target: { value: "decision" },
      })
      flush()
    }
    expect(handle.spec().steps.map((s) => s.outputKey)).toEqual([
      "decision",
      "decision2",
    ])
  })

  it("clears a branch that read the answer when a decision becomes a router", () => {
    const handle = mount({
      name: "Triage",
      steps: [
        {
          key: "d",
          name: "Triage",
          kind: "decision",
          goal: "Worth it?",
          outputKey: "triage",
          outputSchema: triageSchema,
        },
        { key: "s", name: "Spam", kind: "script", script: "return 1" },
        { key: "o", name: "Other", kind: "script", script: "return 2" },
      ],
      edges: [
        {
          from: "d",
          to: "s",
          kind: "branch",
          guard: g("triage.category", "equals", "spam"),
        },
        {
          from: "d",
          to: "o",
          kind: "branch",
          guard: g("inputs.mode", "truthy"),
        },
      ],
    })
    fireEvent.change(screen.getAllByLabelText("Type").at(-1)!, {
      target: { value: "router" },
    })
    flush()
    const edges = handle.spec().edges ?? []
    expect(edges.find((e) => e.to === "s")?.guard ?? null).toBeNull()
    // A branch on something else in the run is left as it was.
    expect(edges.find((e) => e.to === "o")?.guard?.key).toBe("inputs.mode")
  })

  it("gives an AI step back its own answer shape, but not the starter one", () => {
    const typed = mount({
      name: "Pricing",
      steps: [
        {
          name: "Compare",
          kind: "agentic",
          goal: "Compare plans.",
          outputSchema: triageSchema,
        },
      ],
    })
    const type = () => screen.getAllByLabelText("Type").at(-1)!
    fireEvent.change(type(), { target: { value: "decision" } })
    flush()
    fireEvent.change(type(), { target: { value: "agentic" } })
    flush()
    expect(typed.spec().steps[0].outputSchema).toEqual(triageSchema)
    cleanup()

    const plain = mount({
      name: "Plain",
      steps: [{ name: "Ask", kind: "agentic", goal: "Is it worth it?" }],
    })
    fireEvent.change(type(), { target: { value: "decision" } })
    flush()
    fireEvent.change(type(), { target: { value: "agentic" } })
    flush()
    expect(plain.spec().steps[0].outputSchema).toBeUndefined()
  })

  it("starts a step turned into a decision with an answer to fill in", () => {
    const handle = mount({
      name: "Triage",
      steps: [{ name: "Ask", kind: "agentic", goal: "Is it worth it?" }],
    })
    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "decision" },
    })
    flush()
    const [saved] = handle.spec().steps
    expect(saved.kind).toBe("decision")
    // The goal it had becomes its question.
    expect(saved.goal).toBe("Is it worth it?")
    expect(saved.outputKey).toBe("decision")
    expect(Object.keys((saved.outputSchema as never)["properties"])).toEqual([
      "worth_acting",
      "reason",
    ])
    expect(handle.validationError()).toBeNull()
    expect(screen.getByTestId("decision-answer-fields")).toBeTruthy()
  })
})

describe("RecipeForm keeps what it has no field for", () => {
  it("sends back an input's choices and a question step's form", () => {
    const topic = {
      name: "topic",
      label: "Topic",
      type: "string" as const,
      required: true,
      description: "",
      kind: "select" as const,
      options: [{ value: "news", label: "News" }],
      allowOther: true,
    }
    const control = { questions: [{ name: "ok", type: "string" as const }] }
    let handle: RecipeFormHandle | undefined
    render(
      withQuery(() => (
        <RecipeForm
          embedded
          initialSpec={{
            name: "Ask first",
            steps: [
              { key: "q", name: "Ask", kind: "ask", control: control as never },
            ],
            inputSchema: [topic],
          }}
          onReady={(h) => (handle = h)}
          onDone={() => {}}
        />
      ))
    )
    const spec = handle!.spec()
    expect(spec.inputSchema).toEqual([topic])
    expect(spec.steps[0].control).toEqual(control)
  })
})

describe("restoreEdgesAfterUndo", () => {
  const ids = (edges: { from: string; to: string }[]) =>
    edges.map((e) => `${e.from}>${e.to}`)

  it("gives back the same graph, in order, when nothing changed", () => {
    const before = [
      edge("a", "b", "branch"),
      edge("a", "c", "branch"),
      edge("b", "c"),
      edge("b", "a", "loop_back"),
    ]
    const after = restitchEdgesAfterRemoval(before, "b")
    expect(restoreEdgesAfterUndo(after, before, "b", ["a", "c", "b"])).toEqual(
      before
    )
  })

  it("keeps connections changed since, and drops ones to missing steps", () => {
    const before = [edge("a", "b"), edge("b", "c"), edge("b", "gone")]
    // The bridge a>c was turned into a branch, and a new step came after c.
    const now = [edge("a", "c", "branch"), edge("c", "d")]
    expect(
      ids(restoreEdgesAfterUndo(now, before, "b", ["a", "c", "d", "b"]))
    ).toEqual(["a>b", "b>c", "a>c", "c>d"])
  })
})

describe("listSetsOrder", () => {
  it("is true for a plain chain in list order only", () => {
    const keys = ["a", "b", "c"]
    expect(listSetsOrder([], keys)).toBe(true)
    expect(listSetsOrder([edge("a", "b"), edge("b", "c")], keys)).toBe(true)
    expect(listSetsOrder([edge("a", "c"), edge("c", "b")], keys)).toBe(false)
    expect(
      listSetsOrder([edge("a", "b"), edge("b", "c"), edge("a", "c")], keys)
    ).toBe(false)
    expect(
      listSetsOrder([edge("a", "b"), edge("b", "c", "branch")], keys)
    ).toBe(false)
  })
})

describe("removing and moving steps in the graph", () => {
  const step = (key: string) => ({
    key,
    name: `Step ${key}`,
    kind: "agentic" as const,
    goal: `Goal ${key}`,
  })
  const open = (edges: RecipeWriteSpec["edges"], keys = ["a", "b", "c"]) => {
    let handle!: RecipeFormHandle
    render(
      withQuery(() => (
        <RecipeForm
          embedded
          onDone={() => {}}
          onReady={(value) => {
            handle = value
          }}
          initialSpec={{ name: "W", steps: keys.map(step), edges }}
        />
      ))
    )
    flush()
    return handle
  }
  const card = (key: string) =>
    document.querySelector<HTMLElement>(`[data-node-key="${key}"]`)!
  const press = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }))
    flush()
  }
  const removeStep = (key: string) => {
    fireEvent.click(card(key))
    flush()
    press("Remove step")
  }
  const stepKeys = (handle: RecipeFormHandle) =>
    handle.content().steps.map((s) => s.key)

  it("brings a removed step back with its text and connections", () => {
    const handle = open([
      { from: "a", to: "b", kind: "seq" },
      { from: "a", to: "c", kind: "seq" },
      { from: "b", to: "c", kind: "seq" },
      {
        from: "b",
        to: "a",
        kind: "loop_back",
        maxIterations: 3,
        guard: { key: "x", op: "exists", value: "", otherwise: "skip" },
      },
    ])
    const before = handle.content()
    removeStep("b")
    expect(stepKeys(handle)).toEqual(["a", "c"])
    expect(screen.getByText("Removed Step b")).toBeTruthy()
    const undo = screen.getByRole("button", { name: "Undo" })
    expect(document.activeElement === undo).toBe(true)

    press("Undo")
    expect(handle.content()).toEqual(before)
    expect(document.activeElement === card("b")).toBe(true)
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })

  it("undoes several removals, newest first", () => {
    const handle = open([
      { from: "a", to: "b", kind: "seq" },
      { from: "b", to: "c", kind: "seq" },
    ])
    const before = handle.content()
    removeStep("a")
    removeStep("b")
    press("Undo")
    press("Undo")
    expect(handle.content()).toEqual(before)
  })

  it("puts a step back in a list without drawing connections", () => {
    const handle = open([])
    removeStep("a")
    press("Undo")
    expect(stepKeys(handle)).toEqual(["a", "b", "c"])
    expect(handle.content().edges).toEqual([])
  })

  it("connects a step that comes back after its last connection went", () => {
    const handle = open([{ from: "a", to: "b", kind: "seq" }], ["a", "b"])
    removeStep("b")
    press("Add step")
    press("Undo")
    expect(handle.content().edges).toHaveLength(2)
    expect(handle.validationError() ?? "").not.toMatch(/reach|connect/i)
  })

  it("forgets removed steps when another workflow is loaded", () => {
    const handle = open([])
    removeStep("b")
    handle.load({ name: "Other", steps: [step("z"), step("y")], edges: [] })
    flush()
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })

  it("moves a step along a plain chain of connections", () => {
    const handle = open([
      { from: "a", to: "b", kind: "seq" },
      { from: "b", to: "c", kind: "seq" },
    ])
    fireEvent.click(card("b"))
    flush()
    press("Move step down")
    expect(stepKeys(handle)).toEqual(["a", "c", "b"])
    expect(handle.content().edges?.map((e) => `${e.from}>${e.to}`)).toEqual([
      "a>c",
      "c>b",
    ])
  })

  it("turns moving off, and says why, when connections set the order", () => {
    open([
      { from: "a", to: "b", kind: "seq" },
      { from: "b", to: "c", kind: "seq" },
      { from: "a", to: "c", kind: "seq" },
    ])
    fireEvent.click(card("b"))
    flush()
    for (const name of ["Move step up", "Move step down"]) {
      const button = screen.getByRole<HTMLButtonElement>("button", { name })
      expect(button.disabled).toBe(true)
      const note = document.getElementById(
        button.getAttribute("aria-describedby")!
      )
      expect(note?.textContent).toMatch(/Connections set the order/)
    }
  })
})

describe("branching from a step that can't pick a path (DITTO-4945)", () => {
  const step = (key: string, name: string) => ({
    key,
    name,
    kind: "agentic" as const,
    goal: `Do ${name}`,
    outputKey: key,
  })
  const mount = (edges?: RecipeWriteSpec["edges"]) => {
    let handle: RecipeFormHandle | undefined
    render(
      withQuery(() => (
        <RecipeForm
          embedded
          initialSpec={{
            name: "Three",
            steps: [step("a", "One"), step("b", "Two"), step("c", "Three")],
            edges,
          }}
          onReady={(h) => (handle = h)}
          onDone={() => {}}
        />
      ))
    )
    return handle!
  }
  const seq = (from: string, to: string) => ({
    from,
    to,
    kind: "seq" as const,
  })

  it("adds a step that can when a connection is turned into a branch", () => {
    const handle = mount([seq("a", "b"), seq("b", "c")])
    fireEvent.click(
      screen.getByRole("button", { name: /Edit .* from One to Two/ })
    )
    flush()
    fireEvent.change(screen.getByLabelText("Connection type"), {
      target: { value: "branch" },
    })
    flush()
    const { steps, edges } = handle.spec()
    expect(steps.map((s) => s.name)).toEqual([
      "One",
      "Choose a path",
      "Two",
      "Three",
    ])
    const router = steps[1].key!
    expect(steps[1].kind).toBe("router")
    expect(edges!.map((e) => [e.from, e.to, e.kind])).toEqual([
      ["b", "c", "seq"],
      ["a", router, "seq"],
      [router, "b", "branch"],
    ])
    expect(handle.validationError()).toBeNull()

    // The branch stays open, and asks for a value it can compare with.
    fireEvent.input(screen.getByLabelText("Context key"), {
      target: { value: "a" },
    })
    flush()
    expect(handle.validationError()).toBe(
      "Connection from Choose a path to Two: Enter a value to compare with."
    )
    fireEvent.input(screen.getByLabelText("Value"), {
      target: { value: "yes" },
    })
    flush()
    expect(handle.validationError()).toBeNull()
    expect(handle.spec().edges!.at(-1)?.guard).toMatchObject({
      key: "a",
      value: "yes",
    })
  })

  it("clears a branch that read the step's own result when it becomes a router", () => {
    const handle = mount([
      {
        from: "a",
        to: "c",
        kind: "branch",
        guard: { key: "a", op: "truthy", value: "", otherwise: "skip" },
      },
      seq("a", "b"),
      seq("b", "c"),
    ])
    expect(handle.validationError()).toMatch(/can't choose between paths/)
    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "router" },
    })
    flush()
    const branch = handle.spec().edges!.find((e) => e.to === "c")
    expect(branch?.guard ?? null).toBeNull()
    expect(handle.validationError()).toMatch(/Add a condition to the others/)
    // A router has no result to name.
    expect(screen.queryByLabelText("Output key")).toBeNull()
    expect(handle.spec().steps[0].outputKey).toBe("")
  })

  it("refuses a number comparison without a number, on loops too", () => {
    const err = validateRecipeGraph(
      [step("a", "One"), step("b", "Two")],
      [
        seq("a", "b"),
        {
          from: "a",
          to: "a",
          kind: "loop_back",
          maxIterations: 2,
          guard: { key: "a", op: "lt", value: "ten", otherwise: "skip" },
        },
      ]
    )
    expect(err?.message).toMatch(/Enter a number to compare with/)
  })
})

describe("Parallel in the connect menu (DITTO-4963)", () => {
  const step = (id: string, name: string) => ({
    id,
    key: id,
    name,
    kind: "agentic" as const,
    goal: `Do ${name}.`,
  })
  const mount = (last: Partial<RecipeWriteSpec["steps"][number]> = {}) => {
    // jsdom has no pointer capture.
    HTMLElement.prototype.setPointerCapture ??= () => {}
    HTMLElement.prototype.releasePointerCapture ??= () => {}
    let handle: RecipeFormHandle | undefined
    const { container } = render(
      withQuery(() => (
        <RecipeForm
          embedded
          initialSpec={{
            name: "Three steps",
            steps: [
              step("a", "One"),
              { ...step("b", "Two"), outputKey: "two" },
              { ...step("c", "Three"), ...last },
            ],
          }}
          onReady={(h) => (handle = h)}
          onDone={() => {}}
        />
      ))
    )
    // Drags one step's bottom dot onto another step's card.
    const connect = (fromIndex: number, to: string) => {
      const card = container.querySelector<HTMLElement>(
        `[data-node-key="${to}"]`
      )!
      fireEvent.pointerDown(
        container.querySelectorAll(".cursor-crosshair")[fromIndex],
        { pointerId: 1 }
      )
      fireEvent.pointerUp(window, {
        pointerId: 1,
        clientX: parseFloat(card.style.left) + 20,
        clientY: parseFloat(card.style.top) + 20,
      })
      flush()
      return screen.getByRole("button", { name: "Parallel" })
    }
    const edges = () =>
      (handle!.spec().edges ?? []).map((e) => `${e.from}>${e.to}:${e.kind}`)
    return { connect, edges }
  }

  it("frees the step from the one it used to wait for", () => {
    const { connect, edges } = mount()
    const parallel = connect(0, "c")
    expect(parallel.textContent).toContain("without waiting for")
    fireEvent.click(parallel)
    flush()
    expect(edges().sort()).toEqual(["a>b:parallel", "a>c:parallel"])
  })

  it("is off when the step's own condition reads what it would run beside", () => {
    const { connect } = mount({
      condition: { key: "two.ok", op: "truthy", value: "", otherwise: "skip" },
    })
    const parallel = connect(0, "c")
    expect(parallel.getAttribute("aria-disabled")).toBe("true")
    expect(parallel.textContent).toContain("tied to a condition")
  })

  it("says why it can't be chosen, and then does nothing", () => {
    const { connect, edges } = mount()
    const before = edges()
    const parallel = connect(0, "b")
    expect(parallel.getAttribute("aria-disabled")).toBe("true")
    expect(parallel.textContent).toContain("can run at the same time")
    fireEvent.click(parallel)
    flush()
    expect(edges()).toEqual(before)
    expect(screen.getByRole("dialog")).toBeTruthy()
  })

  it("does the same from the connection's settings", () => {
    const { connect, edges } = mount()
    connect(0, "c")
    fireEvent.click(screen.getByRole("button", { name: "Next step" }))
    flush()
    expect(edges()).toContain("b>c:seq")
    fireEvent.click(
      screen.getByRole("button", { name: /^Edit .* from One to Three/ })
    )
    flush()
    fireEvent.change(screen.getByLabelText("Connection type"), {
      target: { value: "parallel" },
    })
    flush()
    expect(edges().sort()).toEqual(["a>b:parallel", "a>c:parallel"])
  })
})

describe("branches on a decision step (DITTO-4959, DITTO-4960)", () => {
  const schema = {
    type: "object",
    properties: {
      worth_acting: { type: "boolean" },
      reason: { type: "string" },
    },
    required: ["worth_acting", "reason"],
  }
  const guard = (key: string) => ({
    key,
    op: "truthy" as const,
    value: "",
    otherwise: "skip" as const,
  })
  const ask = (key: string) => ({
    key,
    name: key.toUpperCase(),
    kind: "agentic" as const,
    goal: "Do it",
  })
  const decide = {
    key: "b",
    name: "B",
    kind: "decision" as const,
    goal: "Worth it?",
    outputKey: "step2",
    outputSchema: schema,
  }
  const mount = (spec: Partial<RecipeWriteSpec>) => {
    let handle!: RecipeFormHandle
    render(
      withQuery(() => (
        <RecipeForm
          embedded
          initialSpec={{ name: "W", steps: [], ...spec } as RecipeWriteSpec}
          onReady={(h) => (handle = h)}
          onDone={() => {}}
        />
      ))
    )
    fireEvent.click(screen.getAllByText("B")[0])
    flush()
    return handle
  }
  const type = (el: Element, value: string) => {
    fireEvent.input(el, { target: { value } })
    flush()
  }
  const addBranch = () => screen.queryByRole("button", { name: "Add branch" })
  const ends = (h: RecipeFormHandle) =>
    (h.spec().edges ?? []).map((e) => `${e.from}>${e.to}:${e.kind}`)
  const keys = (h: RecipeFormHandle) =>
    (h.spec().edges ?? []).flatMap((e) => (e.guard ? [e.guard.key] : []))

  it("adds branches to later steps only, then asks for more steps", () => {
    const h = mount({ steps: [ask("a"), decide, ask("c"), ask("d")] })
    fireEvent.click(addBranch()!)
    flush()
    fireEvent.click(addBranch()!)
    flush()
    expect(ends(h)).toEqual(["a>b:seq", "b>c:branch", "c>d:seq", "b>d:branch"])
    expect(h.validationError()).toBeNull()
    expect(addBranch()).toBeNull()
    expect(screen.getByText("Add more steps to route to.")).toBeTruthy()
    const target = screen.getAllByLabelText("Go to step")[0]
    expect(
      within(target)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual(["3. C", "4. D"])
  })

  it("starts the second branch on no, and says when a branch is never taken (DITTO-4973)", () => {
    const h = mount({ steps: [ask("a"), decide, ask("c"), ask("d")] })
    for (let i = 0; i < 2; i++) {
      fireEvent.click(addBranch()!)
      flush()
    }
    expect(
      (h.spec().edges ?? []).flatMap((e) => (e.guard ? [e.guard.op] : []))
    ).toEqual(["truthy", "falsy"])
    expect(screen.queryByText(/never taken/)).toBeNull()

    fireEvent.change(screen.getAllByLabelText("Operator")[1], {
      target: { value: "truthy" },
    })
    flush()
    expect(
      screen.getAllByText(/never taken/).map((n) => n.textContent)
    ).toEqual([
      "The branch to “3. C” has the same condition and is checked first, so this one is never taken.",
    ])
    // A note only: the workflow can still be saved.
    expect(h.validationError()).toBeNull()
  })

  it("keeps showing each branch's own step when others are added or removed (DITTO-4978)", () => {
    const h = mount({
      steps: [ask("a"), decide, ask("c"), ask("d"), ask("e")],
    })
    const shown = () =>
      (screen.getAllByLabelText("Go to step") as HTMLSelectElement[]).map(
        (el) => el.selectedOptions[0]?.textContent
      )
    const targets = () =>
      (h.spec().edges ?? []).filter((e) => e.from === "b").map((e) => e.to)
    for (let i = 0; i < 3; i++) {
      fireEvent.click(addBranch()!)
      flush()
    }
    expect(shown()).toEqual(["3. C", "4. D", "5. E"])

    fireEvent.change(screen.getAllByLabelText("Go to step")[2], {
      target: { value: "d" },
    })
    flush()
    fireEvent.click(screen.getAllByLabelText("Remove connection")[0])
    flush()
    const labels: Record<string, string> = { c: "3. C", d: "4. D", e: "5. E" }
    expect(shown()).toEqual(targets().map((to) => labels[to]))
    expect(shown().length).toBeGreaterThan(0)
  })

  it("shows a branch's value again once it is an allowed value again (DITTO-4978)", () => {
    const h = mount({ steps: [ask("a"), decide, ask("c")] })
    fireEvent.click(screen.getAllByLabelText("Remove field")[0])
    flush()
    const allow = (value: string) => {
      fireEvent.input(screen.getByLabelText("Allowed values"), {
        target: { value },
      })
      flush()
    }
    allow("spam, ok")
    fireEvent.click(addBranch()!)
    flush()
    const value = () =>
      (screen.getByLabelText("Value") as HTMLSelectElement).value
    expect(value()).toBe("spam")
    allow("spa, ok")
    expect(value()).toBe("")
    allow("spam, ok")
    expect(value()).toBe("spam")
    expect(
      (h.spec().edges ?? []).flatMap((e) => (e.guard ? [e.guard.value] : []))
    ).toEqual(["spam"])
  })

  it("still shows a branch that was saved pointing back, and says how to fix it", () => {
    const h = mount({
      steps: [ask("a"), decide, ask("c")],
      edges: [
        { from: "a", to: "b", kind: "seq" },
        { from: "b", to: "c", kind: "seq" },
        {
          from: "b",
          to: "a",
          kind: "branch",
          guard: guard("step2.worth_acting"),
        },
      ],
    })
    expect(h.validationError()).toBe(
      "B leads back to A, which runs before it. Choose a later step for that connection, or remove it."
    )
    const back = screen.getAllByLabelText("Go to step")[1] as HTMLSelectElement
    expect(back.value).toBe("a")
  })

  it("mentions a loop only for a step that can have one", () => {
    const err = validateRecipeGraph(
      [ask("a"), ask("b")],
      [
        { from: "a", to: "b", kind: "seq" },
        { from: "b", to: "a", kind: "seq" },
      ]
    )
    expect(err?.nodeKey).toBe("b")
    expect(err?.message).toMatch(/or change it to loop back/)
  })

  const branched = () =>
    mount({
      steps: [
        ask("a"),
        decide,
        { ...ask("c"), condition: guard("step2.worth_acting") },
        ask("d"),
      ],
      edges: [
        { from: "a", to: "b", kind: "seq" },
        {
          from: "b",
          to: "c",
          kind: "branch",
          guard: guard("step2.worth_acting"),
        },
        { from: "b", to: "d", kind: "branch", guard: guard("step2.reason") },
      ],
    })
  const field = (i: number) => screen.getAllByLabelText("Field name")[i]

  it("renames an answer field in every branch and condition, letter by letter", () => {
    const h = branched()
    for (const v of ["g", "go"]) {
      type(field(0), v)
      expect(h.validationError()).toBeNull()
    }
    expect(keys(h)).toEqual(["step2.go", "step2.reason"])
    expect(h.spec().steps[2].condition?.key).toBe("step2.go")
  })

  it("keeps two fields' branches apart while one name is empty or passes through the other", () => {
    const h = branched()
    for (const v of ["", "reason", "reasons"]) type(field(0), v)
    expect(keys(h)).toEqual(["step2.reasons", "step2.reason"])
    expect(h.validationError()).toBeNull()
  })

  it("doesn't give a removed field's branch to a new field being named", () => {
    const h = branched()
    fireEvent.click(screen.getAllByLabelText("Remove field")[1])
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add field" }))
    flush()
    for (const v of ["reason", "reasonable"]) type(field(1), v)
    fireEvent.blur(field(1))
    flush()
    expect(keys(h)).toEqual(["step2.worth_acting", "step2.reason"])
    type(field(1), "why")
    expect(keys(h)).toEqual(["step2.worth_acting", "step2.reason"])
  })

  it("follows a new output key, after it was emptied too", () => {
    const h = branched()
    const output = () => screen.getByLabelText("Output key")
    type(output(), "")
    expect(keys(h)).toEqual(["step2.worth_acting", "step2.reason"])
    type(output(), "triage")
    expect(keys(h)).toEqual(["triage.worth_acting", "triage.reason"])
    expect(h.spec().steps[2].condition?.key).toBe("triage.worth_acting")
    expect(h.validationError()).toBeNull()
  })

  it("renames a branch that Undo brings back", () => {
    const h = branched()
    fireEvent.click(screen.getAllByText("C")[0])
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Remove step" }))
    flush()
    fireEvent.click(screen.getAllByText("B")[0])
    flush()
    type(field(0), "go")
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    expect(keys(h)).toContain("step2.go")
    expect(h.spec().steps[2].condition?.key).toBe("step2.go")
    expect(h.validationError()).toBeNull()
  })

  it("still follows after a clashing output key and a change of type and back", () => {
    const h = branched()
    const output = () => screen.getByLabelText("Output key")
    const kind = (value: string) => {
      fireEvent.change(screen.getAllByLabelText("Type").at(-1)!, {
        target: { value },
      })
      flush()
    }
    const taken = h.spec().steps[0].outputKey || "a"
    fireEvent.click(screen.getAllByText("A")[0])
    flush()
    type(output(), taken)
    fireEvent.click(screen.getAllByText("B")[0])
    flush()
    type(output(), taken)
    kind("agentic")
    kind("decision")
    type(output(), "triage")
    expect(keys(h)).toEqual(["triage.worth_acting", "triage.reason"])
  })
})

describe("dragging a card beside a conditional one (DITTO-4966)", () => {
  it("still makes a valid graph when a loop becomes the start", () => {
    const edges = computeParallelRewire(
      [
        { from: "a", to: "b", kind: "seq" },
        { from: "b", to: "c", kind: "seq" },
        { from: "c", to: "d", kind: "seq" },
        { from: "d", to: "x", kind: "seq" },
        { from: "c", to: "b", kind: "loop_back" },
      ],
      [],
      "a",
      "x"
    )!
    const nodes = ["a", "b", "c", "d", "x"].map((key) => ({
      key,
      name: key,
      kind: "agentic" as const,
    }))
    expect(
      validateRecipeGraph(
        nodes,
        edges.map((e) => ({ ...e, maxIterations: 3 }))
      )
    ).toBeNull()
  })

  const step = (id: string, kind: "agentic" | "router" = "agentic") => ({
    id,
    key: id,
    name: `Step ${id}`,
    kind,
    goal: kind === "agentic" ? `Do ${id}.` : "",
  })
  const guard = {
    key: "a",
    op: "truthy" as const,
    value: "",
    otherwise: "skip" as const,
  }

  it.each([
    ["b", "c"],
    ["c", "r"],
  ])("keeps the condition and says why: %s beside %s", (dragged, target) => {
    HTMLElement.prototype.setPointerCapture ??= () => {}
    HTMLElement.prototype.releasePointerCapture ??= () => {}
    const info = vi.spyOn(toast, "info")
    let handle: RecipeFormHandle | undefined
    const { container } = render(
      withQuery(() => (
        <RecipeForm
          embedded
          initialSpec={{
            name: "Branching",
            steps: [step("a"), step("r", "router"), step("b"), step("c")],
            edges: [
              { from: "a", to: "r", kind: "seq" },
              { from: "r", to: "b", kind: "seq" },
              { from: "r", to: "c", kind: "branch", guard },
            ],
          }}
          onReady={(h) => (handle = h)}
          onDone={() => {}}
        />
      ))
    )
    const before = JSON.stringify(handle!.spec().edges)
    const card = (key: string) =>
      container.querySelector<HTMLElement>(`[data-node-key="${key}"]`)!
    const beside = {
      pointerId: 1,
      clientX: parseFloat(card(target).style.left) + 240,
      clientY: parseFloat(card(target).style.top) + 20,
    }
    const reason = /tied to a condition or a loop/
    fireEvent.pointerDown(card(dragged), { pointerId: 1 })
    fireEvent.pointerMove(window, beside)
    flush()
    expect(screen.getByText(reason)).toBeTruthy()
    fireEvent.pointerUp(window, beside)
    flush()
    expect(JSON.stringify(handle!.spec().edges)).toBe(before)
    expect(info).toHaveBeenCalledWith(expect.stringMatching(reason))
    info.mockRestore()
  })
})
