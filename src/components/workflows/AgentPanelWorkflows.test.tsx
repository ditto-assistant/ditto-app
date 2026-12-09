import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Automation } from "@/api/automations"
import type { Recipe } from "@/api/recipes"
import { AgentPanelWorkflows } from "./AgentPanelWorkflows"

const mocks = vi.hoisted(() => ({
  recipes: [] as Recipe[],
  automations: [] as Automation[],
  mainAutomations: undefined as Automation[] | undefined,
  recipesPending: false,
  recipesError: false,
  automationsPending: false,
  automationsError: false,
  mainAutomationsPending: false,
  mainAutomationsError: false,
  openWorkflowTarget: vi.fn(),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useRecipesList: () => ({
    get isPending() {
      return mocks.recipesPending
    },
    get isError() {
      return mocks.recipesError
    },
    get isSuccess() {
      return !mocks.recipesPending && !mocks.recipesError
    },
    isRefetchError: false,
    get data() {
      return mocks.recipesPending || mocks.recipesError
        ? undefined
        : { recipes: mocks.recipes }
    },
  }),
}))

vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: () => ({
    get isPending() {
      return mocks.automationsPending
    },
    get isError() {
      return mocks.automationsError
    },
    get isSuccess() {
      return !mocks.automationsPending && !mocks.automationsError
    },
    isRefetchError: false,
    get data() {
      return mocks.automationsPending || mocks.automationsError
        ? undefined
        : { automations: mocks.automations }
    },
  }),
  useMainAutomationsList: () => ({
    get isPending() {
      return mocks.mainAutomationsPending
    },
    get isError() {
      return mocks.mainAutomationsError
    },
    get isSuccess() {
      return !mocks.mainAutomationsPending && !mocks.mainAutomationsError
    },
    isRefetchError: false,
    get data() {
      return mocks.mainAutomationsPending || mocks.mainAutomationsError
        ? undefined
        : { automations: mocks.mainAutomations ?? mocks.automations }
    },
  }),
}))

vi.mock("./workflowNavigation", () => ({
  openWorkflowTarget: (...args: unknown[]) => mocks.openWorkflowTarget(...args),
}))

function recipeFixture(overrides: Partial<Recipe> = {}): Recipe {
  return {
    id: "rec-1",
    userId: "user-1",
    name: "Daily summary",
    description: "",
    enabled: true,
    status: "active",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-07T10:00:00Z",
    steps: [],
    edges: [],
    inputSchema: [],
    lastRunAt: "2026-12-07T09:00:00Z",
    lastRunStatus: "completed",
    lastRunOutcome: "ok",
    pendingActionsCount: 0,
    issues: [],
    ...overrides,
  }
}

function automationFixture(overrides: Partial<Automation> = {}): Automation {
  return {
    id: "auto-1",
    userId: "user-1",
    kgId: "",
    name: "Daily summary",
    description: "",
    enabled: true,
    status: "active",
    triggerType: "cron",
    cronExpr: "0 9 * * *",
    timezone: "UTC",
    runAt: null,
    nextRunAt: "2026-12-08T09:00:00Z",
    lastRunAt: "2026-12-07T09:00:00Z",
    lastRunStatus: "completed",
    attention: "",
    attentionDetail: "",
    failingSince: null,
    executionMode: "recipe",
    goal: "",
    script: "",
    model: "",
    recipeId: "rec-1",
    allowedTools: [],
    autoApproveTools: [],
    maxCostMillicents: 0,
    timeoutSeconds: 180,
    maxToolCalls: 64,
    maxTurns: 8,
    budgetMillicents: 0,
    spentMillicents: 0,
    maxRuns: 0,
    runCount: 3,
    consecutiveFailures: 0,
    disableOnFailureCount: 0,
    startAt: null,
    expiresAt: null,
    concurrencyPolicy: "skip",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-07T10:00:00Z",
    ...overrides,
  }
}

describe("AgentPanelWorkflows", () => {
  beforeEach(() => {
    mocks.recipes = []
    mocks.automations = []
    mocks.mainAutomations = undefined
    mocks.recipesPending = false
    mocks.recipesError = false
    mocks.automationsPending = false
    mocks.automationsError = false
    mocks.mainAutomationsPending = false
    mocks.mainAutomationsError = false
    mocks.openWorkflowTarget.mockReset()
  })

  it("renders owned workflows with name, state, schedule, last run status, and read-only links", async () => {
    const onNavigate = vi.fn()
    mocks.recipes = [
      recipeFixture({
        id: "rec-scheduled",
        name: "Daily summary",
        owner: { agentUserId: "user-1", agentId: "agent-research" },
        lastRunStatus: "completed",
        updatedAt: "2026-12-07T12:00:00Z",
      }),
      recipeFixture({
        id: "rec-manual",
        name: "On-demand audit",
        author: {
          kind: "agent",
          agentUserId: "user-1",
          agentId: "agent-research",
        },
        lastRunStatus: "failed",
        updatedAt: "2026-12-07T11:00:00Z",
      }),
      recipeFixture({
        id: "rec-other",
        name: "Other agent job",
        owner: { agentUserId: "user-1", agentId: "agent-other" },
      }),
    ]
    mocks.automations = [
      automationFixture({
        id: "auto-scheduled",
        name: "Daily summary",
        recipeId: "rec-scheduled",
        cronExpr: "0 9 * * *",
        timezone: "UTC",
        updatedAt: "2026-12-07T12:00:00Z",
      }),
    ]

    render(() => (
      <AgentPanelWorkflows agentId="agent-research" onNavigate={onNavigate} />
    ))

    const list = screen.getByRole("list", { name: "Owned workflows" })
    const links = within(list).getAllByRole("link")
    expect(links).toHaveLength(2)
    expect(screen.queryByText("Other agent job")).not.toBeInTheDocument()

    const scheduledLink = screen.getByTestId(
      "agent-panel-workflow-rec-scheduled"
    )
    expect(scheduledLink).toHaveAttribute(
      "href",
      "/settings/workflows?a=auto-scheduled"
    )
    expect(
      within(scheduledLink).getByTestId("agent-panel-workflow-state")
    ).toHaveTextContent("Active")
    expect(
      within(scheduledLink).getByTestId("agent-panel-workflow-schedule")
    ).toHaveTextContent("Daily at 9:00 AM (UTC)")
    expect(
      within(scheduledLink).getByTestId("agent-panel-workflow-last-run")
    ).toHaveTextContent("Completed")

    const manualLink = screen.getByTestId("agent-panel-workflow-rec-manual")
    expect(manualLink).toHaveAttribute(
      "href",
      "/settings/workflows?r=rec-manual"
    )
    expect(
      within(manualLink).getByTestId("agent-panel-workflow-schedule")
    ).toHaveTextContent("Runs on demand")
    expect(
      within(manualLink).getByTestId("agent-panel-workflow-last-run")
    ).toHaveTextContent("Failed")

    // Read-only: no mutation controls are rendered.
    expect(screen.queryAllByRole("button")).toHaveLength(0)

    await fireEvent.click(scheduledLink)
    expect(mocks.openWorkflowTarget).toHaveBeenCalledWith({
      automationId: "auto-scheduled",
    })
    expect(onNavigate).toHaveBeenCalledTimes(1)

    await fireEvent.click(manualLink)
    expect(mocks.openWorkflowTarget).toHaveBeenLastCalledWith({
      recipeId: "rec-manual",
    })
    expect(onNavigate).toHaveBeenCalledTimes(2)
  })

  it("shows empty, loading, and error states cleanly", () => {
    const { unmount } = render(() => (
      <AgentPanelWorkflows agentId="agent-research" />
    ))
    expect(screen.getByText("No workflows yet")).toBeVisible()
    unmount()

    mocks.recipesPending = true
    const loadingView = render(() => (
      <AgentPanelWorkflows agentId="agent-research" />
    ))
    expect(screen.getByRole("status")).toHaveTextContent("Loading workflows...")
    loadingView.unmount()

    mocks.recipesPending = false
    mocks.recipesError = true
    const errorView = render(() => (
      <AgentPanelWorkflows agentId="agent-research" />
    ))
    expect(screen.getByText("Workflows could not be loaded")).toBeVisible()
    errorView.unmount()

    mocks.recipesError = false
    mocks.recipes = [
      recipeFixture({
        id: "rec-wait",
        name: "Daily summary",
        owner: { agentUserId: "user-1", agentId: "agent-research" },
      }),
    ]
    mocks.mainAutomationsPending = true
    const autoPendingView = render(() => (
      <AgentPanelWorkflows agentId="agent-research" />
    ))
    expect(screen.getByRole("status")).toHaveTextContent("Loading workflows...")
    expect(screen.queryByText("Daily summary")).not.toBeInTheDocument()
    autoPendingView.unmount()

    mocks.mainAutomationsPending = false
    mocks.automationsError = true
    const autoErrorView = render(() => (
      <AgentPanelWorkflows agentId="agent-research" />
    ))
    expect(screen.getByText("Workflows could not be loaded")).toBeVisible()
    expect(screen.queryByText("Daily summary")).not.toBeInTheDocument()
    autoErrorView.unmount()

    // Error takes precedence over loading when one query fails while another is pending.
    mocks.automationsError = true
    mocks.mainAutomationsPending = true
    render(() => <AgentPanelWorkflows agentId="agent-research" />)
    expect(screen.getByText("Workflows could not be loaded")).toBeVisible()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    expect(screen.queryByText("Daily summary")).not.toBeInTheDocument()
  })
})
