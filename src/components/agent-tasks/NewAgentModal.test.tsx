import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mockCloseHandler = vi.fn()
const mockCreateCloseHandler = vi.fn(() => mockCloseHandler)
const mockWithScrollPreservationSync = vi.fn(
  (action: () => void, _options?: { durationMs?: number }) => action()
)
const mockActiveGraph = vi.hoisted(() => ({
  state: {
    alias: "main",
    kgID: "",
    status: "main" as "main" | "resolved" | "loading" | "missing",
    label: "Main memory",
    canWrite: true,
    ready: true,
  },
}))
const mockAgentTaskScope = vi.hoisted(() => ({
  invalidate: vi.fn(),
  request: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Layers: Icon,
    Loader2: Icon,
    Terminal: Icon,
    AlertTriangle: Icon,
  }
})

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const mockNotifyError = vi.hoisted(() =>
  vi.fn(() => ({ message: "Ditto couldn't reach the server. Try again." }))
)

vi.mock("@/lib/errors", () => ({ notifyError: mockNotifyError }))

vi.mock("@/api/agentJobs", () => ({
  AGENT_JOB_START_TIMEOUT_MS: 45_000,
  createAgentJob: vi.fn(),
  isAgentJobStartTimeout: (error: unknown) =>
    error instanceof DOMException && error.name === "TimeoutError",
}))

vi.mock("@/api/agentWorkflows", () => ({
  approveAgentWorkflow: vi.fn(),
  cancelAgentWorkflow: vi.fn(),
  createAgentWorkflow: vi.fn(),
}))

vi.mock("@/components/agent-tasks/RepoPicker", () => ({
  RepoPicker: () => <div data-testid="repo-picker" />,
}))

vi.mock("@/components/modals/Modal", () => ({
  default: (props: {
    title: string
    tabs?: Array<{ id: string; content: JSX.Element }>
    children?: JSX.Element
    onRequestClose?: () => void
  }) => (
    <div role="dialog" aria-label={props.title}>
      <button aria-label="Close" onClick={props.onRequestClose}>
        Close
      </button>
      {props.tabs?.[0]?.content ?? props.children}
    </div>
  ),
}))

vi.mock("@/components/ui/button", () => ({
  Button: (props: {
    children: JSX.Element
    onClick?: () => void
    disabled?: boolean
    variant?: string
  }) => (
    <button onClick={props.onClick} disabled={props.disabled}>
      {props.children}
    </button>
  ),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-123" }),
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => false,
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mockActiveGraph.state,
  writableActiveGraphTarget: (graph: typeof mockActiveGraph.state) =>
    graph.ready && graph.canWrite
      ? { alias: graph.alias, kgID: graph.kgID, label: graph.label }
      : null,
  activeGraphTargetMatches: (
    target: { alias: string; kgID: string },
    graph: typeof mockActiveGraph.state
  ) =>
    graph.ready &&
    graph.canWrite &&
    target.alias === graph.alias &&
    target.kgID === graph.kgID,
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  invalidateAgentJobScope: mockAgentTaskScope.invalidate,
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: mockAgentTaskScope.request,
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newAgent: 12 },
  useModal: () => ({
    createCloseHandler: mockCreateCloseHandler,
  }),
}))

vi.mock("@/lib/queryClient", () => ({
  queryClient: {
    invalidateQueries: vi.fn(),
  },
}))

vi.mock("@/lib/recentRepos", () => ({
  addRecentRepo: vi.fn(),
  deriveRepoFullName: vi.fn(() => "owner/repo"),
}))

vi.mock("@/lib/scroll-preservation", () => ({
  withScrollPreservationSync: (
    action: () => void,
    options?: { durationMs?: number }
  ) => mockWithScrollPreservationSync(action, options),
}))

import { createAgentJob } from "@/api/agentJobs"
import { createAgentWorkflow } from "@/api/agentWorkflows"
import {
  NewAgentModal,
  SingleAgentTab,
  WorkflowTab,
} from "@/components/agent-tasks/NewAgentModal"
import type { JSX } from "@solidjs/web"

describe("NewAgentModal", () => {
  beforeEach(() => {
    mockCloseHandler.mockClear()
    mockCreateCloseHandler.mockClear()
    mockWithScrollPreservationSync.mockClear()
    mockAgentTaskScope.invalidate.mockReset()
    mockAgentTaskScope.request.mockReset()
    vi.mocked(createAgentJob).mockReset()
    mockNotifyError.mockClear()
    Object.assign(mockActiveGraph.state, {
      alias: "main",
      kgID: "",
      status: "main",
      label: "Main memory",
      canWrite: true,
      ready: true,
    })
  })

  it("keeps unique persistent labels associated with task and workflow fields", () => {
    render(() => (
      <>
        <SingleAgentTab close={vi.fn()} userId="user-123" />
        <SingleAgentTab close={vi.fn()} userId="user-123" />
        <WorkflowTab close={vi.fn()} userId="user-123" />
      </>
    ))
    const tasks = screen.getAllByRole("textbox", { name: "Task" })
    const goal = screen.getByRole("textbox", {
      name: "Goal",
    }) as HTMLTextAreaElement
    flush()
    expect(tasks).toHaveLength(2)
    flush()
    expect(new Set([...tasks, goal].map((field) => field.id)).size).toBe(3)
    for (const field of [...tasks, goal] as HTMLTextAreaElement[]) {
      flush()
      expect(field.labels).toHaveLength(1)
      flush()
      expect(field.labels?.[0]).toBeVisible()
      fireEvent.input(field, { target: { value: "A detailed task" } })
      flush()
      expect(field).toHaveAccessibleName(field === goal ? "Goal" : "Task")
    }
  })

  it("preserves chat scroll when Cancel dismisses the modal", () => {
    render(() => <NewAgentModal />)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()

    flush()
    expect(mockWithScrollPreservationSync).toHaveBeenCalledWith(
      mockCloseHandler,
      { durationMs: 1800 }
    )
    flush()
    expect(mockCloseHandler).toHaveBeenCalledOnce()
  })

  it("preserves chat scroll when the modal close affordance dismisses it", () => {
    render(() => <NewAgentModal />)

    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    flush()

    flush()
    expect(mockWithScrollPreservationSync).toHaveBeenCalledWith(
      mockCloseHandler,
      { durationMs: 1800 }
    )
    flush()
    expect(mockCloseHandler).toHaveBeenCalledOnce()
  })

  it("blocks task dispatch while a non-main workspace is unresolved", () => {
    Object.assign(mockActiveGraph.state, {
      alias: "slow-space",
      kgID: "",
      status: "loading",
      label: "Loading workspace…",
      canWrite: false,
      ready: false,
    })
    render(() => <SingleAgentTab close={vi.fn()} userId="user-123" />)
    fireEvent.input(screen.getByPlaceholderText(/Describe what you want/), {
      target: { value: "Run tests" },
    })
    flush()

    flush()
    expect(screen.getByRole("button", { name: "Run task" })).toBeDisabled()
    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading workspace details"
    )
    flush()
    expect(createAgentJob).not.toHaveBeenCalled()
  })

  it("keeps a task response correlated to the captured workspace", async () => {
    Object.assign(mockActiveGraph.state, {
      alias: "space-a",
      kgID: "app_a_owner",
      status: "resolved",
      label: "Space A",
      canWrite: true,
      ready: true,
    })
    let resolveJob!: (value: { id: string }) => void
    vi.mocked(createAgentJob).mockImplementation(
      () => new Promise((resolve) => (resolveJob = resolve)) as never
    )
    const close = vi.fn()
    render(() => <SingleAgentTab close={close} userId="user-123" />)
    fireEvent.input(screen.getByPlaceholderText(/Describe what you want/), {
      target: { value: "Run tests" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Run task" }))
    flush()

    flush()
    expect(createAgentJob).toHaveBeenCalledWith(
      "user-123",
      expect.objectContaining({ kgID: "app_a_owner" }),
      { timeoutMs: 45_000 }
    )
    Object.assign(mockActiveGraph.state, {
      alias: "space-b",
      kgID: "app_b_owner",
      label: "Space B",
    })
    resolveJob({ id: "job-1" })

    await vi.waitFor(() =>
      expect(screen.getByText(/task belongs to Space A/i)).toBeInTheDocument()
    )
    flush()
    expect(mockAgentTaskScope.invalidate).toHaveBeenCalledWith(
      "user-123",
      "app_a_owner",
      "job-1"
    )
    flush()
    expect(mockAgentTaskScope.request).not.toHaveBeenCalled()
    flush()
    expect(close).not.toHaveBeenCalled()
  })

  it("keeps the explicit personal-main sentinel through dispatch", async () => {
    vi.mocked(createAgentJob).mockResolvedValue({ id: "job-main-1" } as never)
    const close = vi.fn()
    render(() => <SingleAgentTab close={close} userId="user-123" />)
    fireEvent.input(screen.getByPlaceholderText(/Describe what you want/), {
      target: { value: "Build my personal dashboard" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Run task" }))
    flush()

    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
    flush()
    expect(createAgentJob).toHaveBeenCalledWith(
      "user-123",
      expect.objectContaining({ kgID: "" }),
      { timeoutMs: 45_000 }
    )
    flush()
    expect(mockAgentTaskScope.invalidate).toHaveBeenCalledWith(
      "user-123",
      "",
      "job-main-1"
    )
    flush()
    expect(mockAgentTaskScope.request).toHaveBeenCalledWith({
      jobId: "job-main-1",
      userId: "user-123",
      kgID: "",
    })
  })

  // backend#2929: a slow start must end in copy the user can act on, without
  // offering a second Run that could start the task twice.
  it("explains a start that timed out instead of failing it", async () => {
    vi.mocked(createAgentJob).mockRejectedValue(
      new DOMException("signal timed out", "TimeoutError")
    )
    const close = vi.fn()
    render(() => <SingleAgentTab close={close} userId="user-123" />)
    fireEvent.input(screen.getByPlaceholderText(/Describe what you want/), {
      target: { value: "Run tests" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Run task" }))
    flush()

    expect(
      await screen.findByText(/taking longer than usual to start this task/i)
    ).toBeInTheDocument()
    expect(screen.queryByText(/signal timed out/)).not.toBeInTheDocument()
    expect(mockNotifyError).not.toHaveBeenCalled()
    expect(mockAgentTaskScope.invalidate).toHaveBeenCalledWith("user-123", "")
    expect(close).not.toHaveBeenCalled()

    // Run stays off for the prompt that may have started; an edit is a new request.
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "Run task" })).toBeDisabled()
    )
    fireEvent.click(screen.getByRole("button", { name: "Run task" }))
    flush()
    expect(createAgentJob).toHaveBeenCalledTimes(1)
    // (Workspace keying: startTimeoutGuard.test.ts; this mock is not reactive.)
    fireEvent.input(screen.getByPlaceholderText(/Describe what you want/), {
      target: { value: "Run tests again" },
    })
    flush()
    expect(screen.getByRole("button", { name: "Run task" })).toBeEnabled()
  })

  it("never renders a start error's raw text", async () => {
    vi.mocked(createAgentJob).mockRejectedValue(
      new TypeError("Failed to fetch")
    )
    render(() => <SingleAgentTab close={vi.fn()} userId="user-123" />)
    fireEvent.input(screen.getByPlaceholderText(/Describe what you want/), {
      target: { value: "Run tests" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Run task" }))
    flush()

    expect(
      await screen.findByText("Ditto couldn't reach the server. Try again.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Failed to fetch")).not.toBeInTheDocument()
  })

  it("keeps the captured company scope through dispatch", async () => {
    Object.assign(mockActiveGraph.state, {
      alias: "acme",
      kgID: "app_acme_company-owner",
      status: "resolved",
      label: "Acme",
      canWrite: true,
      ready: true,
    })
    vi.mocked(createAgentJob).mockResolvedValue({
      id: "job-company-1",
    } as never)
    const close = vi.fn()
    render(() => <SingleAgentTab close={close} userId="user-123" />)
    fireEvent.input(screen.getByPlaceholderText(/Describe what you want/), {
      target: { value: "Build the company dashboard" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Run task" }))
    flush()

    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
    flush()
    expect(createAgentJob).toHaveBeenCalledWith(
      "user-123",
      expect.objectContaining({ kgID: "app_acme_company-owner" }),
      { timeoutMs: 45_000 }
    )
    flush()
    expect(mockAgentTaskScope.invalidate).toHaveBeenCalledWith(
      "user-123",
      "app_acme_company-owner",
      "job-company-1"
    )
    flush()
    expect(mockAgentTaskScope.request).toHaveBeenCalledWith({
      jobId: "job-company-1",
      userId: "user-123",
      kgID: "app_acme_company-owner",
    })
  })

  it("exposes and updates the Single task billing source", () => {
    render(() => <SingleAgentTab close={vi.fn()} userId="user-123" />)

    const billing = within(screen.getByRole("group", { name: "Billing" }))
    const dittoTokens = billing.getByRole("button", {
      name: "Ditto credits",
    })
    const byok = billing.getByRole("button", { name: "BYOK OpenRouter" })
    flush()
    expect(dittoTokens).toHaveAttribute("aria-pressed", "true")
    flush()
    expect(byok).toHaveAttribute("aria-pressed", "false")

    fireEvent.click(byok)
    flush()

    flush()
    expect(dittoTokens).toHaveAttribute("aria-pressed", "false")
    flush()
    expect(byok).toHaveAttribute("aria-pressed", "true")
  })

  it("exposes and updates the Workflow billing source", () => {
    render(() => <WorkflowTab close={vi.fn()} userId="user-123" />)

    const billing = within(screen.getByRole("group", { name: "Billing" }))
    const dittoTokens = billing.getByRole("button", {
      name: "Ditto credits",
    })
    const byok = billing.getByRole("button", { name: "BYOK OpenRouter" })
    flush()
    expect(dittoTokens).toHaveAttribute("aria-pressed", "true")
    flush()
    expect(byok).toHaveAttribute("aria-pressed", "false")

    fireEvent.click(byok)
    flush()

    flush()
    expect(dittoTokens).toHaveAttribute("aria-pressed", "false")
    flush()
    expect(byok).toHaveAttribute("aria-pressed", "true")
  })

  it("associates the workflow slider with its live visible label", () => {
    render(() => <WorkflowTab close={vi.fn()} userId="user-123" />)

    const slider = screen.getByRole("slider", {
      name: "Max parallel sub-agents: 4",
    })
    flush()
    expect(slider).toHaveAttribute("type", "range")
    flush()
    expect(slider).toHaveValue("4")

    fireEvent.input(slider, { target: { value: "6" } })
    flush()

    flush()
    expect(
      screen.getByRole("slider", {
        name: "Max parallel sub-agents: 6",
      })
    ).toBe(slider)
    flush()
    expect(slider).toHaveValue("6")
  })

  it("blocks workflow planning in a read-only workspace", () => {
    Object.assign(mockActiveGraph.state, {
      alias: "shared",
      kgID: "app_shared_owner",
      status: "resolved",
      label: "Shared",
      canWrite: false,
      ready: true,
    })
    render(() => <WorkflowTab close={vi.fn()} userId="user-123" />)
    fireEvent.input(
      screen.getByPlaceholderText(/Describe the multi-part work/),
      { target: { value: "Audit everything" } }
    )
    flush()

    flush()
    expect(screen.getByRole("button", { name: "Plan workflow" })).toBeDisabled()
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("Shared is read-only")
    flush()
    expect(createAgentWorkflow).not.toHaveBeenCalled()
  })

  it("keeps a planned workflow locked to its captured workspace", async () => {
    Object.assign(mockActiveGraph.state, {
      alias: "space-a",
      kgID: "app_a_owner",
      status: "resolved",
      label: "Space A",
      canWrite: true,
      ready: true,
    })
    let resolveWorkflow!: (value: unknown) => void
    vi.mocked(createAgentWorkflow).mockImplementation(
      () =>
        new Promise<Awaited<ReturnType<typeof createAgentWorkflow>>>(
          (resolve) => (resolveWorkflow = resolve as (value: unknown) => void)
        )
    )
    render(() => <WorkflowTab close={vi.fn()} userId="user-123" />)
    fireEvent.input(
      screen.getByPlaceholderText(/Describe the multi-part work/),
      { target: { value: "Audit everything" } }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Plan workflow" }))
    flush()
    expect(createAgentWorkflow).toHaveBeenCalledWith(
      "user-123",
      expect.objectContaining({ kgID: "app_a_owner" })
    )
    Object.assign(mockActiveGraph.state, {
      alias: "space-b",
      kgID: "app_b_owner",
      label: "Space B",
    })
    resolveWorkflow({
      ok: {
        id: "workflow-1",
        goal: "Audit everything",
        estimatedMillicents: 0,
        plan: { subTasks: [] },
      },
    })

    flush()
    expect(await screen.findByText("Planned for Space A")).toBeInTheDocument()
    flush()
    expect(screen.getByRole("button", { name: "Approve & run" })).toBeDisabled()
  })
})
