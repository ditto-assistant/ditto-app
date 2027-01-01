import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Automation } from "@/api/automations"

const state = vi.hoisted(() => ({
  confirm: vi.fn(),
  updateRecipe: vi.fn(),
  updateAutomation: vi.fn(),
  // Set by the test: the recipe query's result, as a signal.
  recipe: undefined as unknown as () => unknown,
  failed: false,
  // When the copy at hand was read (undefined: just now).
  readAt: undefined as number | undefined,
  refetch: vi.fn(),
  getRecipe: vi.fn(),
  getAutomation: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  createRecipe: vi.fn(),
  getRecipe: state.getRecipe,
  updateRecipe: vi.fn(),
  synthesizeRecipe: vi.fn(),
  synthesizeRecipeFromThread: vi.fn(),
}))
vi.mock("@/api/automations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/automations")>()),
  getAutomation: state.getAutomation,
}))
// Trying a draft once has its own tests (WorkflowEditor.rehearsal.test.tsx).
vi.mock("@/hooks/useWorkflowRehearsal", () => ({
  useWorkflowRehearsal: () => ({
    phase: () => "idle",
    result: () => undefined,
    triedKey: () => null,
    start: vi.fn(),
    adopt: vi.fn(),
    cancel: vi.fn(),
  }),
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn() } }))
vi.mock("@/hooks/useRecipes", () => ({
  useRecipeRuns: () => ({ isSuccess: false, data: undefined }),
  useRecipe: () => ({
    get isSuccess() {
      return !!state.recipe()
    },
    get isError() {
      return state.failed
    },
    get data() {
      return state.recipe()
    },
    get dataUpdatedAt() {
      return state.readAt ?? Date.now()
    },
    refetch: state.refetch,
  }),
  useCreateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateRecipe: () => ({
    isPending: false,
    mutate: state.updateRecipe,
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: state.confirm }),
}))
vi.mock("@/hooks/useAutomations", () => {
  const mutation = () => ({ isPending: false, mutate: vi.fn() })
  return {
    useCreateAutomation: mutation,
    useUpdateAutomation: () => ({
      isPending: false,
      mutate: state.updateAutomation,
    }),
    useDeleteAutomation: mutation,
    useAutomationTools: () => ({
      isSuccess: false,
      dataUpdatedAt: 0,
      data: undefined,
    }),
  }
})
vi.mock("@/components/automations/CronBuilder", async (original) => ({
  ...(await original<typeof import("@/components/automations/CronBuilder")>()),
  CronBuilder: (props: { value: string }) => <p>cron {props.value}</p>,
}))
vi.mock("@/components/recipes/RecipeForm", () => ({ RecipeForm: () => null }))
vi.mock("@/lib/chat/scrollController", () => ({
  rememberChatSurfaceDeparture: vi.fn(),
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

import WorkflowEditDialog from "./WorkflowEditDialog"
import type { JSX } from "@solidjs/web"

const recipe = (goal: string) => ({
  id: "r1",
  name: "Morning brief",
  description: "Every weekday",
  steps: [
    {
      id: "s1",
      name: "Brief",
      kind: "agentic",
      goal,
      script: "",
      timeoutSeconds: 90,
    },
  ],
  edges: [],
})

const schedule = {
  id: "a1",
  name: "Morning brief",
  triggerType: "cron",
  cronExpr: "0 8 * * 1-5",
  timezone: "America/Denver",
  executionMode: "recipe",
  recipeId: "r1",
  maxRuns: 10,
} as unknown as Automation

let setRecipe: (r: unknown) => void

beforeEach(() => {
  const [r, set] = createSignal<unknown>(undefined)
  state.recipe = r
  setRecipe = set
  state.failed = false
  state.readAt = undefined
  state.refetch.mockReset().mockResolvedValue({})
  state.getRecipe
    .mockReset()
    .mockImplementation(async () => ({ ok: state.recipe() }))
  state.getAutomation.mockReset().mockResolvedValue({ ok: schedule })
  state.confirm.mockReset().mockResolvedValue(true)
  state.updateRecipe.mockReset().mockResolvedValue({ id: "r1" })
  state.updateAutomation.mockReset().mockResolvedValue({ id: "a1" })
})
afterEach(cleanup)

const open = (automation?: Automation) => {
  const closed = vi.fn()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <WorkflowEditDialog
        recipeId="r1"
        automation={automation}
        onClose={closed}
      />
    </QueryClientProvider>
  ))
  return closed
}

describe("WorkflowEditDialog", () => {
  it("opens the editor on the saved workflow and saves it in place", async () => {
    const closed = open(schedule)
    expect(screen.getByText("Loading workflow…")).toBeTruthy()
    setRecipe(recipe("Summarize my inbox"))
    flush()

    expect(await screen.findByDisplayValue("Morning brief")).toBeTruthy()
    expect(screen.getByText("cron 0 8 * * 1-5")).toBeTruthy()
    fireEvent.input(screen.getByDisplayValue("Summarize my inbox"), {
      target: { value: "Summarize my inbox and calendar" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }))
    flush()

    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    // The same workflow and the same step, rewritten: not a new one.
    expect(state.updateRecipe).toHaveBeenCalledTimes(1)
    const saved = state.updateRecipe.mock.calls[0][0]
    expect(saved.id).toBe("r1")
    // What the editor doesn't show is saved back as it was loaded.
    expect(saved.spec.description).toBe("Every weekday")
    expect(saved.spec.steps[0].timeoutSeconds).toBe(90)
    expect(saved.spec.steps).toEqual([
      expect.objectContaining({
        id: "s1",
        goal: "Summarize my inbox and calendar",
      }),
    ])
    // Its schedule is updated, keeping the settings the editor doesn't show.
    expect(state.updateAutomation).toHaveBeenCalledWith({
      id: "a1",
      spec: expect.objectContaining({
        recipeId: "r1",
        cronExpr: "0 8 * * 1-5",
        maxRuns: 10,
      }),
    })
  })

  it("keeps an edit in progress when the workflow refetches", async () => {
    open()
    setRecipe(recipe("Summarize my inbox"))
    flush()
    fireEvent.input(await screen.findByDisplayValue("Summarize my inbox"), {
      target: { value: "Half-typed change" },
    })
    flush()
    setRecipe(recipe("Summarize my inbox"))
    flush()
    expect(screen.getByDisplayValue("Half-typed change")).toBeTruthy()
  })

  // DITTO-5237: Ditto may have changed it in this chat since it was read.
  it("waits for a fresh read instead of editing a copy read earlier", async () => {
    state.readAt = Date.now() - 1_000
    open()
    setRecipe(recipe("Old goal"))
    flush()
    expect(state.refetch).toHaveBeenCalledTimes(1)
    expect(screen.queryByDisplayValue("Old goal")).toBeNull()
    expect(screen.getByText("Loading workflow…")).toBeTruthy()

    state.readAt = undefined
    setRecipe(recipe("Goal changed in chat"))
    flush()
    expect(await screen.findByDisplayValue("Goal changed in chat")).toBeTruthy()
  })

  it("closes without saving on Cancel", async () => {
    const closed = open()
    setRecipe(recipe("Summarize my inbox"))
    flush()
    await screen.findByDisplayValue("Morning brief")
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0])
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.updateRecipe).not.toHaveBeenCalled()
  })

  it("says so when the workflow can't be loaded", () => {
    state.failed = true
    const closed = open()
    expect(screen.getByRole("alert").textContent).toContain(
      "Couldn't load this workflow"
    )
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    flush()
    expect(closed).toHaveBeenCalledTimes(1)
  })
})
