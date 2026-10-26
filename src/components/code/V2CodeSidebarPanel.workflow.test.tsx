import { fireEvent, render, screen } from "@solidjs/testing-library"
import { MemoryRouter, Route } from "@solidjs/router"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"

const mocks = vi.hoisted(() => ({
  jobs: () => [] as AgentJob[],
  open: vi.fn(),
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
vi.mock("./V2CodeProjectEditor", () => ({ V2CodeProjectEditor: () => null }))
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
import { V2CodeSidebarPanel } from "./V2CodeSidebarPanel"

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
  it("folds repeated workflow runs, exposes their source and date, and opens the selected task", async () => {
    const [jobs, setJobs] = createSignal([
      task("yesterday", "one"),
      task("today", "two"),
      task("manual"),
    ])
    mocks.jobs = jobs
    render(() => (
      <MemoryRouter>
        <Route path="/" component={() => <V2CodeSidebarPanel />} />
      </MemoryRouter>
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
      "/ai/workflows?id=audit&graph=team%2Faudit"
    )
    expect(
      screen.getAllByRole("button", { name: /Audit Backend\s*Workflow run/ })
    ).toHaveLength(2)
    // A status refresh must not fold the history the person just opened.
    setJobs([...jobs()])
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
      <MemoryRouter>
        <Route path="/" component={() => <V2CodeSidebarPanel />} />
      </MemoryRouter>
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
})
