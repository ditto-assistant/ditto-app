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
vi.mock("@/hooks/useModelCatalog", () => ({
  useModelCatalog: () => ({
    models: () => [],
    isLoading: () => false,
    findByName: () => undefined,
  }),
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
// Heavy editor/matrix children aren't needed to exercise the Goal textarea.
vi.mock("@/components/automations/CodeModeEditor", () => ({
  CodeModeEditor: () => null,
}))
vi.mock("@/components/automations/CodeModeValidator", () => ({
  CodeModeValidator: () => null,
}))
vi.mock("@/components/automations/ToolAccessMatrix", () => ({
  ToolAccessMatrix: () => null,
}))
vi.mock("@/components/model-picker/ModelNameField", () => ({
  ModelNameField: () => null,
}))

import { RecipeForm } from "./RecipeForm"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// RecipeForm reads the query client (to invalidate the list after a draft
// autosave), so renders must be wrapped in a provider.
const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

describe("RecipeForm autosave", () => {
  beforeEach(() => {
    mocks.createRecipe.mockReset()
    mocks.updateRecipe.mockReset()
  })

  it("autosaves the goal as a draft while typing (create then update)", async () => {
    mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
    mocks.updateRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })

    render(withQuery(() => <RecipeForm onDone={() => {}} />))

    // Type a long goal (> 50 chars) into the first step.
    const goal = screen.getByPlaceholderText(/friendly 2-sentence note/i)
    const longGoal =
      "Summarize the weather data into a friendly note that is well over fifty characters long"
    fireEvent.input(goal, { target: { value: longGoal } })

    await sleep(1000) // past the 800ms autosave debounce
    expect(mocks.createRecipe).toHaveBeenCalledTimes(1)
    const createdSpec = mocks.createRecipe.mock.calls[0][1]
    expect(createdSpec.status).toBe("draft")
    expect(createdSpec.steps[0].goal).toBe(longGoal)

    // Keep typing — should UPDATE the same draft, not create another.
    const longer = longGoal + " and then some additional trailing content here"
    fireEvent.input(goal, { target: { value: longer } })
    await sleep(1000)
    expect(mocks.createRecipe).toHaveBeenCalledTimes(1)
    expect(mocks.updateRecipe).toHaveBeenCalled()
    expect(mocks.updateRecipe.mock.calls.at(-1)![2].steps[0].goal).toBe(longer)
  })

  it("flushes the draft immediately on focus-out (no debounce wait)", async () => {
    mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })

    render(withQuery(() => <RecipeForm onDone={() => {}} />))
    const goal = screen.getByPlaceholderText(/friendly 2-sentence note/i)
    fireEvent.input(goal, {
      target: { value: "A goal the user typed then tabbed away from" },
    })

    // Blur BEFORE the 800ms debounce would have fired.
    fireEvent.focusOut(goal)
    await sleep(50)
    expect(mocks.createRecipe).toHaveBeenCalledTimes(1)
    expect(mocks.createRecipe.mock.calls[0][1].steps[0].goal).toContain(
      "tabbed away"
    )
  })
})
