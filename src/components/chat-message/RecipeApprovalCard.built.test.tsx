import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createRecipe: vi.fn(),
  updateRecipe: vi.fn(),
  createAutomation: vi.fn(),
  updateAutomation: vi.fn(),
  deleteAutomation: vi.fn(),
  recipes: [] as { id: string; name: string; updatedAt: string }[],
  automations: [] as Record<string, unknown>[],
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRecipe: () => ({
    isSuccess: false,
    isError: false,
    isFetching: false,
    error: null,
    data: undefined,
  }),
  useRecipesList: () => ({ isSuccess: true, data: { recipes: mocks.recipes } }),
  useCreateRecipe: () => ({
    isPending: false,
    mutate: mocks.createRecipe,
  }),
  useUpdateRecipe: () => ({
    isPending: false,
    mutate: mocks.updateRecipe,
  }),
  useDeleteRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useRunRecipeNow: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
  useRecipeByKey: () => ({ data: undefined, isPending: false }),
  useDecideWorkflowAuthoring: () => vi.fn(),
  useRecordChatCardDecision: () => vi.fn(),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: () => ({
    isSuccess: true,
    data: { automations: mocks.automations },
  }),
  useSetAutomationEnabled: () => ({ isPending: false, mutate: vi.fn() }),
  useAutomationByKey: () => ({ data: undefined, isPending: false }),
  useCreateAutomation: () => ({
    isPending: false,
    mutate: mocks.createAutomation,
  }),
  useUpdateAutomation: () => ({
    isPending: false,
    mutate: mocks.updateAutomation,
  }),
  useDeleteAutomation: () => ({
    isPending: false,
    mutate: mocks.deleteAutomation,
  }),
}))
vi.mock("@/components/recipes/RecipeForm", () => ({ RecipeForm: () => null }))
vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: vi.fn(),
}))

import {
  __resetSupersededProposals,
  RecipeApprovalCard,
} from "./RecipeApprovalCard"
import { parseRecipeApprovalProposal } from "./recipeApprovalCardProtocol"
import type { JSX } from "@solidjs/web"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const step = (goal: string) => ({
  name: "Find homes",
  kind: "agentic" as const,
  goal,
})

const plan = { outcome: "build", pattern: "gather_reason_deliver" }

const built = () =>
  parseRecipeApprovalProposal({
    kind: "recipe_proposal",
    status: "awaiting_confirmation",
    spec: { name: "Weekly house hunt email", steps: [step("find homes")] },
    stepSummary: ["1. Find homes (agentic)"],
    approvalTools: [],
    plan,
    outline: [
      {
        id: "get",
        kind: "get",
        step: "gather",
        detail: "",
        parts: [
          { text: "Search the web for ", slot: "" },
          { text: "homes that fit", slot: "source" },
        ],
        children: [],
      },
      {
        id: "do",
        kind: "do",
        step: "deliver",
        detail: "",
        parts: [{ text: "Email you the shortlist", slot: "" }],
        children: [],
      },
    ],
  })!

const AT = "2026-10-05T15:00:00.000Z"

const edited = (extra: Record<string, unknown> = {}) =>
  parseRecipeApprovalProposal({
    kind: "recipe_update_proposal",
    status: "applied",
    recipeId: "r1",
    appliedRecipeId: "r1",
    appliedAt: AT,
    scheduleAction: "",
    changeSummary: "It now emails the shortlist to your work address.",
    spec: { name: "Weekly house hunt email", steps: [step("email work")] },
    previous: {
      spec: { name: "Weekly house hunt email", steps: [step("email home")] },
    },
    approvalTools: [],
    ...extra,
  })!

describe("a workflow built in chat", () => {
  beforeEach(() => {
    for (const m of [
      mocks.createRecipe,
      mocks.updateRecipe,
      mocks.createAutomation,
      mocks.updateAutomation,
      mocks.deleteAutomation,
    ])
      m.mockReset()
    mocks.recipes = []
    mocks.automations = []
    __resetSupersededProposals()
  })

  it("is shown as what it does, with the choice to save it or not", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={built()} idempotencyKey="c1" />
      ))
    )
    expect(screen.getByText("What it does")).toBeInTheDocument()
    expect(screen.getByText("homes that fit")).toBeInTheDocument()
    expect(screen.getByText("Email you the shortlist")).toBeInTheDocument()
    // The outline says it: no step count, no "AI step" labels.
    expect(screen.queryByText(/1 step/)).toBeNull()
    expect(
      screen.getByRole("button", { name: "Save workflow" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Don't save" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /create workflow/i })
    ).toBeNull()
  })

  it("saves with the plan it was assembled from", async () => {
    mocks.createRecipe.mockResolvedValue({ id: "r1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={built()} idempotencyKey="c1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }))
    flush()
    await waitFor(() => expect(mocks.createRecipe).toHaveBeenCalledTimes(1))
    expect(mocks.createRecipe.mock.calls[0][0]).toMatchObject({
      name: "Weekly house hunt email",
      plan,
      idempotencyKey: "c1",
    })
  })

  it("says it was not saved once declined", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={built()} idempotencyKey="c1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: "Don't save" }))
    flush()
    expect(screen.getByText("Not saved")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save workflow" })).toBeNull()
  })
})

describe("an edit made from chat", () => {
  beforeEach(() => {
    mocks.updateRecipe.mockReset()
    mocks.createAutomation.mockReset()
    mocks.updateAutomation.mockReset()
    mocks.deleteAutomation.mockReset()
    mocks.recipes = [
      { id: "r1", name: "Weekly house hunt email", updatedAt: AT },
    ]
    mocks.automations = []
    __resetSupersededProposals()
  })

  it("is already saved: the card says what changed and never asks to confirm", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={edited()} idempotencyKey="c1" />
      ))
    )
    expect(screen.getByText("Workflow updated")).toBeInTheDocument()
    expect(
      screen.getByText("It now emails the shortlist to your work address.")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /update workflow/i })
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument()
  })

  it("puts the steps back on Undo", async () => {
    mocks.updateRecipe.mockResolvedValue({ id: "r1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={edited()} idempotencyKey="c1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    await screen.findByText("Change undone")
    expect(mocks.updateRecipe).toHaveBeenCalledTimes(1)
    expect(mocks.updateRecipe.mock.calls[0][0]).toMatchObject({
      id: "r1",
      spec: { steps: [{ goal: "email home" }] },
    })
    // The steps were all that changed: the schedule is left alone.
    expect(mocks.createAutomation).not.toHaveBeenCalled()
    expect(mocks.updateAutomation).not.toHaveBeenCalled()
    expect(mocks.deleteAutomation).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })

  it("puts the schedule back when the edit changed it", async () => {
    mocks.updateRecipe.mockResolvedValue({ id: "r1" })
    mocks.updateAutomation.mockResolvedValue({ id: "a1" })
    mocks.automations = [
      {
        id: "a1",
        executionMode: "recipe",
        recipeId: "r1",
        enabled: true,
        triggerType: "cron",
        cronExpr: "0 7 * * 1",
        timezone: "America/Denver",
      },
    ]
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={edited({
            scheduleAction: "set",
            appliedAutomationId: "a1",
            automationId: "a1",
            schedule: {
              runMode: "cron",
              cronExpr: "0 7 * * 1",
              timezone: "America/Denver",
            },
            previous: {
              scheduleChanged: true,
              schedule: {
                runMode: "cron",
                cronExpr: "0 9 * * 1",
                timezone: "America/Denver",
              },
            },
          })}
          idempotencyKey="c1"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    await screen.findByText("Change undone")
    // Only the schedule changed, so the steps written back are the card's own.
    expect(mocks.updateRecipe.mock.calls[0][0]).toMatchObject({
      spec: { steps: [{ goal: "email work" }] },
    })
    expect(mocks.updateAutomation).toHaveBeenCalledTimes(1)
    const sent = mocks.updateAutomation.mock.calls[0][0]
    expect(sent).toMatchObject({
      id: "a1",
      spec: { recipeId: "r1", triggerType: "cron", cronExpr: "0 9 * * 1" },
    })
    // Its own key: a repeat of this Undo cannot make a second schedule, and
    // it is not Apply's key.
    expect(sent.spec.idempotencyKey).toBe("c1:undo")
  })

  const rescheduled = () =>
    edited({
      scheduleAction: "set",
      appliedAutomationId: "a1",
      automationId: "a1",
      schedule: {
        runMode: "cron",
        cronExpr: "0 7 * * 1",
        timezone: "America/Denver",
      },
      previous: {
        spec: { name: "Weekly house hunt email", steps: [step("email home")] },
        scheduleChanged: true,
        schedule: {
          runMode: "cron",
          cronExpr: "0 9 * * 1",
          timezone: "America/Denver",
        },
      },
    })
  const scheduleRow = {
    id: "a1",
    executionMode: "recipe",
    recipeId: "r1",
    enabled: true,
    triggerType: "cron",
    cronExpr: "0 7 * * 1",
    timezone: "America/Denver",
  }

  it("changes nothing, and keeps Undo, when the schedule can't be put back", async () => {
    mocks.automations = [scheduleRow]
    mocks.updateAutomation.mockRejectedValue(new Error("offline"))
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={rescheduled()} idempotencyKey="c1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    await waitFor(() => expect(mocks.updateAutomation).toHaveBeenCalledTimes(1))
    // The schedule goes first, so the steps were never touched.
    expect(mocks.updateRecipe).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled()
    )
    expect(screen.queryByText("Change undone")).toBeNull()
  })

  it("finishes on a second Undo without writing the schedule twice", async () => {
    mocks.automations = [scheduleRow]
    mocks.updateAutomation.mockResolvedValue({ id: "a1" })
    mocks.updateRecipe
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ id: "r1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={rescheduled()} idempotencyKey="c1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    await waitFor(() => expect(mocks.updateRecipe).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled()
    )
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    await screen.findByText("Change undone")
    expect(mocks.updateAutomation).toHaveBeenCalledTimes(1)
    expect(mocks.updateRecipe).toHaveBeenCalledTimes(2)
  })

  it("sends the plan with an edit the user confirms", async () => {
    mocks.updateRecipe.mockResolvedValue({ id: "r1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={edited({
            status: "awaiting_confirmation",
            appliedRecipeId: undefined,
            appliedAt: undefined,
            previous: undefined,
            plan,
          })}
          idempotencyKey="c2"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: "Update workflow" }))
    flush()
    await waitFor(() => expect(mocks.updateRecipe).toHaveBeenCalledTimes(1))
    expect(mocks.updateRecipe.mock.calls[0][0]).toMatchObject({
      id: "r1",
      spec: { plan },
    })
  })

  it("offers no Undo when the card has nothing to put back", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={edited({ previous: {} })}
          idempotencyKey="c1"
        />
      ))
    )
    expect(screen.getByText("Workflow updated")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })

  it("offers no Undo once the workflow has changed again", () => {
    mocks.recipes = [
      {
        id: "r1",
        name: "Weekly house hunt email",
        updatedAt: "2026-10-05T16:30:00.000Z",
      },
    ]
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={edited()} idempotencyKey="c1" />
      ))
    )
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
    expect(screen.queryByText("Workflow updated")).toBeNull()
    expect(
      screen.queryByText("It now emails the shortlist to your work address.")
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Open" })).toBeInTheDocument()
  })
})
