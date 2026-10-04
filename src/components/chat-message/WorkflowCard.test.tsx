/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  setEnabled: vi.fn(),
  runNow: vi.fn(),
  automations: [] as Array<{
    id: string
    enabled: boolean
    executionMode: string
    recipeId: string
    triggerType?: string
    cronExpr?: string
    timezone?: string
  }>,
  recipes: [] as
    | Array<{
        id: string
        name?: string
        description?: string
        inputSchema?: Array<{
          name: string
          type: string
          required: boolean
          default?: unknown
          description: string
        }>
      }>
    | undefined,
}))

vi.mock("@/hooks/useAutomations", () => ({
  useSetAutomationEnabled: () => ({
    mutate: mocks.setEnabled,
    isPending: false,
  }),
  useAutomationsList: () => ({
    get data() {
      return { automations: mocks.automations }
    },
  }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRunRecipeNow: () => ({ mutateAsync: mocks.runNow }),
  useRecipesList: () => ({
    get data() {
      return mocks.recipes && { recipes: mocks.recipes }
    },
  }),
}))
vi.mock("@/components/workflows/InlineRunStatus", () => ({
  InlineRunStatus: () => <p>run status</p>,
}))

import { WorkflowCard, WorkflowCardSchema } from "./WorkflowCard"

const renderCard = (raw: Record<string, unknown> = {}) => {
  const card = WorkflowCardSchema.parse({
    kind: "workflow_card",
    recipeId: "r1",
    automationId: "a1",
    name: "Pending Promises",
    kgId: "",
    schedule: "every weekday at 8:00 AM",
    state: "active",
    ...raw,
  })
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <WorkflowCard card={card} />
    </QueryClientProvider>
  ))
}

const schedule = (enabled: boolean) => ({
  id: "a1",
  enabled,
  executionMode: "recipe",
  recipeId: "r1",
})

describe("WorkflowCard", () => {
  beforeEach(() => {
    mocks.setEnabled.mockReset()
    mocks.runNow.mockReset().mockResolvedValue({ id: "run1" })
    mocks.automations = [schedule(true)]
    mocks.recipes = [{ id: "r1" }]
  })

  it("offers Run now, Open and Pause for an active workflow", () => {
    renderCard({ alreadyExists: true })
    expect(screen.getByText("You already have this workflow")).toBeTruthy()
    expect(screen.getByRole("button", { name: /Run now/ })).toBeTruthy()
    expect(screen.getByRole("button", { name: /Open/ })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /Pause/ }))
    expect(mocks.setEnabled).toHaveBeenCalledWith({ id: "a1", enabled: false })
  })

  it("reads paused from the live schedule, not the snapshot", () => {
    mocks.automations = [schedule(false)]
    renderCard({ state: "active" })
    expect(screen.queryByRole("button", { name: /Pause/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Resume/ }))
    expect(mocks.setEnabled).toHaveBeenCalledWith({ id: "a1", enabled: true })
  })

  it("has no Pause for a workflow without a schedule", () => {
    mocks.automations = []
    renderCard({
      state: "manual",
      automationId: undefined,
      schedule: undefined,
    })
    expect(screen.getByText("Runs when you start it")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Pause|Resume/ })).toBeNull()
  })

  it("runs in the chat's workspace", async () => {
    renderCard({ kgId: "kg1" })
    fireEvent.click(screen.getByRole("button", { name: /Run now/ }))
    expect(await screen.findByText("run status")).toBeTruthy()
    expect(mocks.runNow).toHaveBeenCalledWith({ id: "r1", kgId: "kg1" })
  })

  // A saved workflow can require an input nothing has a value for; a run
  // started without it is refused, so the card asks for it first.
  it("asks for a required input before it runs", async () => {
    mocks.recipes = [
      {
        id: "r1",
        inputSchema: [
          { name: "email", type: "string", required: true, description: "" },
          {
            name: "city",
            type: "string",
            required: true,
            default: "Denver",
            description: "",
          },
          { name: "note", type: "string", required: false, description: "" },
        ],
      },
    ]
    renderCard()
    const run = screen.getByRole("button", { name: /Run now/ })
    expect((run as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(run)
    expect(mocks.runNow).not.toHaveBeenCalled()
    // Only the input with no value anywhere is asked for.
    expect(screen.getAllByRole("textbox")).toHaveLength(1)
    fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "sam@example.com" },
    })
    expect((run as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(run)
    expect(await screen.findByText("run status")).toBeTruthy()
    expect(mocks.runNow).toHaveBeenCalledWith({
      id: "r1",
      kgId: "",
      inputs: { email: "sam@example.com" },
    })
  })

  it("says so when the workflow was deleted after the card was drawn", () => {
    mocks.recipes = []
    renderCard()
    expect(screen.getByText("This workflow has been deleted.")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })

  // The workflow exists, so the card's first move is to open it.
  it("leads with Open", () => {
    renderCard({ alreadyExists: true })
    const actions = screen.getAllByRole("button").map((b) => b.textContent)
    expect(actions[0]).toMatch(/^Open/)
  })

  // The card is the workflow as it is now: a rename or a new schedule made on
  // its page after the card was drawn shows here, not the snapshot.
  it("shows the saved workflow's current name and schedule", () => {
    mocks.recipes = [{ id: "r1", name: "Open promises", description: "" }]
    mocks.automations = [
      {
        ...schedule(true),
        triggerType: "cron",
        cronExpr: "30 7 * * 1-5",
        timezone: "America/Denver",
      },
    ]
    renderCard()
    expect(screen.getByText("Open promises")).toBeTruthy()
    expect(screen.queryByText("Pending Promises")).toBeNull()
    expect(
      screen.getByText(/Weekdays at 7:30 AM \(America\/Denver\)/)
    ).toBeTruthy()
  })

  it("heads an applied proposal with what just happened", () => {
    const card = WorkflowCardSchema.parse({
      kind: "workflow_card",
      recipeId: "r1",
      name: "Pending Promises",
      state: "manual",
    })
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowCard card={card} applied="created" />
      </QueryClientProvider>
    ))
    expect(screen.getByText("Workflow created")).toBeTruthy()
  })
})
