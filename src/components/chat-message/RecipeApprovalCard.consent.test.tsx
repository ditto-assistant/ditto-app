/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn() }))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({ isPending: false, mutateAsync: mocks.mutateAsync }),
  useUpdateRecipe: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useRecipeByKey: () => ({ data: undefined, isPending: false }),
  useRecordChatCardDecision: () => vi.fn(),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationByKey: () => ({ data: undefined, isPending: false }),
  useCreateAutomation: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateAutomation: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDeleteAutomation: () => ({ isPending: false, mutateAsync: vi.fn() }),
}))
vi.mock("@/components/recipes/RecipeForm", () => ({ RecipeForm: () => null }))

import {
  __resetSupersededProposals,
  RecipeApprovalCard,
} from "./RecipeApprovalCard"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

type Sched = {
  runMode: "cron"
  cronExpr: string
  timezone: string
  summary: string
}

const cronSchedule: Sched = {
  runMode: "cron",
  cronExpr: "0 * * * *",
  timezone: "America/Chicago",
  summary: 'Runs on schedule "0 * * * *" (America/Chicago)',
}

const gatedProposal = (schedule?: Sched) => ({
  kind: "recipe_proposal" as const,
  status: "awaiting_confirmation",
  spec: {
    name: "Hourly AI/ML Paper Digest",
    description: "Fetch and summarize papers",
    steps: [
      {
        name: "Discover Latest AI Paper",
        kind: "agentic" as const,
        goal: "Find a paper",
        allowedTools: ["read_links"],
        autoApproveTools: ["read_links"],
        control: null,
        condition: null,
      },
    ],
    edges: [],
    inputSchema: [],
  },
  stepSummary: ["Find a paper"],
  schedule,
})

describe("RecipeApprovalCard pre-authorization consent", () => {
  beforeEach(() => {
    mocks.mutateAsync.mockReset()
    // Every test here reuses one tool-call id; an Apply in one must not read
    // as already-applied in the next.
    __resetSupersededProposals()
  })

  // "Runs destructive actions automatically" tells a user nothing actionable.
  // The tool names let them judge it.
  it("names the tools that will run unattended", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={gatedProposal()} idempotencyKey="c1" />
      ))
    )
    expect(screen.getByText(/read_links/)).toBeInTheDocument()
    expect(
      screen.getByRole("checkbox", { name: /without asking/i })
    ).toBeChecked()
  })

  it("keeps the pre-authorization when the user leaves it checked", async () => {
    mocks.mutateAsync.mockResolvedValue({ id: "r1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={gatedProposal()} idempotencyKey="c1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /create workflow/i }))
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalled())

    const sent = mocks.mutateAsync.mock.calls[0][0] as {
      steps: { autoApproveTools?: string[] }[]
    }
    expect(sent.steps[0].autoApproveTools).toEqual(["read_links"])
  })

  // Declining must actually strip it from what is saved, not just from the UI.
  it("strips the pre-authorization when the user unchecks it", async () => {
    mocks.mutateAsync.mockResolvedValue({ id: "r1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={gatedProposal()} idempotencyKey="c1" />
      ))
    )
    fireEvent.click(screen.getByRole("checkbox", { name: /without asking/i }))
    fireEvent.click(screen.getByRole("button", { name: /create workflow/i }))
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalled())

    const sent = mocks.mutateAsync.mock.calls[0][0] as {
      steps: { autoApproveTools?: string[] }[]
    }
    expect(sent.steps[0].autoApproveTools).toEqual([])
  })

  it("offers nothing to consent to when no tool needs approval", () => {
    const plain = gatedProposal()
    plain.spec.steps[0].autoApproveTools = []
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={plain} idempotencyKey="c1" />
      ))
    )
    expect(
      screen.queryByRole("checkbox", { name: /without asking/i })
    ).toBeNull()
  })

  // The incident in one sentence: a scheduled workflow whose steps need approval
  // pauses every run and reports "completed" having done nothing. Say so first.
  it("warns that a scheduled workflow will pause when nothing is pre-authorized", () => {
    const plain = gatedProposal(cronSchedule)
    plain.spec.steps[0].autoApproveTools = []
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={plain} idempotencyKey="c1" />
      ))
    )
    expect(screen.getByText(/each run will pause/i)).toBeInTheDocument()
  })

  it("warns as soon as the user declines pre-authorization on a scheduled workflow", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={gatedProposal(cronSchedule)}
          idempotencyKey="c1"
        />
      ))
    )
    expect(screen.queryByText(/each run will pause/i)).toBeNull()
    fireEvent.click(screen.getByRole("checkbox", { name: /without asking/i }))
    expect(screen.getByText(/each run will pause/i)).toBeInTheDocument()
  })

  it("does not warn about pausing for a manual workflow, where the user is present", () => {
    const plain = gatedProposal()
    plain.spec.steps[0].autoApproveTools = []
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={plain} idempotencyKey="c1" />
      ))
    )
    expect(screen.queryByText(/each run will pause/i)).toBeNull()
  })
})
