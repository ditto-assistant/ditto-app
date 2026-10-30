/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  billingMode: "legacy" as "legacy" | "unresolved" | "error" | "restricted",
  billing: undefined as undefined | (() => unknown),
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

vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () =>
      mocks.billing?.() ??
      (mocks.billingMode === "unresolved" || mocks.billingMode === "error"
        ? undefined
        : mocks.billingMode === "restricted"
          ? {
              billingModel: "flexible_credits",
              features: { manualModels: false },
            }
          : { status: "legacy" }),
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
vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: () => null,
  priceLabel: () => "",
}))

import { RecipeForm } from "./RecipeForm"
import type { JSX } from "@solidjs/web"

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
    mocks.billing = undefined
    mocks.billingMode = "legacy"
    mocks.createRecipe.mockReset()
    mocks.updateRecipe.mockReset()
    mocks.mobile = false
  })

  it("does not create an untouched blank draft when billing resolves or refreshes", async () => {
    const [billing, setBilling] = createSignal<unknown>(undefined)
    mocks.billingMode = "unresolved"
    mocks.billing = billing
    render(withQuery(() => <RecipeForm onDone={() => {}} />))
    setBilling({
      status: "active",
      billingModel: "flexible_credits",
      features: { manualModels: false },
    })
    flush()
    await sleep(850)
    expect(mocks.createRecipe).not.toHaveBeenCalled()
    setBilling({
      status: "active",
      billingModel: "flexible_credits",
      features: { manualModels: true },
    })
    flush()
    await sleep(850)
    expect(mocks.createRecipe).not.toHaveBeenCalled()
  })
  it("does not rewrite untouched manual draft intent on billing transition, but clamps an explicit save", async () => {
    const [billing, setBilling] = createSignal<unknown>(undefined)
    mocks.billingMode = "unresolved"
    mocks.billing = billing
    mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
    mocks.updateRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
    render(
      withQuery(() => (
        <RecipeForm
          onDone={() => {}}
          initialSpec={{
            name: "Retained intent",
            steps: [
              {
                name: "Step",
                kind: "agentic",
                goal: "Before",
                outputKey: "out",
                model: "openai/gpt-6-luna",
              },
            ],
          }}
        />
      ))
    )
    const goal = screen.getByDisplayValue("Before")
    fireEvent.input(goal, { target: { value: "Pending save" } })
    flush()
    fireEvent.focusOut(goal)
    flush()
    await sleep(50)
    expect(mocks.createRecipe.mock.calls[0][1].steps[0].model).toBe(
      "openai/gpt-6-luna"
    )
    mocks.createRecipe.mockClear()
    mocks.updateRecipe.mockClear()
    setBilling({
      status: "active",
      billingModel: "flexible_credits",
      features: { manualModels: false },
    })
    flush()
    await sleep(850)
    expect(mocks.createRecipe).not.toHaveBeenCalled()
    expect(mocks.updateRecipe).not.toHaveBeenCalled()
    fireEvent.input(goal, { target: { value: "Restricted save" } })
    flush()
    fireEvent.focusOut(goal)
    flush()
    await sleep(50)
    expect(mocks.updateRecipe.mock.calls[0][2].steps[0].model).toBe("")
    setBilling({
      status: "active",
      billingModel: "flexible_credits",
      features: { manualModels: true },
    })
    flush()
    fireEvent.input(goal, { target: { value: "Entitled save" } })
    flush()
    fireEvent.focusOut(goal)
    flush()
    await sleep(50)
    expect(mocks.updateRecipe.mock.calls.at(-1)?.[2].steps[0].model).toBe(
      "openai/gpt-6-luna"
    )
  })

  it.each(["unresolved", "error", "restricted"] as const)(
    "preserves pending billing intent and applies only known restrictions (%s)",
    async (billingMode) => {
      mocks.billingMode = billingMode
      mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
      render(
        withQuery(() => (
          <RecipeForm
            onDone={() => {}}
            initialSpec={{
              name: "Saved intent",
              steps: [
                {
                  name: "Step",
                  kind: "agentic",
                  goal: "Before",
                  outputKey: "out",
                  model: "openai/gpt-6-luna",
                },
              ],
            }}
          />
        ))
      )
      const goal = screen.getByDisplayValue("Before")
      fireEvent.input(goal, { target: { value: "After" } })
      flush()
      fireEvent.focusOut(goal)
      flush()
      await sleep(50)
      expect(mocks.createRecipe).toHaveBeenCalledOnce()
      expect(mocks.createRecipe.mock.calls[0][1].steps[0].model).toBe(
        billingMode === "restricted" ? "" : "openai/gpt-6-luna"
      )
    }
  )
  it("autosaves the goal as a draft while typing (create then update)", async () => {
    mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
    mocks.updateRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })

    render(withQuery(() => <RecipeForm onDone={() => {}} />))

    // Type a long goal (> 50 chars) into the first step.
    const goal = screen.getByPlaceholderText(/friendly 2-sentence note/i)
    const longGoal =
      "Summarize the weather data into a friendly note that is well over fifty characters long"
    fireEvent.input(goal, { target: { value: longGoal } })
    flush()

    await sleep(1000) // past the 800ms autosave debounce
    expect(mocks.createRecipe).toHaveBeenCalledTimes(1)
    const createdSpec = mocks.createRecipe.mock.calls[0][1]
    expect(createdSpec.status).toBe("draft")
    expect(createdSpec.steps[0].goal).toBe(longGoal)

    // Keep typing — should UPDATE the same draft, not create another.
    const longer = longGoal + " and then some additional trailing content here"
    fireEvent.input(goal, { target: { value: longer } })
    flush()
    await sleep(1000)
    expect(mocks.createRecipe).toHaveBeenCalledTimes(1)
    expect(mocks.updateRecipe).toHaveBeenCalled()
    expect(mocks.updateRecipe.mock.calls.at(-1)![2].steps[0].goal).toBe(longer)
  })

  it.each([false, true])(
    "flushes the draft immediately on focus-out (mobile drawer: %s)",
    async (mobile) => {
      mocks.mobile = mobile
      mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })

      render(withQuery(() => <RecipeForm onDone={() => {}} />))
      const goal = screen.getByPlaceholderText(/friendly 2-sentence note/i)
      if (mobile) {
        expect(goal.closest(".v2-top-drawer-dialog")).not.toBeNull()
        expect(goal.closest("#v2-top-drawer-root")).not.toBeNull()
      }
      fireEvent.input(goal, {
        target: { value: "A goal the user typed then tabbed away from" },
      })
      flush()

      // Blur BEFORE the 800ms debounce would have fired.
      fireEvent.focusOut(goal)
      flush()
      await sleep(50)
      expect(mocks.createRecipe).toHaveBeenCalledTimes(1)
      expect(mocks.createRecipe.mock.calls[0][1].steps[0].goal).toContain(
        "tabbed away"
      )
    }
  )
})
