/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppTranslationProvider, LOCALE_STORAGE_KEY } from "@/i18n"
import type { AgentJob } from "@/api/agentJobs"

vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => false }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "actor" }) }),
}))
const jobEvents = vi.hoisted(() => ({ read: (): unknown[] => [] }))
const files = vi.hoisted(() => ({
  projects: [] as { projectDir: string; agentId: string }[],
  artifacts: [] as { metadata: Record<string, unknown> }[],
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useRecentProjects: () => ({
    isSuccess: true,
    isRefetchError: false,
    data: files.projects,
  }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobArtifactsInfinite: () => ({
    isSuccess: true,
    isRefetchError: false,
    data: { pages: [{ artifacts: files.artifacts, manifest: [] }] },
  }),
  useAgentJobEvents: () => ({
    events: () => jobEvents.read(),
    isLoading: () => false,
  }),
  useAgentJobArtifacts: () => ({
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    data: { artifacts: [] },
  }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ requestFiles: vi.fn() }))
vi.mock("@/hooks/useProjects", () => ({
  useProjects: () => ({ byId: () => new Map() }),
}))
vi.mock("@/lib/queryClient", () => ({
  queryClient: { invalidateQueries: vi.fn() },
}))
vi.mock("@/components/code/TaskRecoveryStatus", () => ({
  TaskRecoveryStatus: () => null,
}))
vi.mock("@/components/chat/ChatScroller", () => ({
  default: (props: { children: unknown }) => (
    <div>{props.children as never}</div>
  ),
}))
vi.mock("./AgentJobArtifacts", () => ({ AgentJobArtifacts: () => null }))
// The transcript is the chat's own ChatMessage (covered by its tests and
// jobTranscript.test.ts); here only what the view hands it matters.
vi.mock("./JobTranscript", () => ({
  JobTranscript: (props: { prompt: string; usage?: unknown }) => (
    <div
      data-testid="transcript"
      data-usage={props.usage ? JSON.stringify(props.usage) : ""}
    >
      {props.prompt}
    </div>
  ),
}))

import { AgentJobDetail } from "./AgentJobDetail"

const job = {
  id: "docx-job",
  userId: "actor",
  kgId: "app_nested-company_owner",
  workspaceId: "workspace",
  status: "awaiting_approval",
  prompt: "Restyle the report",
  executionKind: "docx",
  model: "docx-studio",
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
  createdAt: "2026-07-14T00:00:00Z",
  updatedAt: "2026-07-14T00:00:00Z",
} as AgentJob

const completedAgentJob = {
  ...job,
  id: "completed-agent-job",
  title: "Prepare the mobile accessibility review",
  status: "completed",
  executionKind: "agent",
  model: "anthropic/claude-sonnet-4",
  modelCalls: 2,
  inputTokens: 120,
  outputTokens: 80,
  totalTokens: 200,
  estimatedCostMillicents: 1500,
  runtimeSeconds: 75,
} as AgentJob

const runningAgentJob = {
  ...completedAgentJob,
  id: "running-agent-job",
  status: "running",
  startedAt: new Date().toISOString(),
  firstEventAt: new Date().toISOString(),
} as AgentJob

const noop = () => Promise.resolve()

function renderDetail(target: AgentJob, canMutate = true) {
  const handlers = {
    onBack: vi.fn(),
    onApprove: vi.fn(noop),
    onDelete: vi.fn(noop),
    onCancel: vi.fn(noop),
  }
  render(() => (
    <AgentJobDetail job={target} canMutate={canMutate} {...handlers} />
  ))
  return handlers
}

async function openTaskActions() {
  fireEvent.pointerDown(screen.getByRole("button", { name: "Task actions" }), {
    button: 0,
    pointerType: "mouse",
  })
  return screen.findByRole("menu")
}

describe("AgentJobDetail", () => {
  beforeEach(() => {
    HTMLElement.prototype.scrollTo = vi.fn()
    window.scrollTo = vi.fn()
  })

  it("says in words that a task was stopped, unless an error says more", () => {
    const stopped = { ...completedAgentJob, status: "cancelled" } as AgentJob
    renderDetail(stopped)
    expect(screen.getByRole("status")).toHaveTextContent(
      "This task was stopped."
    )
    cleanup()
    renderDetail({ ...stopped, errorMessage: "Ran out of time" } as AgentJob)
    expect(screen.queryByText("This task was stopped.")).toBeNull()
    expect(screen.getByRole("alert")).toHaveTextContent("Ran out of time")
  })

  it("titles the bar with the plain worker label when a workflow title is blank", () => {
    renderDetail({
      ...completedAgentJob,
      title: "",
      prompt: "# Workflow context\nInternal context",
      subjobLabel: "## **Audit backend**",
    })
    expect(screen.getByTestId("code-task-bar")).toHaveTextContent(
      "Audit backend"
    )
    expect(screen.getByTestId("code-task-bar")).not.toHaveTextContent(
      "# Workflow context"
    )
  })

  it("translates an empty task title with the active French dictionary", async () => {
    // Pre-warm the lazy French dictionary chunk so cold Vite transform under
    // parallel full-suite load does not outlast waitFor's default timeout.
    await import("@/locales/fr.json")
    localStorage.setItem(LOCALE_STORAGE_KEY, "fr")
    try {
      render(() => (
        <AppTranslationProvider>
          <AgentJobDetail
            job={{
              ...completedAgentJob,
              title: "",
              prompt: " ",
              subjobLabel: " ",
            }}
            canMutate
            onBack={vi.fn()}
            onApprove={vi.fn()}
            onDelete={vi.fn()}
            onCancel={vi.fn()}
          />
        </AppTranslationProvider>
      ))
      await waitFor(() =>
        expect(screen.getByTestId("code-task-bar")).toHaveTextContent("Tâche")
      )
    } finally {
      localStorage.removeItem(LOCALE_STORAGE_KEY)
    }
  })

  it("opens on the prompt as the first message, with no separate task dialog", () => {
    renderDetail(completedAgentJob)
    expect(screen.getByTestId("transcript")).toHaveTextContent(
      "Restyle the report"
    )
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByRole("button", { name: "Agent Activity" })).toBeNull()
  })

  it("hands the run's usage to the transcript instead of a usage panel", () => {
    renderDetail(completedAgentJob)
    expect(
      JSON.parse(screen.getByTestId("transcript").dataset.usage!)
    ).toMatchObject({
      model: "anthropic/claude-sonnet-4",
      agentTurns: 2,
      inputTokens: 120,
      outputTokens: 80,
    })
    expect(screen.queryByRole("button", { name: "Usage" })).toBeNull()
    // Runtime stays on the status line.
    expect(screen.getByTestId("code-task-status")).toHaveTextContent("1m 15s")
  })

  it("offers the project only when this run made one", () => {
    const button = () =>
      screen.queryByRole("button", { name: "View project in Files" })
    const ran = { ...completedAgentJob, agentId: "code" } as AgentJob
    // Every code task shares an agent, so another task's project is no reason.
    files.projects = [{ projectDir: "workspace-other", agentId: "code" }]
    files.artifacts = []
    renderDetail(ran)
    expect(button()).toBeNull()
    cleanup()

    files.projects.push({ projectDir: "workspace-1", agentId: "code" })
    files.artifacts = [{ metadata: { projectDir: "workspace-1" } }]
    renderDetail(ran)
    expect(button()).toBeInTheDocument()
    files.projects = []
    files.artifacts = []
  })

  it("names every control and keeps Delete in the task's menu", async () => {
    const handlers = renderDetail(job)
    fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    expect(handlers.onBack).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: /approve & run/i }))
    await waitFor(() =>
      expect(handlers.onApprove).toHaveBeenCalledWith("docx-job")
    )
    // Each action holds the others until it settles.
    const cancel = screen.getByRole("button", { name: "Cancel" })
    await waitFor(() => expect(cancel).toBeEnabled())
    fireEvent.click(cancel)
    await waitFor(() =>
      expect(handlers.onCancel).toHaveBeenCalledWith("docx-job")
    )
    await waitFor(() => expect(cancel).toBeEnabled())
    await openTaskActions()
    const remove = screen.getByRole("menuitem", { name: "Delete" })
    fireEvent.pointerDown(remove, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(remove, { button: 0, pointerType: "mouse" })
    fireEvent.click(remove)
    await waitFor(() =>
      expect(handlers.onDelete).toHaveBeenCalledWith("docx-job")
    )
  })

  it("offers Pause and the steer composer only while the agent runs", async () => {
    renderDetail(runningAgentJob)
    expect(
      screen.getByRole("textbox", { name: "Message the agent to steer it…" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument()
    await openTaskActions()
    expect(screen.getByRole("menuitem", { name: "Pause" })).toBeInTheDocument()
  })

  it("fails closed by removing every task mutation for a viewer", () => {
    renderDetail(job, false)
    expect(
      screen.queryByRole("button", { name: /approve & run/i })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Cancel" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Task actions" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Back to tasks" })
    ).toBeInTheDocument()
    expect(screen.getByTestId("code-task-bar")).toHaveTextContent(
      "Restyle the report"
    )
  })

  it("keeps the composer ready through a blank poll once the agent worked", () => {
    const work = {
      id: 1,
      jobId: "running-agent-job",
      eventType: "agent_action",
      payload: { label: "bash", content: "ls" },
      createdAt: new Date().toISOString(),
    }
    const [events, setEvents] = createSignal<unknown[]>([work])
    jobEvents.read = events
    try {
      renderDetail({ ...runningAgentJob, firstEventAt: null })
      const field = screen.getByRole("textbox", {
        name: "Message the agent to steer it…",
      })
      expect(field).toBeEnabled()
      setEvents([])
      flush()
      expect(field).toBeEnabled()
    } finally {
      jobEvents.read = () => []
    }
  })

  it("keeps the steer composer from a viewer of a running task", () => {
    renderDetail(runningAgentJob, false)
    expect(screen.queryByRole("textbox")).toBeNull()
  })
})
