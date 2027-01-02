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
      tools: ["search_web", "search_memories", "send_email"].map((name) => ({
        name,
        label: name,
        group: "built-in",
        requiresApproval: name === "send_email",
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

// DITTO-5371: a tool no longer allowed kept its Auto-run name, out of sight,
// and the backend refuses to save such a step.
const renderStep = (tools: {
  allowedTools: string[]
  autoApproveTools: string[]
}) => {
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
              goal: "Sum up",
              outputKey: "o",
              ...tools,
            },
          ],
        }}
      />
    </QueryClientProvider>
  ))
}
const press = (label: string | RegExp) => {
  fireEvent.click(screen.getByLabelText(label))
  flush()
}
const created = async () => {
  await waitFor(() => expect(mocks.createRecipe).toHaveBeenCalled(), {
    timeout: 3000,
  })
  return mocks.createRecipe.mock.calls.at(-1)![1].steps[0]
}

it("drops a tool's Auto-run with the tool, and doesn't bring it back", async () => {
  renderStep({
    allowedTools: ["search_web", "send_email"],
    autoApproveTools: ["send_email"],
  })
  const autoRun = () =>
    screen.getByLabelText<HTMLInputElement>("Auto-run send_email")
  expect(autoRun().checked).toBe(true)
  press("Allow send_email")
  expect(await created()).toMatchObject({
    allowedTools: ["search_web"],
    autoApproveTools: [],
  })
  press("Allow send_email")
  expect(autoRun().checked).toBe(false)
})

it("drops every Auto-run when 'All tools' becomes 'Only specific tools'", async () => {
  renderStep({ allowedTools: [], autoApproveTools: ["send_email"] })
  press("Only specific tools")
  expect(await created()).toMatchObject({
    allowedTools: ["none"],
    autoApproveTools: [],
  })
})

it("saves a step that already holds an Auto-run name it may not use", async () => {
  renderStep({
    allowedTools: ["search_web"],
    autoApproveTools: ["send_email"],
  })
  press("Allow search_memories")
  expect(await created()).toMatchObject({
    allowedTools: ["search_web", "search_memories"],
    autoApproveTools: [],
  })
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
