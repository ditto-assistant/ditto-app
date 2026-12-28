import { fireEvent, render, screen } from "@solidjs/testing-library"
import { TestRouter } from "@/test/renderWithRouter"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"

const mocks = vi.hoisted(() => ({
  jobs: () => [] as AgentJob[],
  open: vi.fn(),
  onRemoteStatus: null as
    | ((
        status: "pending" | "empty" | "has-sessions" | "stale" | "error"
      ) => void)
    | null,
  emitRemoteStatus(
    status: "pending" | "empty" | "has-sessions" | "stale" | "error"
  ) {
    mocks.onRemoteStatus?.(status)
  },
  onRoutersStatus: null as
    | ((
        status: "pending" | "empty" | "has-routers" | "stale" | "error"
      ) => void)
    | null,
  emitRoutersStatus(
    status: "pending" | "empty" | "has-routers" | "stale" | "error"
  ) {
    mocks.onRoutersStatus?.(status)
  },
}))
vi.mock("./useCodeTasks", () => ({
  useCodeTaskList: () => ({
    jobs: () => mocks.jobs(),
    isError: () => false,
    isLoading: () => false,
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    kgID: "app_team_owner",
    alias: "team/audit",
  }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newAgent: "new" },
  useModal: () => ({ createOpenHandler: () => () => {} }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({}),
}))
vi.mock("@/hooks/useProjects", () => ({
  useProjects: () => ({ byId: () => new Map(), available: () => true }),
}))
vi.mock("./CodeProjectEditor", () => ({ CodeProjectEditor: () => null }))
vi.mock("./CodeRemotePanel", () => ({
  CodeRemoteSessionsSection: (props: {
    onStatusChange?: (
      status: "pending" | "empty" | "has-sessions" | "stale" | "error"
    ) => void
  }) => {
    mocks.onRemoteStatus = props.onStatusChange ?? null
    return null
  },
}))
vi.mock("./CodeRoutersSection", () => ({
  CodeRoutersSection: (props: {
    onStatusChange?: (
      status: "pending" | "empty" | "has-routers" | "stale" | "error"
    ) => void
  }) => {
    mocks.onRoutersStatus = props.onStatusChange ?? null
    return null
  },
}))
vi.mock("./CodePRSidebarSection", () => ({
  CodePRSidebarSection: () => null,
}))
vi.mock("./codeModeState", () => ({
  codeTaskPrefs: () => ({
    view: "repo",
    sort: "recent",
    collapsed: [],
    pinned: [],
    order: [],
  }),
  selectedCodeTask: () => null,
  updateCodeTaskPrefs: vi.fn(),
  openCodeTask: (...args: unknown[]) => mocks.open(...args),
  startCodeTask: vi.fn(),
}))
import { CodeSidebarPanel } from "./CodeSidebarPanel"

function task(id: string, runId?: string): AgentJob {
  return {
    id,
    userId: "owner",
    kgId: "app_team_owner",
    workspaceId: "",
    status: "completed",
    prompt: "## **Audit Backend**\nPrivate task instructions",
    model: "m",
    billingMode: "ditto_tokens",
    timeoutSeconds: 900,
    tools: [],
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostMillicents: 0,
    runtimeSeconds: 0,
    attempt: 1,
    maxAttempts: 1,
    createdAt: "2026-10-26T01:00:00Z",
    updatedAt: "2026-10-26T02:00:00Z",
    ...(runId
      ? {
          workflowId: `fanout-${runId}`,
          workflowSource: {
            recipeId: "audit",
            recipeName: "Daily data-exfiltration audit",
            runId,
            stepId: "scan",
            stepName: "Scan",
          },
        }
      : { title: "My manual task" }),
  }
}

describe("workflow-created Code tasks", () => {
  beforeEach(() => mocks.open.mockClear())
  it.each([
    ["Clear search", 0],
    ["Clear filters", 0],
    ["Clear search", 1],
    ["Clear filters", 1],
  ] as const)(
    "handles focus after %s with click detail %i",
    async (name, detail) => {
      mocks.jobs = () => [task("manual")]
      render(() => (
        <TestRouter
          routes={[{ path: "/", component: CodeSidebarPanel }]}
          url="/"
        />
      ))
      const search = screen.getByRole("searchbox", {
        name: "Search code tasks",
      })
      await fireEvent.input(search, { target: { value: "no matching task" } })
      const clear = screen.getByRole("button", { name })
      clear.focus()
      await fireEvent.click(clear, { detail })
      expect(search).toHaveValue("")
      expect(clear).not.toBeInTheDocument()
      if (detail === 0) expect(search).toHaveFocus()
      else expect(search).not.toHaveFocus()
    }
  )

  it("folds repeated workflow runs, exposes their source and date, and opens the selected task", async () => {
    const [jobs, setJobs] = createSignal([
      task("yesterday", "one"),
      task("today", "two"),
      task("manual"),
    ])
    mocks.jobs = jobs
    render(() => (
      <TestRouter
        routes={[{ path: "/", component: CodeSidebarPanel }]}
        url="/"
      />
    ))
    const group = screen.getByRole("button", {
      name: /Daily data-exfiltration audit\s*Created by workflow/,
    })
    expect(group).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.queryByRole("button", { name: /Audit Backend\s*Workflow run/ })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /My manual task/ })).toBeVisible()
    await fireEvent.click(group)
    expect(screen.getByRole("link", { name: "Open workflow" })).toHaveAttribute(
      "href",
      "/ai/workflows?r=audit"
    )
    expect(
      screen.getAllByRole("button", { name: /Audit Backend\s*Workflow run/ })
    ).toHaveLength(2)
    // A status refresh must not fold the history the person just opened.
    setJobs([...jobs()])
    flush()
    expect(
      screen.getByRole("button", {
        name: /Daily data-exfiltration audit\s*Created by workflow/,
      })
    ).toHaveAttribute("aria-expanded", "true")
    await fireEvent.click(
      screen.getAllByRole("button", { name: /Audit Backend\s*Workflow run/ })[0]
    )
    expect(mocks.open).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowSource: expect.objectContaining({ recipeId: "audit" }),
      }),
      expect.objectContaining({ uid: "owner", kgID: "app_team_owner" }),
      expect.anything()
    )
  })
  it("opens a group with active work automatically", () => {
    mocks.jobs = () => [{ ...task("working", "one"), status: "running" }]
    render(() => (
      <TestRouter
        routes={[{ path: "/", component: CodeSidebarPanel }]}
        url="/"
      />
    ))
    expect(
      screen.getByRole("button", {
        name: /Daily data-exfiltration audit\s*Created by workflow/,
      })
    ).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByRole("button", { name: /Audit Backend\s*Workflow run/ })
    ).toBeVisible()
  })

  it("waits for remote sessions to settle empty before showing the empty-state message", () => {
    mocks.jobs = () => []
    mocks.onRemoteStatus = null
    render(() => (
      <TestRouter
        routes={[{ path: "/", component: CodeSidebarPanel }]}
        url="/"
      />
    ))
    // Pending by default: do not flash "No code tasks yet".
    expect(screen.queryByText(/No code tasks yet/)).toBeNull()

    // Error: do not report an empty directory.
    mocks.emitRemoteStatus("error")
    flush()
    expect(screen.queryByText(/No code tasks yet/)).toBeNull()

    // Settled empty: show empty state.
    mocks.emitRemoteStatus("empty")
    flush()
    expect(screen.getByText(/No code tasks yet/)).toBeVisible()

    // Settled with remote sessions: suppress empty state.
    mocks.emitRemoteStatus("has-sessions")
    flush()
    expect(screen.queryByText(/No code tasks yet/)).toBeNull()

    // Empty remote sessions + routers present: suppress empty state.
    mocks.emitRemoteStatus("empty")
    mocks.emitRoutersStatus("has-routers")
    flush()
    expect(screen.queryByText(/No code tasks yet/)).toBeNull()

    // Empty remote sessions + router directory error: suppress empty state.
    mocks.emitRoutersStatus("error")
    flush()
    expect(screen.queryByText(/No code tasks yet/)).toBeNull()

    // Empty remote sessions + router directory pending: suppress empty state.
    mocks.emitRoutersStatus("pending")
    flush()
    expect(screen.queryByText(/No code tasks yet/)).toBeNull()

    // Both empty: show empty state again.
    mocks.emitRoutersStatus("empty")
    flush()
    expect(screen.getByText(/No code tasks yet/)).toBeVisible()
  })
})
