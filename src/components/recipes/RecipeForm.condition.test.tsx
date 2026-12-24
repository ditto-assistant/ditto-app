/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createRecipe: vi.fn(),
  updateRecipe: vi.fn(),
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

import { RecipeForm } from "./RecipeForm"
import type { RecipeWriteSpec } from "@/api/recipes"
import type { JSX } from "@solidjs/web"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

describe("RecipeForm run-only-if conditions", () => {
  beforeEach(() => {
    mocks.createRecipe.mockReset()
    mocks.updateRecipe.mockReset()
  })

  it("round-trips a step condition through the form to the write spec", async () => {
    mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })

    const initialSpec: RecipeWriteSpec = {
      name: "Conditioned recipe",
      steps: [
        {
          name: "Scope",
          kind: "agentic",
          goal: "Pick a task",
          outputKey: "spec",
        },
        {
          name: "Dispatch",
          kind: "script",
          script: "return 1",
          condition: {
            key: "spec",
            op: "not_equals",
            value: "SKIP",
            otherwise: "stop",
          },
        },
      ],
    }
    render(
      withQuery(() => (
        <RecipeForm onDone={() => {}} initialSpec={initialSpec} />
      ))
    )

    // Edit the goal to trigger the draft autosave, which serializes via
    // stepToSpec — proving the condition survives form state → spec.
    const goal = screen.getByDisplayValue("Pick a task")
    fireEvent.input(goal, {
      target: {
        value:
          "Pick a small well-scoped task from these notes and write a precise spec",
      },
    })
    await sleep(1000)
    expect(mocks.createRecipe).toHaveBeenCalledTimes(1)
    const spec = mocks.createRecipe.mock.calls[0][1] as RecipeWriteSpec
    expect(spec.steps[1].condition).toEqual({
      key: "spec",
      op: "not_equals",
      value: "SKIP",
      otherwise: "stop",
    })
    // The unconditioned step emits no condition at all.
    expect(spec.steps[0].condition).toBeUndefined()
  })

  it("blocks submit when a condition is enabled without a key", async () => {
    render(withQuery(() => <RecipeForm onDone={() => {}} />))

    // Satisfy the earlier validations (name + goal) so the condition check is
    // the first failing rule.
    fireEvent.input(screen.getByPlaceholderText(/morning weather digest/i), {
      target: { value: "R" },
    })
    fireEvent.input(screen.getByPlaceholderText(/friendly 2-sentence note/i), {
      target: { value: "Do the thing" },
    })

    const toggle = screen.getByRole("checkbox")
    fireEvent.click(toggle)
    expect(
      await screen.findByText(/run-only-if condition needs a context key/i)
    ).toBeTruthy()

    // Filling the key clears the key error but a valued op still needs a value.
    const keyInput = screen.getByPlaceholderText("e.g. spec")
    fireEvent.input(keyInput, { target: { value: "spec" } })
    expect(
      await screen.findByText(/needs a value to compare against/i)
    ).toBeTruthy()
  })
})

describe("RecipeForm output schema", () => {
  beforeEach(() => {
    mocks.createRecipe.mockReset()
  })

  it("keeps an AI step's declared output fields through an edit", async () => {
    mocks.createRecipe.mockResolvedValue({ ok: { id: "d2", steps: [] } })
    const schema = {
      type: "object",
      properties: { depth: { type: "string" } },
      required: ["depth"],
    }
    render(
      withQuery(() => (
        <RecipeForm
          onDone={() => {}}
          initialSpec={{
            name: "Route by depth",
            steps: [
              {
                name: "Decide",
                kind: "agentic",
                goal: "Quick or deep?",
                outputKey: "plan",
                outputSchema: schema,
              },
            ],
          }}
        />
      ))
    )
    fireEvent.input(screen.getByDisplayValue("Quick or deep?"), {
      target: { value: "Decide whether this needs a quick or a deep answer" },
    })
    await sleep(1000)
    const spec = mocks.createRecipe.mock.calls[0][1] as RecipeWriteSpec
    expect(spec.steps[0].outputSchema).toEqual(schema)
  })
})
