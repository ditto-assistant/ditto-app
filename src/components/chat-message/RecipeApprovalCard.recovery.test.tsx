/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createRecipe: vi.fn(),
  getRecipeByKey: vi.fn(),
  createAutomation: vi.fn(),
  getAutomationByKey: vi.fn(),
  recordDecision: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "recovery-user" }) }),
}))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  createRecipe: mocks.createRecipe,
  getRecipeByKey: mocks.getRecipeByKey,
  setChatCardStatus: mocks.recordDecision,
}))
vi.mock("@/api/automations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/automations")>()),
  createAutomation: mocks.createAutomation,
  getAutomationByKey: mocks.getAutomationByKey,
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/components/recipes/RecipeForm", () => ({ RecipeForm: () => null }))

import {
  __resetSupersededProposals,
  APPLY_STALL_MS,
  RecipeApprovalCard,
} from "./RecipeApprovalCard"

// A lookup having been called only means its query started. Wait for every
// lookup to resolve and for the query cache to publish the results, so an
// assertion about the settled card cannot pass on a still-pending one.
async function settleLookups() {
  await waitFor(() => expect(mocks.getAutomationByKey).toHaveBeenCalled())
  await Promise.all(
    [mocks.getRecipeByKey, mocks.getAutomationByKey].flatMap((m) =>
      m.mock.results.map((r) => r.value)
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
}

const proposal = {
  kind: "recipe_proposal" as const,
  status: "awaiting_confirmation",
  spec: {
    name: "Daily digest",
    steps: [
      {
        name: "Summarize",
        kind: "agentic" as const,
        goal: "Summarize",
        allowedTools: [],
        autoApproveTools: [],
        control: null,
        condition: null,
      },
    ],
    edges: [],
    inputSchema: [],
  },
  schedule: {
    runMode: "cron" as const,
    cronExpr: "0 9 * * *",
    timezone: "UTC",
  },
  stepSummary: ["Summarize"],
}
const recipe = { id: "recipe-1", name: "Daily digest" }
const automation = { id: "automation-1", recipeId: recipe.id }

function mount(copies = 1) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <RecipeApprovalCard proposal={proposal} idempotencyKey="recovery-card" />
      {copies === 2 && (
        <RecipeApprovalCard
          proposal={proposal}
          idempotencyKey="recovery-card"
        />
      )}
    </QueryClientProvider>
  ))
}

// Keep the actual hooks: their recipe/automation cache writes are the behavior
// that mocked-hook card tests did not cover. Only the API boundary is mocked.
describe("scheduled workflow proposal recovery", () => {
  beforeEach(() => {
    __resetSupersededProposals()
    vi.resetAllMocks()
    mocks.getRecipeByKey.mockResolvedValue(null)
    mocks.getAutomationByKey.mockResolvedValue(null)
    mocks.createRecipe.mockResolvedValue({ ok: recipe })
    mocks.createAutomation.mockResolvedValue({ ok: automation })
    mocks.recordDecision.mockResolvedValue({ ok: { status: "applied" } })
  })

  it("shares pending and failed scheduling across copies, then retries from either", async () => {
    let rejectSchedule!: (reason: Error) => void
    mocks.createAutomation.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSchedule = reject
        })
    )
    mount(2)
    await waitFor(() => expect(mocks.getRecipeByKey).toHaveBeenCalled())
    fireEvent.click(
      screen.getAllByRole("button", { name: /^create and schedule$/i })[0]
    )
    await waitFor(() => expect(mocks.createAutomation).toHaveBeenCalledTimes(1))
    expect(screen.queryByText("Workflow created")).toBeNull()
    for (const button of screen.getAllByRole("button", { name: /creating/i }))
      expect(button).toBeDisabled()
    // The other surface cannot start another request while the first waits.
    fireEvent.click(screen.getAllByRole("button", { name: /creating/i })[1])
    expect(mocks.createRecipe).toHaveBeenCalledTimes(1)
    rejectSchedule(new Error("schedule unavailable"))
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2))
    for (const alert of screen.getAllByRole("alert"))
      expect(alert).toHaveTextContent("schedule unavailable")
    expect(screen.queryByText("Workflow created")).toBeNull()
    expect(mocks.recordDecision).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getAllByRole("button", { name: /^create and schedule$/i })[1]
    )
    await waitFor(() =>
      expect(screen.getAllByText("Workflow created")).toHaveLength(2)
    )
    expect(mocks.createRecipe).toHaveBeenCalledTimes(2)
    for (const [, spec] of mocks.createRecipe.mock.calls)
      expect(spec.idempotencyKey).toBe("recovery-card")
    for (const [, spec] of mocks.createAutomation.mock.calls) {
      expect(spec.recipeId).toBe(recipe.id)
      expect(spec.idempotencyKey).toBe("recovery-card:schedule")
    }
    expect(mocks.recordDecision).toHaveBeenCalledWith(
      "recovery-user",
      "recovery-card",
      { status: "applied", recipeId: recipe.id, automationId: automation.id }
    )
  })

  it("retains scheduling retry after a full reload with only the recipe saved", async () => {
    mocks.getRecipeByKey.mockResolvedValue(recipe)
    mount()
    await waitFor(() =>
      expect(mocks.getAutomationByKey).toHaveBeenCalledWith(
        "recovery-user",
        "recovery-card:schedule"
      )
    )
    expect(screen.queryByText("Workflow created")).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: /^create and schedule$/i })
    )
    await waitFor(() =>
      expect(screen.getByText("Workflow created")).toBeInTheDocument()
    )
    expect(mocks.createAutomation.mock.calls[0][1].recipeId).toBe(recipe.id)
  })

  it("recovers completed scheduling after losing local state and the decision write", async () => {
    mocks.getRecipeByKey.mockResolvedValue(recipe)
    mocks.getAutomationByKey.mockResolvedValue(automation)
    mount()
    await waitFor(() =>
      expect(screen.getByText("Workflow created")).toBeInTheDocument()
    )
    expect(
      screen.queryByRole("button", { name: /^create and schedule$/i })
    ).toBeNull()
    expect(mocks.createRecipe).not.toHaveBeenCalled()
    expect(mocks.createAutomation).not.toHaveBeenCalled()
    cleanup()
    __resetSupersededProposals()
    mount()
    await waitFor(() =>
      expect(screen.getByText("Workflow created")).toBeInTheDocument()
    )
  })

  it("does not treat another recipe's schedule as completion", async () => {
    mocks.getRecipeByKey.mockResolvedValue(recipe)
    mocks.getAutomationByKey.mockResolvedValue({
      ...automation,
      recipeId: "different-recipe",
    })
    mount()
    await settleLookups()
    expect(screen.queryByText("Workflow created")).toBeNull()
    expect(
      screen.getByRole("button", { name: /^create and schedule$/i })
    ).toBeEnabled()
  })

  it("offers Apply again when a request never settles, even after a remount", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      mocks.createAutomation.mockImplementationOnce(() => new Promise(() => {}))
      mount()
      await waitFor(() => expect(mocks.getRecipeByKey).toHaveBeenCalled())
      fireEvent.click(
        screen.getByRole("button", { name: /^create and schedule$/i })
      )
      await waitFor(() =>
        expect(mocks.createAutomation).toHaveBeenCalledTimes(1)
      )
      // Navigating away and back keeps the shared progress.
      cleanup()
      mount()
      expect(screen.getByRole("button", { name: /creating/i })).toBeDisabled()
      vi.advanceTimersByTime(APPLY_STALL_MS)
      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(
          /taking longer than expected/i
        )
      )
      fireEvent.click(
        screen.getByRole("button", { name: /^create and schedule$/i })
      )
      await waitFor(() =>
        expect(screen.getByText("Workflow created")).toBeInTheDocument()
      )
      for (const [, spec] of mocks.createAutomation.mock.calls)
        expect(spec.idempotencyKey).toBe("recovery-card:schedule")
    } finally {
      vi.useRealTimers()
    }
  })
})
