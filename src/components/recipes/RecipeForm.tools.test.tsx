/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { beforeEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createRecipe: vi.fn(),
  updateRecipe: vi.fn(),
}))

vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: () => () => false }))
vi.mock("@/hooks/useWorkflowTemplates", () => ({
  useWorkflowTemplates: () => ({
    isSuccess: true,
    data: { templates: [], categories: [] },
  }),
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({ snapshot: () => ({ status: "legacy" }) }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeTools: () => ({
    data: {
      tools: ["search_web", "search_memories"].map((name) => ({
        name,
        label: name,
        group: "built-in",
        requiresApproval: false,
      })),
      defaultModel: "",
    },
    isPending: false,
    isSuccess: true,
    isLoading: false,
    isError: false,
  }),
}))
vi.mock("@/hooks/useModelsSync", () => ({
  useModelsSync: () => ({ allModels: () => [] }),
}))
vi.mock("@/api/recipes", async (orig) => ({
  ...(await orig<typeof import("@/api/recipes")>()),
  createRecipe: (...a: unknown[]) => mocks.createRecipe(...a),
  updateRecipe: (...a: unknown[]) => mocks.updateRecipe(...a),
}))
vi.mock("@/components/automations/CodeModeEditor", () => ({
  CodeModeEditor: () => null,
}))
vi.mock("@/components/automations/CodeModeValidator", () => ({
  CodeModeValidator: () => null,
}))
vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: () => null,
  priceLabel: () => "",
}))

import { RecipeForm } from "./RecipeForm"

beforeEach(() => vi.clearAllMocks())

// DITTO-5369: with nothing picked the list stayed empty, which means every tool.
it("saves no tools for 'Only specific tools' with nothing picked, and every tool again for 'All tools'", async () => {
  mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
  mocks.updateRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <RecipeForm
        onDone={() => {}}
        initialSpec={{
          name: "Audit",
          steps: [
            { name: "Sum up", kind: "agentic", goal: "Sum up", outputKey: "o" },
          ],
        }}
      />
    </QueryClientProvider>
  ))
  const specific = () => screen.getByLabelText("Only specific tools")
  const all = () => screen.getByLabelText(/^All tools/)
  expect(all()).toBeChecked()

  fireEvent.click(specific())
  flush()
  expect(specific()).toBeChecked()
  expect(screen.getByText("No tools allowed")).toBeInTheDocument()
  expect(screen.queryByText("All tools allowed")).toBeNull()
  await waitFor(() => expect(mocks.createRecipe).toHaveBeenCalled(), {
    timeout: 3000,
  })
  expect(mocks.createRecipe.mock.calls[0][1].steps[0].allowedTools).toEqual([
    "none",
  ])

  fireEvent.click(all())
  flush()
  expect(all()).toBeChecked()
  await waitFor(() => expect(mocks.updateRecipe).toHaveBeenCalled(), {
    timeout: 3000,
  })
  expect(
    mocks.updateRecipe.mock.calls.at(-1)![2].steps[0].allowedTools
  ).toEqual([])
})

// DITTO-1478: Ditto writes ["none"] on a step that needs no tools. Picking a
// tool there saved ["search_web", "none"], which still runs with no tools.
it("saves only the picked tool on a step that had none, and no tools again without it", async () => {
  mocks.createRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
  mocks.updateRecipe.mockResolvedValue({ ok: { id: "d1", steps: [] } })
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <RecipeForm
        onDone={() => {}}
        initialSpec={{
          name: "Audit",
          steps: [
            {
              name: "Sum up",
              kind: "agentic",
              goal: "Sum up the findings",
              outputKey: "out",
              allowedTools: ["none"],
            },
          ],
        }}
      />
    </QueryClientProvider>
  ))
  const box = () => screen.getByLabelText<HTMLInputElement>("Allow search_web")
  expect(box().checked).toBe(false)

  fireEvent.click(box())
  flush()
  await waitFor(() => expect(mocks.createRecipe).toHaveBeenCalled(), {
    timeout: 3000,
  })
  expect(mocks.createRecipe.mock.calls[0][1].steps[0].allowedTools).toEqual([
    "search_web",
  ])

  fireEvent.click(box())
  flush()
  await waitFor(() => expect(mocks.updateRecipe).toHaveBeenCalled(), {
    timeout: 3000,
  })
  expect(
    mocks.updateRecipe.mock.calls.at(-1)![2].steps[0].allowedTools
  ).toEqual(["none"])
})
