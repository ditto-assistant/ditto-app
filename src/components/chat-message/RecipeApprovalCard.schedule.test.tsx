import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  createRecipe: vi.fn(),
  createAutomation: vi.fn(),
  recordDecision: vi.fn(),
  recipes: undefined as Array<{ id: string; name: string }> | undefined,
  recipeError: null as Error | null,
  automations: undefined as
    | Array<{
        id: string
        enabled: boolean
        executionMode: string
        recipeId: string
        triggerType: string
        cronExpr: string
        timezone: string
      }>
    | undefined,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useRecipe: (id: () => string | undefined) => ({
    isSuccess: false,
    isFetching: false,
    get isError() {
      return !!id() && mocks.recipeError !== null
    },
    get error() {
      return id() ? mocks.recipeError : null
    },
    data: undefined,
  }),
  useRecipesList: () => ({
    isSuccess: true,
    get data() {
      return mocks.recipes && { recipes: mocks.recipes }
    },
  }),
  useCreateRecipe: () => ({
    isPending: false,
    mutate: mocks.createRecipe,
  }),
  useUpdateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteRecipe: () => ({ mutate: vi.fn() }),
  useRunRecipeNow: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeByKey: () => ({ data: undefined, isPending: false }),
  useDecideWorkflowAuthoring: () => vi.fn(),
  useRecordChatCardDecision: () => mocks.recordDecision ?? vi.fn(),
}))

vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: () => ({
    isSuccess: true,
    get data() {
      return mocks.automations && { automations: mocks.automations }
    },
  }),
  useSetAutomationEnabled: () => ({ isPending: false, mutate: vi.fn() }),
  useAutomationByKey: () => ({ data: undefined, isPending: false }),
  useCreateAutomation: () => ({
    isPending: false,
    mutate: mocks.createAutomation,
  }),
  useUpdateAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteAutomation: () => ({ isPending: false, mutate: vi.fn() }),
}))

vi.mock("@/components/recipes/RecipeForm", () => ({
  RecipeForm: () => null,
}))

import {
  __resetSupersededProposals,
  RecipeApprovalCard,
} from "./RecipeApprovalCard"
import type { JSX } from "@solidjs/web"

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
    mocks.recordDecision.mockReset()
    mocks.recipeError = null
    __resetSupersededProposals()
  })

  it("shows the schedule and creates it with its schedule in one click", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={scheduled} idempotencyKey="call-1" />
      ))
    )

    // Plain English, never the raw cron, and labelled as repeating.
    expect(
      screen.getByText("Daily at 9:00 AM (America/New_York)")
    ).toBeInTheDocument()
    expect(screen.getByText("Repeats")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /^save workflow$/i })
    ).toBeInTheDocument()
  })

  // formatCron cannot read ranges, day names or @yearly and would show the raw
  // cron; the backend's summary can, so the card falls back to it.
  it.each([
    ["0 8 * * 1-5", "Weekdays at 8:00 AM (UTC)"],
    ["0 9 * * MON", "Weekly on Mon at 9:00 AM (UTC)"],
    ["@yearly", "Yearly on Jan 1 at 12:00 AM (UTC)"],
    ["@weekly", "Weekly on Sun at 12:00 AM (UTC)"],
  ])("renders %s as plain text, never the raw cron", (cronExpr, summary) => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...scheduled,
            schedule: {
              runMode: "cron" as const,
              cronExpr,
              timezone: "UTC",
              summary,
            },
          }}
          idempotencyKey={`call-cron-${cronExpr}`}
        />
      ))
    )

    expect(screen.getByText(summary)).toBeInTheDocument()
    expect(screen.queryByText(`${cronExpr} (UTC)`)).not.toBeInTheDocument()
  })

  it("names the proposal's inputs by their labels", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...manual,
            spec: {
              ...baseSpec,
              inputSchema: [
                {
                  name: "repo_name",
                  label: "Repository",
                  type: "string" as const,
                  required: true,
                  description: "",
                },
                {
                  name: "max_items",
                  type: "number" as const,
                  required: false,
                  description: "",
                },
              ],
            },
          }}
          idempotencyKey="call-labels"
        />
      ))
    )

    expect(screen.getByText("Repository")).toBeInTheDocument()
    // Saved before labels existed: the name in plain words.
    expect(screen.getByText("Max items")).toBeInTheDocument()
    expect(screen.queryByText(/repo_name|Repo name/)).not.toBeInTheDocument()
  })

  it("says the workflow runs on demand when no schedule was proposed", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={manual} idempotencyKey="call-2" />
      ))
    )

    expect(screen.getByText(/runs when you start it/i)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /save workflow/i })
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

    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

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

    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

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

    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        /workflow created, but the schedule could not be set/i
      )
    )
  })

  // The reported bug: a one-time workflow read as a scheduled one. A single run
  // says so on the card and on the button.
  it("labels a one-time schedule as one time", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...scheduled,
            schedule: {
              runMode: "once" as const,
              runAt: "2099-09-25T14:00:00Z",
              timezone: "UTC",
              summary: "Once on Sep 25, 2099 at 2:00 PM (UTC)",
              recurring: false,
            },
          }}
          idempotencyKey="call-6"
        />
      ))
    )

    expect(screen.getByText("One time")).toBeInTheDocument()
    expect(screen.queryByText("Repeats")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /save workflow/i })
    ).toBeInTheDocument()
  })

  it("records the applied decision with what it created", async () => {
    mocks.createRecipe.mockResolvedValue({ id: "recipe-80" })
    mocks.createAutomation.mockResolvedValue({ id: "auto-80" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={scheduled} idempotencyKey="call-7" />
      ))
    )

    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

    await waitFor(() => expect(mocks.recordDecision).toHaveBeenCalledTimes(1))
    expect(mocks.recordDecision).toHaveBeenCalledWith("call-7", {
      status: "applied",
      recipeId: "recipe-80",
      automationId: "auto-80",
    })
    // A repeat Apply must not stack a second schedule on the same workflow.
    expect(mocks.createAutomation.mock.calls[0][0]).toMatchObject({
      idempotencyKey: "call-7:schedule",
    })
  })

  // The same proposal renders in the transcript and in the attention deck.
  // Applying one must retire the other's button at once.
  it("retires Apply on every surface showing the same proposal", async () => {
    mocks.createRecipe.mockResolvedValue({ id: "recipe-81" })
    mocks.createAutomation.mockResolvedValue({ id: "auto-81" })
    render(
      withQuery(() => (
        <>
          <RecipeApprovalCard proposal={scheduled} idempotencyKey="call-8" />
          <RecipeApprovalCard proposal={scheduled} idempotencyKey="call-8" />
        </>
      ))
    )

    const buttons = screen.getAllByRole("button", {
      name: /save workflow/i,
    })
    expect(buttons).toHaveLength(2)
    fireEvent.click(buttons[0])
    flush()

    await waitFor(() =>
      expect(screen.getAllByText("Workflow saved")).toHaveLength(2)
    )
    expect(
      screen.queryAllByRole("button", { name: /save workflow/i })
    ).toHaveLength(0)
    expect(mocks.createRecipe).toHaveBeenCalledTimes(1)
  })

  it("renders terminal from the status stored in chat history", () => {
    render(
      withQuery(() => (
        <>
          <RecipeApprovalCard
            proposal={{
              ...scheduled,
              status: "applied",
              appliedRecipeId: "recipe-82",
            }}
            idempotencyKey="call-9"
          />
          <RecipeApprovalCard
            proposal={{ ...scheduled, status: "dismissed" }}
            idempotencyKey="call-10"
          />
        </>
      ))
    )

    expect(
      screen.queryByRole("button", { name: /save workflow/i })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Workflow saved")).toBeInTheDocument()
    expect(screen.getByText("Not saved")).toBeInTheDocument()
  })

  // A card scrolled back to, or reloaded from history, is the workflow as it
  // is NOW: paused since, or deleted since, not the proposal it once was.
  it("shows the created workflow's current state, not the proposal", () => {
    const applied = {
      ...scheduled,
      status: "applied",
      appliedRecipeId: "recipe-82",
      appliedAutomationId: "auto-82",
    }
    mocks.recipes = [{ id: "recipe-82", name: "Morning digest" }]
    mocks.automations = [
      {
        id: "auto-82",
        enabled: false,
        executionMode: "recipe",
        recipeId: "recipe-82",
        triggerType: "cron",
        cronExpr: "0 9 * * *",
        timezone: "America/New_York",
      },
    ]
    const view = render(
      withQuery(() => (
        <RecipeApprovalCard proposal={applied} idempotencyKey="call-11" />
      ))
    )
    expect(screen.getByText("Workflow saved")).toBeInTheDocument()
    expect(screen.getByText(/Paused/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Resume/ })).toBeInTheDocument()
    expect(screen.queryByText("Summarize overnight activity")).toBeNull()
    view.unmount()

    mocks.recipes = []
    mocks.recipeError = null
    const pendingVerify = render(
      withQuery(() => (
        <RecipeApprovalCard proposal={applied} idempotencyKey="call-12" />
      ))
    )
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    pendingVerify.unmount()

    mocks.recipeError = new DittoHTTPError(404, "Workflow not found")
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={applied} idempotencyKey="call-12b" />
      ))
    )
    expect(
      screen.getByText("This workflow has been deleted.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Run now|Open/ })).toBeNull()
    mocks.recipes = undefined
    mocks.recipeError = null
    mocks.automations = undefined
  })

  it("records a dismissal", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={scheduled} idempotencyKey="call-11" />
      ))
    )

    fireEvent.click(screen.getByRole("button", { name: "Don't save" }))
    flush()

    expect(mocks.recordDecision).toHaveBeenCalledWith("call-11", {
      status: "dismissed",
    })
    expect(screen.getByText("Not saved")).toBeInTheDocument()
  })

  it("omits maxRuns and expiresAt when absent from the proposal", async () => {
    mocks.createRecipe.mockResolvedValueOnce({ id: "recipe-omit-1" })
    mocks.createAutomation.mockResolvedValueOnce({ id: "auto-omit-1" })

    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={scheduled}
          idempotencyKey="call-omit-budget"
        />
      ))
    )

    fireEvent.click(screen.getByRole("button", { name: /^save workflow$/i }))
    await waitFor(() => expect(mocks.createAutomation).toHaveBeenCalledTimes(1))

    const sent = mocks.createAutomation.mock.calls[0][0] as Record<
      string,
      unknown
    >
    expect(sent).not.toHaveProperty("maxRuns")
    expect(sent).not.toHaveProperty("expiresAt")
    expect(sent).not.toHaveProperty("clearRunBudget")
  })

  it("sanitizes fractional and negative maxRuns proposals before saving", async () => {
    mocks.createRecipe
      .mockResolvedValueOnce({ id: "recipe-frac" })
      .mockResolvedValueOnce({ id: "recipe-neg" })
    mocks.createAutomation
      .mockResolvedValueOnce({ id: "auto-frac" })
      .mockResolvedValueOnce({ id: "auto-neg" })

    const view = render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...scheduled,
            schedule: { ...scheduled.schedule, maxRuns: 2.8 },
          }}
          idempotencyKey="call-frac-budget"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /^save workflow$/i }))
    await waitFor(() => expect(mocks.createAutomation).toHaveBeenCalledTimes(1))
    expect(mocks.createAutomation).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxRuns: 2 })
    )
    view.unmount()

    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...scheduled,
            schedule: { ...scheduled.schedule, maxRuns: -4 },
          }}
          idempotencyKey="call-neg-budget"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /^save workflow$/i }))
    await waitFor(() => expect(mocks.createAutomation).toHaveBeenCalledTimes(2))
    expect(mocks.createAutomation).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxRuns: 0 })
    )
  })

  it("sends explicit clearRunBudget when clearLimit is set", async () => {
    mocks.createRecipe.mockResolvedValueOnce({ id: "recipe-clear" })
    mocks.createAutomation.mockResolvedValueOnce({ id: "auto-clear" })

    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...scheduled,
            schedule: { ...scheduled.schedule, clearLimit: true },
          }}
          idempotencyKey="call-clear-budget"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /^save workflow$/i }))
    await waitFor(() => expect(mocks.createAutomation).toHaveBeenCalledTimes(1))
    expect(mocks.createAutomation).toHaveBeenCalledWith(
      expect.objectContaining({
        maxRuns: 0,
        expiresAt: null,
        clearRunBudget: true,
      })
    )
  })

  it("shows event-specific fallback text when an event proposal has no summary", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...scheduled,
            kind: "recipe_update_proposal" as const,
            recipeId: "r-evt-1",
            scheduleAction: "set",
            schedule: {
              runMode: "event" as const,
            },
          }}
          idempotencyKey="call-event-no-summary"
        />
      ))
    )

    expect(screen.getByText("Runs when an event arrives")).toBeInTheDocument()
    expect(screen.queryByText("Runs on a schedule")).not.toBeInTheDocument()
  })
})
