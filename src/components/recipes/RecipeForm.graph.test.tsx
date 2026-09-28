/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createRecipe: vi.fn(),
  updateRecipe: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateRecipe: () => ({ isPending: false, mutateAsync: vi.fn() }),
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

import {
  RecipeForm,
  restitchEdgesAfterRemoval,
  validateRecipeGraph,
} from "./RecipeForm"
import catalog from "@/simulator/fixtures/workflowTemplates.json"
import { WorkflowTemplatesResponseSchema } from "@/api/workflowTemplates"
import type { RecipeWriteSpec } from "@/api/recipes"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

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
    expect(err!.message).toMatch(/only works out of a router/i)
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
    await sleep(1000) // past the autosave debounce

    expect(mocks.createRecipe).toHaveBeenCalled()
    const saved = mocks.createRecipe.mock.calls.at(-1)![1] as RecipeWriteSpec
    expect(saved.steps[0].control?.maxItems).toBe(20)
    expect(saved.steps[0].control?.concurrency).toBe(4)
  })
})
