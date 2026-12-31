import { fireEvent, render, screen } from "@solidjs/testing-library"
import { TestRouter } from "@/test/renderWithRouter"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"
import type { PersonalPullRequest } from "@/api/github"
import type { RemoteSessionRow } from "@/hooks/useRemoteSessionsDirectory"

const mocks = vi.hoisted(() => ({
  jobs: () => [] as AgentJob[],
  open: vi.fn(),
  showPanel: vi.fn(),
  approve: vi.fn(),
  openRow: vi.fn(),
  openPR: vi.fn(),
  remotePending: false,
  sessions: [] as RemoteSessionRow[],
  review: [] as PersonalPullRequest[],
  desktop: true,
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
  writableActiveGraphTarget: () => ({ kgID: "app_team_owner" }),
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
vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobActions: () => ({ approveJob: mocks.approve }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => false,
}))
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.desktop,
}))
vi.mock("@/hooks/useSessionControl", () => ({
  useHosts: () => ({ hosts: () => [{ online: true }, { online: false }] }),
}))
vi.mock("@/hooks/useRemoteSessionsDirectory", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/hooks/useRemoteSessionsDirectory")
  >()),
  useRemoteSessionsDirectory: () => ({
    rows: () => mocks.sessions,
    sessionForRow: (row: RemoteSessionRow) => row,
    activeThreadId: () => null,
    openRow: mocks.openRow,
    isPending: () => mocks.remotePending,
    query: { isError: false, refetch: vi.fn() },
  }),
}))
vi.mock("@/components/shell/agentPane", () => ({
  useAgentPaneDirectory: () => ({ routers: () => [] }),
}))
vi.mock("./usePersonalPRLists", () => ({
  usePersonalPRLists: () => ({
    enabled: () => true,
    reviewRequested: () => mocks.review,
    authored: () => [],
    conversations: () => [],
    isPending: () => false,
    isError: () => false,
    openingId: () => null,
    open: mocks.openPR,
  }),
}))
vi.mock("./CodeRoutersSection", () => ({ CodeRoutersSection: () => null }))
vi.mock("./codeModeState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./codeModeState")>()),
  selectedCodeTask: () => null,
  showCodeStartPanel: mocks.showPanel,
  openCodeTask: (...args: unknown[]) => mocks.open(...args),
  startCodeTask: vi.fn(),
}))
import {
  codeTaskPrefs,
  updateCodeTaskPrefs,
  updateCodeWorkFilter,
} from "./codeModeState"
import { EMPTY_WORK_FILTER } from "./codeWorkList"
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

const show = () =>
  render(() => (
    <TestRouter routes={[{ path: "/", component: CodeSidebarPanel }]} url="/" />
  ))
const titles = () =>
  [...document.querySelectorAll(".code-work-row .code-work-copy")].map(
    (row) => row.querySelector(".code-work-title")?.textContent
  )
const pick = async (row: string, item: string) => {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: `Options for ${row}` }),
    { button: 0, pointerType: "mouse" }
  )
  const entry = await screen.findByRole("menuitem", { name: item })
  fireEvent.pointerUp(entry, { button: 0, pointerType: "mouse" })
  await fireEvent.click(entry)
}
const named = (title: string, status: AgentJob["status"], day: number) => ({
  ...task(title),
  title,
  status,
  createdAt: `2026-10-0${day}T00:00:00Z`,
  updatedAt: `2026-10-0${day}T00:00:00Z`,
})

beforeEach(() => {
  mocks.jobs = () => []
  mocks.sessions = []
  mocks.review = []
  mocks.remotePending = false
  mocks.desktop = true
  for (const mock of [
    mocks.open,
    mocks.openPR,
    mocks.openRow,
    mocks.showPanel,
    mocks.approve,
  ])
    mock.mockReset()
  updateCodeWorkFilter("owner", "app_team_owner", EMPTY_WORK_FILTER)
  updateCodeTaskPrefs("owner", {
    listSort: "needs",
    pinnedItems: [],
    itemOrder: [],
  })
  flush()
})

describe("one list", () => {
  it("groups every kind by what it needs and keeps finished work folded", async () => {
    mocks.jobs = () => [
      named("Approve me", "awaiting_approval", 3),
      named("Old one", "completed", 1),
    ]
    mocks.review = [
      {
        id: 5,
        repository: "acme/app",
        number: 12,
        title: "Review me",
        state: "open",
        updatedAt: "2026-10-04T00:00:00Z",
      } as PersonalPullRequest,
    ]
    mocks.sessions = [
      {
        threadId: "live",
        title: "On my laptop",
        harness: "codex",
        host: "Laptop",
        online: true,
      } as RemoteSessionRow,
    ]
    show()
    expect(titles()).toEqual(["Review me", "Approve me", "On my laptop"])
    await fireEvent.click(screen.getByRole("button", { name: /^Finished/ }))
    expect(titles()).toContain("Old one")
    await fireEvent.click(screen.getByRole("button", { name: /^Review me/ }))
    expect(mocks.openPR).toHaveBeenCalledOnce()
    await fireEvent.click(screen.getByRole("button", { name: /^On my laptop/ }))
    expect(mocks.openRow).toHaveBeenCalledOnce()
    await pick("Approve me", "Approve")
    expect(mocks.approve).toHaveBeenCalledWith("Approve me")
  })

  it("filters by place, shows it as a chip, and clears it from there", async () => {
    mocks.jobs = () => [named("In the cloud", "running", 1)]
    show()
    await fireEvent.click(
      screen.getByRole("button", { name: "Sort and filter" })
    )
    await fireEvent.click(
      await screen.findByRole("button", {
        name: "Your computers",
        pressed: false,
      })
    )
    expect(titles()).toEqual([])
    expect(screen.getByText("Nothing matches.")).toBeVisible()
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove filter: Your computers" })
    )
    expect(titles()).toEqual(["In the cloud"])
  })

  it("pins a row to the top and unpins it", async () => {
    mocks.jobs = () => [
      named("Newest", "running", 3),
      named("Oldest", "running", 1),
    ]
    show()
    await fireEvent.click(screen.getByRole("button", { name: "Pin Oldest" }))
    flush()
    expect(titles()).toEqual(["Oldest", "Newest"])
    await fireEvent.click(screen.getByRole("button", { name: "Unpin Oldest" }))
    flush()
    expect(titles()).toEqual(["Newest", "Oldest"])
  })

  it("keeps rows a filter hides in place when reordering by hand", async () => {
    mocks.jobs = () => [
      named("A", "running", 4),
      named("B hidden", "running", 3),
      named("C", "running", 2),
    ]
    updateCodeTaskPrefs("owner", { listSort: "manual" })
    show()
    expect(titles()).toEqual(["A", "B hidden", "C"])
    await pick("C", "Move up")
    flush()
    expect(titles()).toEqual(["A", "C", "B hidden"])
    expect(codeTaskPrefs("owner").itemOrder).toEqual([
      "task:A",
      "task:C",
      "task:B hidden",
    ])
  })

  it("opens the same row menu by holding the row on a phone", async () => {
    mocks.desktop = false
    mocks.jobs = () => [named("Hold me", "running", 1)]
    show()
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Hold me/ }))
    expect(
      await screen.findByRole("menuitem", { name: "Pin to top" })
    ).toBeVisible()
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it("opens Your computers from the online count", async () => {
    show()
    await fireEvent.click(
      screen.getByRole("button", { name: "1 of 2 computers online" })
    )
    expect(mocks.showPanel).toHaveBeenCalledWith(
      { uid: "owner", kgID: "app_team_owner" },
      "computers"
    )
  })
})

describe("workflow-created Code tasks", () => {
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
    show()
    await fireEvent.click(screen.getByRole("button", { name: /^Finished/ }))
    const group = screen.getByRole("button", {
      name: /^Daily data-exfiltration audit/,
    })
    expect(group).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.queryByRole("button", { name: /^Audit Backend/ })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /^My manual task/ })
    ).toBeVisible()
    await fireEvent.click(group)
    expect(screen.getByRole("link", { name: "Open workflow" })).toHaveAttribute(
      "href",
      "/ai/workflows?r=audit"
    )
    expect(
      screen.getAllByRole("button", { name: /^Audit Backend/ })
    ).toHaveLength(2)
    // A status refresh must not fold the history the person just opened.
    setJobs([...jobs()])
    flush()
    expect(
      screen.getByRole("button", {
        name: /^Daily data-exfiltration audit/,
      })
    ).toHaveAttribute("aria-expanded", "true")
    await fireEvent.click(
      screen.getAllByRole("button", { name: /^Audit Backend/ })[0]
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
        name: /^Daily data-exfiltration audit/,
      })
    ).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("button", { name: /^Audit Backend/ })).toBeVisible()
  })

  it("says the list is empty only once every source has answered", () => {
    mocks.remotePending = true
    const pending = show()
    expect(screen.queryByText(/Nothing here yet/)).toBeNull()
    pending.unmount()
    mocks.remotePending = false
    show()
    expect(screen.getByText(/Nothing here yet/)).toBeVisible()
  })
})
