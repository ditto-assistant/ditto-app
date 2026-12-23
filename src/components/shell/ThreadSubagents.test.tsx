import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"
import ThreadSubagents from "./ThreadSubagents"

const mocks = vi.hoisted(() => ({
  jobs: [] as AgentJob[],
  cancelJob: vi.fn(async (_id: string) => {}),
  openThread: vi.fn(),
  openAgentTasks: vi.fn(),
  openThreadWindow: vi.fn(async (_id: string) => true),
  canPopOut: true,
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobsList: () => ({
    data: { jobs: mocks.jobs, total: mocks.jobs.length },
    isPending: false,
    isError: false,
  }),
  useAgentJobActions: () => ({ cancelJob: mocks.cancelJob }),
}))
vi.mock("@/lib/queryData", () => ({
  queryData: (query: { data: unknown }) => query.data,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => [{ id: "thread-a", agentId: "agent-1" }],
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openThread: mocks.openThread,
    openAgentTasks: mocks.openAgentTasks,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
}))
vi.mock("@/desktop/threadWindow", () => ({
  canPopOutThread: (id: string | null | undefined) => mocks.canPopOut && !!id,
  openThreadWindow: (id: string) => mocks.openThreadWindow(id),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function job(overrides: Partial<AgentJob>): AgentJob {
  return {
    id: "j",
    userId: "u",
    agentId: "thread-a",
    kgId: "",
    workspaceId: "w",
    status: "running",
    prompt: "Research competitors",
    model: "m",
    billingMode: "ditto_tokens",
    timeoutSeconds: 60,
    tools: [],
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostMillicents: 0,
    runtimeSeconds: 0,
    attempt: 1,
    maxAttempts: 1,
    createdAt: "2026-12-20T10:00:00Z",
    updatedAt: "2026-12-20T10:00:00Z",
    ...overrides,
  } as AgentJob
}

beforeEach(() => {
  mocks.jobs = []
  mocks.canPopOut = true
  vi.clearAllMocks()
})

describe("ThreadSubagents", () => {
  it("renders nothing when the chat started no subagents", () => {
    mocks.jobs = [job({ id: "x", agentId: "elsewhere" })]
    render(() => <ThreadSubagents threadId="thread-a" />)
    expect(screen.queryByTestId("thread-subagents")).toBeNull()
  })

  it("lists running subagents with their parent, and opens, pops out and stops them", async () => {
    mocks.jobs = [
      job({ id: "p", title: "Plan launch", threadId: "job-thread" }),
      job({
        id: "c",
        title: "Draft post",
        agentId: "job-thread",
        parentJobId: "p",
        status: "pending",
      }),
      job({ id: "d", title: "Old run", status: "completed" }),
    ]
    render(() => <ThreadSubagents threadId="thread-a" />)

    expect(screen.getByRole("status").textContent).toContain("2 running")
    expect(screen.getAllByTestId("thread-subagent")).toHaveLength(3)
    expect(screen.getByText(/Started by Plan launch/)).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Open Plan launch" }))
    expect(mocks.openThread).toHaveBeenCalledWith("job-thread")

    fireEvent.click(screen.getByRole("button", { name: "Open Draft post" }))
    expect(mocks.openAgentTasks).toHaveBeenCalled()

    fireEvent.click(
      screen.getByRole("button", { name: "Open Plan launch in a new window" })
    )
    expect(mocks.openThreadWindow).toHaveBeenCalledWith("job-thread")
    // A subagent without a thread of its own has nothing to pop out.
    expect(
      screen.queryByRole("button", { name: "Open Draft post in a new window" })
    ).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Stop Draft post" }))
    await waitFor(() => expect(mocks.cancelJob).toHaveBeenCalledWith("c"))
    // Finished subagents cannot be stopped.
    expect(screen.queryByRole("button", { name: "Stop Old run" })).toBeNull()
  })

  it("hides pop-out where the desktop cannot open windows", () => {
    mocks.canPopOut = false
    mocks.jobs = [job({ id: "p", title: "Plan launch", threadId: "t2" })]
    render(() => <ThreadSubagents threadId="thread-a" />)
    expect(
      screen.queryByRole("button", { name: "Open Plan launch in a new window" })
    ).toBeNull()
  })
})
