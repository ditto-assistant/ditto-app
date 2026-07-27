/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createRecipe: vi.fn(),
  createAutomation: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({
    isPending: false,
    mutateAsync: mocks.createRecipe,
  }),
  useUpdateRecipe: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useRecipeByKey: () => ({ data: undefined, isPending: false }),
}))

vi.mock("@/hooks/useAutomations", () => ({
  useCreateAutomation: () => ({
    isPending: false,
    mutateAsync: mocks.createAutomation,
  }),
  useUpdateAutomation: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDeleteAutomation: () => ({ isPending: false, mutateAsync: vi.fn() }),
}))

vi.mock("@/components/recipes/RecipeForm", () => ({
  RecipeForm: () => null,
}))

import { RecipeApprovalCard } from "./RecipeApprovalCard"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const baseSpec = {
  name: "Morning digest",
  description: "Summarize overnight activity",
  steps: [
    {
      name: "Summarize",
      kind: "agentic" as const,
      goal: "Summarize overnight activity",
      allowedTools: [],
      autoApproveTools: [],
      control: null,
      condition: null,
    },
  ],
  edges: [],
  inputSchema: [],
}

const scheduled = {
  kind: "recipe_proposal" as const,
  status: "awaiting_confirmation",
  spec: baseSpec,
  schedule: {
    runMode: "cron" as const,
    cronExpr: "0 9 * * *",
    timezone: "America/New_York",
    summary: 'Runs on schedule "0 9 * * *" (America/New_York)',
  },
  stepSummary: ["Summarize overnight activity"],
}

const manual = {
  kind: "recipe_proposal" as const,
  status: "awaiting_confirmation",
  spec: baseSpec,
  stepSummary: ["Summarize overnight activity"],
}

describe("RecipeApprovalCard scheduling", () => {
  beforeEach(() => {
    mocks.createRecipe.mockReset()
    mocks.createAutomation.mockReset()
  })

  it("shows the schedule and offers to create and schedule in one click", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={scheduled} idempotencyKey="call-1" />
      ))
    )

    expect(screen.getByText(/0 9 \* \* \*/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /create and schedule/i })
    ).toBeInTheDocument()
  })

  it("says the workflow runs on demand when no schedule was proposed", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={manual} idempotencyKey="call-2" />
      ))
    )

    expect(screen.getByText(/runs when you start it/i)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /create workflow/i })
    ).toBeInTheDocument()
  })

  // The whole point of carrying the schedule on the proposal: one Apply
  // produces both the workflow and the row that triggers it.
  it("creates the workflow then the schedule pointing at it", async () => {
    mocks.createRecipe.mockResolvedValue({ id: "recipe-77" })
    mocks.createAutomation.mockResolvedValue({ id: "auto-1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={scheduled} idempotencyKey="call-3" />
      ))
    )

    fireEvent.click(
      screen.getByRole("button", { name: /create and schedule/i })
    )

    await waitFor(() => expect(mocks.createAutomation).toHaveBeenCalledTimes(1))
    expect(mocks.createRecipe).toHaveBeenCalledTimes(1)
    expect(mocks.createAutomation.mock.calls[0][0]).toMatchObject({
      executionMode: "recipe",
      recipeId: "recipe-77",
      triggerType: "cron",
      cronExpr: "0 9 * * *",
      timezone: "America/New_York",
    })
  })

  it("does not create a schedule for a manual workflow", async () => {
    mocks.createRecipe.mockResolvedValue({ id: "recipe-78" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={manual} idempotencyKey="call-4" />
      ))
    )

    fireEvent.click(screen.getByRole("button", { name: /create workflow/i }))

    await waitFor(() => expect(mocks.createRecipe).toHaveBeenCalledTimes(1))
    expect(mocks.createAutomation).not.toHaveBeenCalled()
  })

  // The workflow is already saved at this point, so a generic "failed to create"
  // would be a lie and would invite a duplicate Apply.
  it("reports a stranded workflow when only the schedule fails", async () => {
    mocks.createRecipe.mockResolvedValue({ id: "recipe-79" })
    mocks.createAutomation.mockRejectedValue(new Error("bad cron"))
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={scheduled} idempotencyKey="call-5" />
      ))
    )

    fireEvent.click(
      screen.getByRole("button", { name: /create and schedule/i })
    )

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        /workflow created, but the schedule could not be set/i
      )
    )
  })
})
