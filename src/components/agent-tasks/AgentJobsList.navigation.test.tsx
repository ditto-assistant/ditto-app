import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush, Loading, Show } from "solid-js"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"
import type { AgentWorkflow } from "@/api/agentWorkflows"
import {
  mainSurface,
  requestAgentTasks,
  requestFiles,
} from "@/hooks/useHomeScreen"
import {
  requestAgentTask,
  requestedAgentTask,
} from "@/hooks/useAgentTaskNavigation"
import { AgentJobsList } from "./AgentJobsList"

const mocks = vi.hoisted(() => ({
  jobs: (): AgentJob[] => [],
  workflows: (): AgentWorkflow[] => [],
  scope: (): { uid: string; kgID: string } => ({ uid: "", kgID: "" }),
  writable: (): boolean => true,
  jobsQuery: null as null | (() => unknown),
  openNewAgent: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.scope().uid }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    kgID: mocks.scope().kgID,
    ready: true,
    canWrite: true,
  }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => mocks.writable(),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newAgent: "new-agent" },
  useModal: () => ({ createOpenHandler: () => mocks.openNewAgent }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobsList: () =>
    mocks.jobsQuery?.() ?? {
      status: "success",
      isPending: false,
      isSuccess: true,
      isRefetchError: false,
      isLoading: false,
      get data() {
        return { jobs: mocks.jobs() }
      },
    },
  useAgentJobDetail: (id: () => string | undefined) => ({
    status: "success",
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    isLoading: false,
    get data() {
      return mocks.jobs().find((job) => job.id === id())
    },
  }),
  useAgentJobActions: () => ({
    approveJob: vi.fn(),
    deleteJob: vi.fn(),
    cancelJob: vi.fn(),
  }),
}))
vi.mock("@/hooks/useAgentWorkflows", () => ({
  useAgentWorkflowsList: () => ({
    status: "success",
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    isLoading: false,
    get data() {
      return { workflows: mocks.workflows() }
    },
  }),
  useAgentWorkflowDetail: (id: () => string | undefined) => ({
    status: "success",
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    isLoading: false,
    get data() {
      return mocks.workflows().find((workflow) => workflow.id === id())
    },
  }),
  useAgentWorkflowActions: () => ({
    approveWorkflow: vi.fn(),
    cancelWorkflow: vi.fn(),
  }),
}))
vi.mock("./AgentJobDetail", () => ({
  AgentJobDetail: (props: {
    job: AgentJob
    onBack: () => void
    backLabel?: string
  }) => (
    <section aria-label={`Job ${props.job.id}`}>
      <button type="button" onClick={props.onBack}>
        {props.backLabel ?? "Back to tasks"}
      </button>
    </section>
  ),
}))
vi.mock("./AgentWorkflowDetail", () => ({
  AgentWorkflowDetail: (props: {
    workflow: AgentWorkflow
    onBack: () => void
    onSelectJob?: (jobId: string) => void
  }) => (
    <section aria-label={`Workflow ${props.workflow.id}`}>
      <button type="button" onClick={props.onBack}>
        Back to tasks
      </button>
      {props.workflow.jobIds.map((id) => (
        <button
          type="button"
          data-part-job-id={id}
          onClick={() => props.onSelectJob?.(id)}
        >
          Open part {id}
        </button>
      ))}
    </section>
  ),
}))
vi.mock("./AgentJobCard", () => ({
  AgentJobCard: (props: {
    job: AgentJob
    onClick: () => void
    onDelete: (jobId: string) => Promise<void>
  }) => (
    <>
      <button type="button" onClick={props.onClick}>
        Open job {props.job.id}
      </button>
      <button type="button" onClick={() => void props.onDelete(props.job.id)}>
        Delete job {props.job.id}
      </button>
    </>
  ),
}))
vi.mock("./AgentWorkflowCard", () => ({
  AgentWorkflowCard: (props: {
    workflow: AgentWorkflow
    onClick: () => void
  }) => (
    <button type="button" onClick={props.onClick}>
      Open workflow {props.workflow.id}
    </button>
  ),
}))

let scopeSequence = 0

function renderLifecycle() {
  return render(() => (
    <>
      <button type="button" onClick={() => requestFiles()}>
        Folders destination
      </button>
      <button type="button" onClick={requestAgentTasks}>
        Tasks destination
      </button>
      <Show when={mainSurface() === "agent-tasks"}>
        <AgentJobsList />
      </Show>
    </>
  ))
}

async function leaveAndReturn() {
  await fireEvent.click(
    screen.getByRole("button", { name: "Folders destination" })
  )
  flush()
  expect(screen.queryByRole("button", { name: "New task" })).toBeNull()
  await fireEvent.click(
    screen.getByRole("button", { name: "Tasks destination" })
  )
}

describe("task detail dismissal across surface lifecycles", () => {
  beforeEach(() => {
    sessionStorage.clear()
    const [scope] = createSignal({
      uid: `dismissal-${++scopeSequence}`,
      kgID: "kg-a",
    })
    mocks.scope = scope
    mocks.jobs = () => []
    mocks.workflows = () => []
    mocks.writable = () => true
    mocks.jobsQuery = null
    mocks.openNewAgent.mockReset()
    mocks.confirm.mockReset()
    requestAgentTasks()
    flush()
  })

  it("keeps the Tasks controls mounted through a cold query and a pending reset", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    let resolve!: (data: { jobs: AgentJob[] }) => void
    let request = new Promise<{ jobs: AgentJob[] }>((done) => {
      resolve = done
    })
    mocks.jobsQuery = () =>
      useQuery(() => ({
        queryKey: ["task-queue-reset"],
        queryFn: () => request,
      }))
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<div>Tasks suspended</div>}>
          <AgentJobsList />
        </Loading>
      </QueryClientProvider>
    ))
    flush()
    expect(screen.getByRole("button", { name: "New task" })).toBeInTheDocument()
    flush()
    expect(screen.queryByText("Tasks suspended")).toBeNull()
    resolve({
      jobs: [
        { id: "loaded", status: "completed", title: "Launch" } as AgentJob,
      ],
    })
    const search = await screen.findByRole("searchbox", {
      name: "Search recent tasks",
    })
    fireEvent.input(search, { target: { value: "Launch" } })
    flush()
    search.focus()
    request = new Promise(() => {})
    void client.resetQueries({ queryKey: ["task-queue-reset"] })
    await waitFor(() =>
      expect(client.getQueryState(["task-queue-reset"])?.status).toBe("pending")
    )
    flush()
    expect(screen.queryByText("Tasks suspended")).toBeNull()
    flush()
    expect(screen.getByRole("searchbox", { name: "Search recent tasks" })).toBe(
      search
    )
    flush()
    expect(search).toHaveFocus()
    client.clear()
  })

  it.each(["search", "status"])(
    "does not let polling override a %s filter",
    async (filter) => {
      const [jobs, setJobs] = createSignal<AgentJob[]>([
        { id: "finished", status: "completed", title: "Launch" } as AgentJob,
      ])
      const [workflows, setWorkflows] = createSignal<AgentWorkflow[]>([])
      mocks.jobs = jobs
      mocks.workflows = workflows
      render(() => <AgentJobsList />)
      if (filter === "search") {
        fireEvent.input(
          screen.getByRole("searchbox", { name: "Search recent tasks" }),
          { target: { value: "Launch" } }
        )
        flush()
      } else {
        const status = screen.getByRole("button", { name: /^Task status/ })
        status.focus()
        fireEvent.keyDown(status, { key: "ArrowDown" })
        flush()
        const completed = await screen.findByRole("menuitemradio", {
          name: "Completed",
        })
        completed.focus()
        fireEvent.keyDown(completed, { key: "Enter" })
        flush()
      }
      const runningJob = {
        id: "background-job",
        status: "running",
        title: "Other",
        kgId: "kg-a",
      } as AgentJob
      const runningWorkflow = {
        id: "background-workflow",
        status: "running",
        goal: "Other",
        kgId: "kg-a",
        jobIds: [],
      } as unknown as AgentWorkflow
      setJobs((old) => [...old, runningJob])
      flush()
      setWorkflows([runningWorkflow])
      flush()
      expect(
        screen.queryByRole("region", { name: "Job background-job" })
      ).toBeNull()
      flush()
      expect(
        screen.queryByRole("region", { name: "Workflow background-workflow" })
      ).toBeNull()
      flush()
      expect(
        screen.getByRole("searchbox", { name: "Search recent tasks" })
      ).toBeInTheDocument()
      fireEvent.click(
        screen.getByRole("button", { name: "Clear task filters" })
      )
      flush()
      setWorkflows([])
      flush()
      setJobs([{ ...runningJob, id: "new-unfiltered-job" }])
      flush()
      expect(
        screen.getByRole("region", { name: "Job new-unfiltered-job" })
      ).toBeInTheDocument()
    }
  )

  it("does not open a task first seen under a filter after the filter is cleared", () => {
    const [jobs, setJobs] = createSignal<AgentJob[]>([
      { id: "finished", status: "completed", title: "Launch" } as AgentJob,
    ])
    const [workflows, setWorkflows] = createSignal<AgentWorkflow[]>([])
    mocks.jobs = jobs
    mocks.workflows = workflows
    render(() => <AgentJobsList />)
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search recent tasks" }),
      { target: { value: "Launch" } }
    )
    flush()
    setJobs((old) => [
      ...old,
      {
        id: "background-job",
        status: "running",
        title: "Other",
        kgId: "kg-a",
      } as AgentJob,
    ])
    flush()
    setWorkflows([
      {
        id: "background-workflow",
        status: "running",
        goal: "Other",
        kgId: "kg-a",
        jobIds: [],
      } as unknown as AgentWorkflow,
    ])
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Clear task filters" }))
    flush()
    // A later poll returns the same running tasks as fresh objects.
    setWorkflows((old) => old.map((workflow) => ({ ...workflow })))
    flush()
    setJobs((old) => old.map((job) => ({ ...job })))
    flush()
    expect(
      screen.queryByRole("region", { name: "Job background-job" })
    ).toBeNull()
    flush()
    expect(
      screen.queryByRole("region", { name: "Workflow background-workflow" })
    ).toBeNull()
    flush()
    expect(
      screen.getByRole("searchbox", { name: "Search recent tasks" })
    ).toBeInTheDocument()
  })

  it("finds a workflow by a child job title or prompt without crossing fields", () => {
    mocks.jobs = () => [
      {
        id: "child",
        status: "completed",
        title: "Fix crash on save",
        prompt: "login page styling",
      } as AgentJob,
    ]
    mocks.workflows = () => [
      {
        id: "parent",
        status: "completed",
        goal: "Release readiness",
        jobIds: ["child"],
      } as AgentWorkflow,
    ]
    render(() => <AgentJobsList />)
    const search = screen.getByRole("searchbox", {
      name: "Search recent tasks",
    })
    for (const term of ["crash on save", "login page"]) {
      fireEvent.input(search, { target: { value: term } })
      flush()
      expect(
        screen.getByRole("button", { name: "Open workflow parent" })
      ).toBeInTheDocument()
      flush()
      expect(
        screen.queryByRole("button", { name: "Open job child" })
      ).toBeNull()
    }
    for (const term of ["save login", "unrelated"]) {
      fireEvent.input(search, { target: { value: term } })
      flush()
      expect(
        screen.queryByRole("button", { name: "Open workflow parent" })
      ).toBeNull()
      flush()
      expect(screen.getByText("No matching recent tasks")).toBeInTheDocument()
    }
  })

  it("keeps clear filters available when tasks disappear during a search", async () => {
    const [jobs, setJobs] = createSignal<AgentJob[]>([
      {
        id: "recent-task",
        status: "completed",
        title: "Launch",
        prompt: "Launch",
      } as AgentJob,
    ])
    mocks.jobs = jobs
    render(() => <AgentJobsList />)
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search recent tasks" }),
      {
        target: { value: "Launch" },
      }
    )
    flush()
    setJobs([])
    flush()
    await waitFor(() =>
      expect(screen.getByText("No matching recent tasks")).toBeInTheDocument()
    )
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }))
    flush()
    await waitFor(() =>
      expect(screen.getByText("No tasks yet")).toBeInTheDocument()
    )
    expect(
      screen.getByText(
        "Choose New task above, or ask Ditto in chat to run a coding, research, or multi-agent task."
      )
    ).toBeInTheDocument()
  })

  it.each([
    [50, 30, 1, true],
    [49, 30, 1, false],
    [50, 50, 1, true],
    [0, 0, 50, true],
  ] as const)(
    "reports the fetched window with %s jobs, %s children and %s workflows",
    (jobCount, childCount, workflowCount, truncated) => {
      const jobs = Array.from({ length: jobCount }, (_, index) => ({
        id: `window-job-${index}`,
        status: "completed",
        kgId: "kg-a",
        prompt: "Window task",
      })) as AgentJob[]
      mocks.jobs = () => jobs
      mocks.workflows = () =>
        Array.from({ length: workflowCount }, (_, index) => ({
          id: `window-workflow-${index}`,
          status: "completed",
          kgId: "kg-a",
          goal: "Window workflow",
          jobIds: index === 0 ? jobs.slice(0, childCount).map((j) => j.id) : [],
        })) as AgentWorkflow[]
      render(() => <AgentJobsList />)
      flush()
      expect(
        screen.queryAllByRole("button", { name: /^Open job / })
      ).toHaveLength(jobCount - childCount)
      const hint = screen.queryByText(
        "Search covers only the task data currently loaded."
      )
      flush()
      expect(Boolean(hint)).toBe(truncated)
    }
  )

  it("keeps an approval task visible after returning to the persisted Active filter", async () => {
    mocks.jobs = () => [
      {
        id: "approval-task",
        status: "awaiting_approval",
        kgId: "kg-a",
        title: "Fix crash on save",
        prompt: "login page styling",
      } as AgentJob,
      { id: "finished-task", status: "completed", kgId: "kg-a" } as AgentJob,
    ]
    mocks.workflows = () => [
      {
        id: "approval-workflow",
        status: "awaiting_approval",
        goal: "Approve launch",
        kgId: "kg-a",
        jobIds: [],
      } as unknown as AgentWorkflow,
    ]
    render(() => <AgentJobsList />)
    const status = screen.getByRole("button", { name: /^Task status/ })
    status.focus()
    fireEvent.keyDown(status, { key: "ArrowDown" })
    flush()
    const active = await screen.findByRole("menuitemradio", { name: "Active" })
    active.focus()
    fireEvent.keyDown(active, { key: "Enter" })
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^Task status/ })
      ).toHaveTextContent("Active")
    )
    flush()
    expect(
      screen.queryByRole("button", { name: "Open job finished-task" })
    ).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open workflow approval-workflow" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    flush()
    expect(
      screen.getByRole("button", { name: /^Task status/ })
    ).toHaveTextContent("Active")
    flush()
    expect(
      screen.getByRole("button", { name: "Open job approval-task" })
    ).toBeInTheDocument()
    flush()
    expect(
      screen.queryByRole("button", { name: "Open job finished-task" })
    ).not.toBeInTheDocument()
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search recent tasks" }),
      { target: { value: "save login" } }
    )
    flush()
    expect(
      screen.queryByRole("button", { name: "Open job approval-task" })
    ).not.toBeInTheDocument()
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search recent tasks" }),
      { target: { value: "login page" } }
    )
    flush()
    expect(
      screen.getByRole("button", { name: "Open job approval-task" })
    ).toBeInTheDocument()
  })

  it("keeps the header create action gated and preserves the list when its target changes", async () => {
    const [writable, setWritable] = createSignal(false)
    const [target, setTarget] = createSignal<HTMLElement>()
    mocks.writable = writable
    mocks.jobs = () => [
      { id: "job-toolbar", status: "completed", kgId: "kg-a" } as AgentJob,
    ]
    mocks.workflows = () => [
      {
        id: "workflow-toolbar",
        status: "completed",
        kgId: "kg-a",
        jobIds: [],
      } as unknown as AgentWorkflow,
    ]
    render(() => (
      <>
        <header aria-label="Task toolbar" ref={setTarget} />
        <AgentJobsList createActionTarget={target()} />
      </>
    ))
    const toolbar = screen.getByRole("banner", { name: "Task toolbar" })
    flush()
    expect(screen.queryByRole("button", { name: "New task" })).toBeNull()
    setWritable(true)
    flush()
    await waitFor(() =>
      expect(toolbar).toContainElement(
        screen.getByRole("button", { name: "New task" })
      )
    )
    await fireEvent.click(screen.getByRole("button", { name: "New task" }))
    flush()
    expect(mocks.openNewAgent).toHaveBeenCalledOnce()

    const job = screen.getByRole("button", { name: "Open job job-toolbar" })
    screen.getByRole("button", { name: "New task" }).focus()
    setTarget(undefined)
    flush()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "New task" })).toHaveFocus()
    )
    flush()
    expect(toolbar).not.toContainElement(
      screen.getByRole("button", { name: "New task" })
    )
    flush()
    expect(screen.getByRole("button", { name: "Open job job-toolbar" })).toBe(
      job
    )
    setTarget(toolbar)
    flush()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "New task" })).toHaveFocus()
    )
    flush()
    expect(toolbar).toContainElement(
      screen.getByRole("button", { name: "New task" })
    )
    flush()
    expect(screen.getByRole("button", { name: "Open job job-toolbar" })).toBe(
      job
    )

    await fireEvent.click(
      screen.getByRole("button", { name: "Open workflow workflow-toolbar" })
    )
    flush()
    expect(
      screen.getByRole("region", { name: "Workflow workflow-toolbar" })
    ).toBeInTheDocument()
    flush()
    expect(screen.queryByRole("button", { name: "New task" })).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    flush()
    expect(toolbar).toContainElement(
      screen.getByRole("button", { name: "New task" })
    )
    setWritable(false)
    flush()
    expect(screen.queryByRole("button", { name: "New task" })).toBeNull()
  })

  it("keeps an explicitly dismissed workflow closed after leaving and remounting Tasks", async () => {
    mocks.workflows = () => [
      {
        id: "workflow-a",
        status: "completed",
        kgId: "kg-a",
        jobIds: [],
      } as unknown as AgentWorkflow,
    ]
    const target = {
      jobId: "",
      workflowId: "workflow-a",
      userId: mocks.scope().uid,
      kgID: "kg-a",
    }
    requestAgentTask(target)
    flush()
    renderLifecycle()
    flush()
    expect(
      screen.getByRole("region", { name: "Workflow workflow-a" })
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    flush()
    expect(screen.getByRole("button", { name: "New task" })).toBeInTheDocument()
    await leaveAndReturn()
    flush()
    expect(
      screen.queryByRole("region", { name: "Workflow workflow-a" })
    ).toBeNull()
    flush()
    expect(requestedAgentTask()).toBeNull()
    requestAgentTask(target)
    flush()
    expect(
      screen.getByRole("region", { name: "Workflow workflow-a" })
    ).toBeInTheDocument()
  })

  it("returns from a part to its task, and from the task to the list", async () => {
    mocks.workflows = () => [
      {
        id: "workflow-a",
        status: "failed",
        kgId: "kg-a",
        jobIds: ["part-1", "part-2"],
      } as unknown as AgentWorkflow,
    ]
    mocks.jobs = () =>
      ["part-1", "part-2", "own-task"].map(
        (id) => ({ id, status: "cancelled", kgId: "kg-a" }) as AgentJob
      )
    render(() => <AgentJobsList />)
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open workflow workflow-a" })
    )
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open part part-2" })
    )
    flush()
    expect(screen.getByRole("region", { name: "Job part-2" })).toBeVisible()
    await fireEvent.click(
      screen.getByRole("button", { name: "Back to the task" })
    )
    flush()
    expect(
      screen.getByRole("region", { name: "Workflow workflow-a" })
    ).toBeVisible()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open part part-2" })
      ).toHaveFocus()
    )
    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    flush()
    expect(screen.getByRole("button", { name: "New task" })).toBeVisible()

    // A task opened from the list still goes back to the list.
    await fireEvent.click(
      screen.getByRole("button", { name: "Open job own-task" })
    )
    flush()
    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    flush()
    expect(screen.getByRole("button", { name: "New task" })).toBeVisible()
  })

  it("keeps a backed-out running job in the list after remount, but honors a new explicit request", async () => {
    mocks.jobs = () => [
      { id: "job-a", status: "running", kgId: "kg-a" } as AgentJob,
    ]
    renderLifecycle()
    flush()
    expect(
      screen.getByRole("region", { name: "Job job-a" })
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    await leaveAndReturn()
    flush()
    expect(screen.queryByRole("region", { name: "Job job-a" })).toBeNull()
    flush()
    expect(screen.getByRole("button", { name: "New task" })).toBeInTheDocument()
    requestAgentTask({
      jobId: "job-a",
      userId: mocks.scope().uid,
      kgID: "kg-a",
    })
    flush()
    expect(
      screen.getByRole("region", { name: "Job job-a" })
    ).toBeInTheDocument()
  })

  it("still auto-selects a newly appearing job after an earlier job was dismissed", async () => {
    const first = { id: "job-old", status: "running", kgId: "kg-a" } as AgentJob
    const next = { id: "job-new", status: "running", kgId: "kg-a" } as AgentJob
    const [jobs, setJobs] = createSignal([first])
    mocks.jobs = jobs
    renderLifecycle()
    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    setJobs([first, next])
    flush()
    expect(
      screen.getByRole("region", { name: "Job job-new" })
    ).toBeInTheDocument()
  })

  it("keeps an explicit workflow selected when background refresh reveals other running tasks", () => {
    const selected = {
      id: "requested-workflow",
      status: "completed",
      kgId: "kg-a",
      jobIds: [],
    } as unknown as AgentWorkflow
    const running = {
      ...selected,
      id: "other-workflow",
      status: "running",
    } as AgentWorkflow
    const [workflows, setWorkflows] = createSignal([selected])
    const [jobs, setJobs] = createSignal<AgentJob[]>([])
    mocks.workflows = workflows
    mocks.jobs = jobs
    requestAgentTask({
      jobId: "",
      workflowId: selected.id,
      userId: mocks.scope().uid,
      kgID: "kg-a",
    })
    flush()
    renderLifecycle()
    setWorkflows([selected, running])
    flush()
    setJobs([{ id: "other-job", status: "running", kgId: "kg-a" } as AgentJob])
    flush()
    expect(
      screen.getByRole("region", { name: "Workflow requested-workflow" })
    ).toBeInTheDocument()
    flush()
    expect(
      screen.queryByRole("region", { name: "Workflow other-workflow" })
    ).toBeNull()
  })

  // A click handler has no reactive owner. Building the confirmation's <T>
  // and <Show> content there throws NoOwnerError in production Solid; dev
  // Solid only warns, so the warning is the signal (DITTO-1936).
  it("asks to delete a task from an ownerless click", async () => {
    mocks.jobs = () => [
      {
        id: "job-done",
        status: "completed",
        kgId: "kg-a",
        prompt: "Summarize the week",
      } as AgentJob,
    ]
    renderLifecycle()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await fireEvent.click(
      screen.getByRole("button", { name: "Delete job job-done" })
    )
    const ownerless = warn.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes("NO_OWNER"))
    )
    warn.mockRestore()
    expect(ownerless).toEqual([])
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.confirm.mock.calls[0]![0].content).toBeTypeOf("function")
  })
})
