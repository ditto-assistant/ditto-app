/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RecipeRun, WorkflowStatus } from "@/api/recipes"
import { DittoHTTPError } from "@/types/errors"
import { newestLastRun, WorkflowStatusCard } from "./WorkflowStatusCard"

const mocks = vi.hoisted(() => ({
  requestThread: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/i18n", () => ({
  msg: (s: string) => s,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    vars
      ? text.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? ""))
      : text,
  T: (props: { children: unknown }) => props.children,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "kg-1",
    ready: true,
    canWrite: true,
  }),
  useActiveGraphKgID: () => () => "kg-1",
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestThread: mocks.requestThread,
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))

const sampleStatus: WorkflowStatus = {
  recipeId: "rec-1",
  name: "Pushy sender triage",
  description: "Morning inbox triage",
  kgId: "kg-1",
  status: "active",
  enabled: true,
  owner: {
    agentId: "agent-triage",
    agentUserId: "u1",
    name: "Triage Agent",
    avatar: "",
    mainThreadId: "thread-triage-main",
  },
  routing: {
    destination: {
      kind: "owner_thread",
      sessionId: "thread-triage-main",
      label: "Triage Agent chat",
      href: "/chat/thread-triage-main",
    },
    wake: {
      mode: "on_action_needed",
      allowStepOverride: true,
    },
  },
  lastRun: {
    runId: "run-99",
    trigger: "schedule",
    status: "awaiting_approval",
    outcome: null,
    startedAt: "2026-12-05T07:00:00Z",
    finishedAt: null,
    createdAt: "2026-12-05T07:00:00Z",
    wokeAgent: true,
    deliveredDestinationKind: "owner_thread",
    deliveredSessionId: "thread-triage-main",
    deliveredPairId: "pair-1",
    deliveredMessageId: "",
    deliveredHref: "/chat/thread-triage-main",
    runHref: "/settings/workflows?r=rec-1&run=run-99",
  },
  nextRunAt: "2026-12-06T07:00:00Z",
  scheduleState: "active",
  pendingApprovals: [
    {
      id: "act-1",
      source: "recipe_action",
      recipeRunId: "run-99",
      stepName: "draft-reply",
      toolName: "gmail_create_draft",
      summary: "Create draft reply to Alex",
      createdAt: "2026-12-05T07:00:05Z",
      chatHref: "/chat/thread-triage-main",
    },
  ],
  health: {
    failingSince: null,
    consecutiveFailures: 1,
    attention: "",
    attentionDetail: "",
  },
  recentFailures: [
    {
      runId: "run-98",
      trigger: "schedule",
      errorMessage: "temporary timeout",
      failureCode: "timeout",
      startedAt: "2026-12-04T07:00:00Z",
      finishedAt: "2026-12-04T07:00:30Z",
      createdAt: "2026-12-04T07:00:00Z",
      deliveredHref: "",
      runHref: "/settings/workflows?r=rec-1&run=run-98",
    },
  ],
}

beforeEach(() => {
  mocks.requestThread.mockReset()
  mocks.fetchDittoAPIOrThrow.mockReset()
  mocks.fetchDittoAPIOrThrow.mockResolvedValue(sampleStatus)
})

afterEach(cleanup)

describe("WorkflowStatusCard", () => {
  it.each([
    ["main", "Main Agent", "Ditto"],
    ["main:app_team_u1", "Main Ditto", "Ditto"],
    ["main", "Charles", "Charles"],
    ["agent-triage", "Triage Agent", "Triage Agent"],
    ["agent-triage", "", "agent-triage"],
  ])("names owner %s (%s) as %s", async (agentId, name, label) => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      ...sampleStatus,
      owner: { ...sampleStatus.owner, agentId, name },
      routing: {
        ...sampleStatus.routing,
        destination: {
          ...sampleStatus.routing.destination,
          kind: "owner_thread",
          label: name,
        },
      },
    })
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowStatusCard recipeId="rec-1" />
      </QueryClientProvider>
    ))
    expect(
      (await screen.findByTestId("workflow-status-owner-link")).textContent
    ).toBe(label)
    // The owner link and "delivers to its chat" use the same name.
    expect(screen.getAllByText(label)).toHaveLength(2)
  })

  it("renders owner, routing, woke last run, pending approvals, and recent failures via real QueryClient", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const onSelectRun = vi.fn()

    render(() => (
      <QueryClientProvider client={queryClient}>
        <WorkflowStatusCard recipeId="rec-1" onSelectRun={onSelectRun} />
      </QueryClientProvider>
    ))

    await waitFor(() => {
      expect(screen.getByTestId("workflow-status-card")).toBeTruthy()
    })

    // Clicking owner opens owner's main chat thread.
    fireEvent.click(screen.getByTestId("workflow-status-owner-link"))
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "kg-1",
      sessionId: "thread-triage-main",
    })

    // Woke badge is displayed and clicking last run opens delivered chat href.
    expect(screen.getByTestId("workflow-status-woke-badge")).toBeTruthy()
    fireEvent.click(screen.getByTestId("workflow-status-last-run-btn"))
    expect(mocks.requestThread).toHaveBeenCalledTimes(2)

    // Pending approvals card links directly to owning agent's chat.
    expect(screen.getByText("Create draft reply to Alex")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Review in chat" }))
    expect(mocks.requestThread).toHaveBeenCalledTimes(3)

    // Recent failure Inspect opens run detail.
    fireEvent.click(screen.getByRole("button", { name: "Inspect" }))
    expect(onSelectRun).toHaveBeenCalledWith("run-98")
  })

  it.each([
    [1, "1 failed run"],
    [2, "2 consecutive failures"],
  ])("says %s failures in a row as %s", async (count, label) => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      ...sampleStatus,
      health: { ...sampleStatus.health, consecutiveFailures: count },
    })
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowStatusCard recipeId="rec-1" />
      </QueryClientProvider>
    ))
    expect(await screen.findByText(label)).toBeTruthy()
  })

  it("numbers steps from one in recent failures and the error in the badge", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      ...sampleStatus,
      health: {
        ...sampleStatus.health,
        attention: "paused_failures",
        attentionDetail: "step 1 (Send) failed: refused",
      },
      recentFailures: [
        {
          ...sampleStatus.recentFailures[0],
          errorMessage: "step 0 (Step 1) failed: boom",
        },
      ],
    })
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowStatusCard recipeId="rec-1" />
      </QueryClientProvider>
    ))
    expect(
      await screen.findByText("step 2 (Send) failed: refused")
    ).toBeTruthy()
    // DITTO-5318: the reason wraps instead of being cut off on one line.
    const failures = screen.getByTestId("workflow-status-recent-failures")
    expect(failures.querySelector(".truncate")).toBeNull()
    expect(screen.getByText(/· step 1 \(Step 1\) failed: boom/)).toBeTruthy()
  })

  // DITTO-5128: failures of one workflow looked the same.
  it("says what each recent failure was given", async () => {
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowStatusCard
          recipeId="rec-1"
          inputsFor={(id) => (id === "run-98" ? "City: Boston" : "")}
        />
      </QueryClientProvider>
    ))
    expect(await screen.findByText(/City: Boston/)).toBeTruthy()
  })

  it("reads again when the page's runs or schedules change, keeping the last answer if that fails", async () => {
    const scheduled = {
      ...sampleStatus,
      lastRun: null,
      pendingApprovals: [],
      scheduleState: "active",
    }
    mocks.fetchDittoAPIOrThrow.mockResolvedValue(scheduled)
    const client = new QueryClient()
    const [basis, setBasis] = createSignal<string | undefined>(undefined)
    render(() => (
      <QueryClientProvider client={client}>
        <WorkflowStatusCard recipeId="rec-1" basis={basis()} scheduleDone />
      </QueryClientProvider>
    ))
    expect(await screen.findByText("Not run yet")).toBeTruthy()
    // The page's own first answers are not a change.
    setBasis("no runs")
    flush()
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)

    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      ...sampleStatus,
      scheduleState: "paused",
      nextRunAt: null,
    })
    setBasis("one run")
    flush()
    expect(await screen.findByText("Finished")).toBeTruthy()
    expect(screen.queryByText("Not run yet")).toBeNull()

    mocks.fetchDittoAPIOrThrow.mockRejectedValue(
      // One the query does not retry, so the test needn't wait for that.
      new DittoHTTPError(401, "signed out")
    )
    setBasis("two runs")
    flush()
    await waitFor(() =>
      expect(client.getQueryCache().getAll()[0].state.status).toBe("error")
    )
    flush()
    expect(screen.getByText("Finished")).toBeTruthy()
  })

  it("says a schedule that reached its limit is completed", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      ...sampleStatus,
      scheduleState: "completed_by_limit",
      nextRunAt: null,
    })
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowStatusCard recipeId="rec-1" />
      </QueryClientProvider>
    ))
    expect(await screen.findByText("Completed")).toBeTruthy()
    expect(screen.queryByText("Runs on demand")).toBeNull()
  })
})

// DITTO-5394: Status said "Not run yet" above a Run history with the run in it.
describe("the last run, next to the page's run history", () => {
  const listed = (over: Partial<RecipeRun> = {}) =>
    ({
      id: "run-100",
      status: "completed",
      createdAt: "2026-12-05T08:00:00Z",
      finishedAt: "2026-12-05T08:00:10Z",
      ...over,
    }) as RecipeRun

  it("names the run the history already has", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      ...sampleStatus,
      lastRun: null,
    })
    const onSelectRun = vi.fn()
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowStatusCard
          recipeId="rec-1"
          latestRun={listed()}
          onSelectRun={onSelectRun}
        />
      </QueryClientProvider>
    ))
    fireEvent.click(await screen.findByTestId("workflow-status-last-run-btn"))
    expect(onSelectRun).toHaveBeenCalledWith("run-100")
    expect(screen.queryByText("Not run yet")).toBeNull()
  })

  it("keeps its own answer unless the history is newer", () => {
    const own = sampleStatus.lastRun!
    expect(newestLastRun(own, undefined)).toBe(own)
    expect(newestLastRun(null, undefined)).toBeUndefined()
    expect(newestLastRun(own, listed())?.runId).toBe("run-100")
    expect(
      newestLastRun(own, listed({ createdAt: "2026-12-04T07:00:00Z" }))
    ).toBe(own)
    // The same run, which the history has seen end.
    const ended = newestLastRun(own, listed({ id: "run-99" }))
    expect(ended).toMatchObject({ status: "completed", wokeAgent: true })
    const ownEnded = { ...own, finishedAt: "2026-12-05T07:01:00Z" }
    expect(
      newestLastRun(ownEnded, listed({ id: "run-99", finishedAt: null }))
    ).toBe(ownEnded)
  })
})
