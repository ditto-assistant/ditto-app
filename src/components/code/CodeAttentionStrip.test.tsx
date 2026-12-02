import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"
import { CodeAttentionStrip } from "./CodeAttentionStrip"

const mocks = vi.hoisted(() => ({
  jobs: [] as AgentJob[],
  canWrite: true,
  approveJob: vi.fn(),
  openThread: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    kgID: "kg-1",
    ready: true,
    canWrite: mocks.canWrite,
  }),
  writableActiveGraphTarget: (g: { kgID: string; canWrite: boolean }) =>
    g.canWrite ? { kgID: g.kgID } : null,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.openThread }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobActions: () => ({ approveJob: mocks.approveJob }),
}))
vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => mocks.notifyError(...args),
}))
vi.mock("./useCodeTasks", () => ({
  useCodeTaskList: () => ({ jobs: () => mocks.jobs }),
}))

function makeJob(overrides: Partial<AgentJob> & { id: string }): AgentJob {
  return {
    userId: "user-1",
    kgId: "kg-1",
    workspaceId: "ws-1",
    status: "completed",
    prompt: "Fix tests",
    model: "openai/gpt-5.5",
    billingMode: "ditto",
    timeoutSeconds: 2700,
    tools: [],
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostMillicents: 0,
    runtimeSeconds: 0,
    attempt: 1,
    maxAttempts: 1,
    createdAt: "2026-12-02T10:00:00Z",
    updatedAt: "2026-12-02T10:00:00Z",
    ...overrides,
  }
}

describe("CodeAttentionStrip", () => {
  beforeEach(() => {
    mocks.jobs = []
    mocks.canWrite = true
    mocks.approveJob.mockReset()
    mocks.openThread.mockReset()
    mocks.notifyError.mockReset()
  })

  it("renders nothing when no tasks need attention", () => {
    mocks.jobs = [
      makeJob({ id: "j-done", status: "completed" }),
      makeJob({ id: "j-run", status: "running" }),
    ]
    render(() => <CodeAttentionStrip />)
    expect(screen.queryByTestId("code-attention-strip")).toBeNull()
  })

  it("surfaces awaiting_approval and resumable failed tasks with one-tap Approve", async () => {
    mocks.approveJob.mockResolvedValue(undefined)
    mocks.jobs = [
      makeJob({
        id: "j-approve",
        title: "Deploy billing fix",
        status: "awaiting_approval",
        repoUrl: "https://github.com/ditto-assistant/backend",
        harness: "claude-code",
      }),
      makeJob({
        id: "j-resume",
        title: "Fix flaky test",
        status: "failed",
        canResume: true,
        threadId: "thread-resume",
      }),
    ]
    render(() => <CodeAttentionStrip />)

    expect(screen.getByTestId("code-attention-strip")).toBeInTheDocument()
    const rows = screen.getAllByTestId("code-attention-item")
    expect(rows).toHaveLength(2)

    const approveBtn = screen.getByTestId("code-attention-approve")
    await fireEvent.click(approveBtn)
    await waitFor(() =>
      expect(mocks.approveJob).toHaveBeenCalledWith("j-approve")
    )

    // Clicking the resumable task opens its thread.
    await fireEvent.click(screen.getByText("Fix flaky test"))
    expect(mocks.openThread).toHaveBeenCalledWith("thread-resume")
  })

  it("hides Approve button in read-only workspaces", () => {
    mocks.canWrite = false
    mocks.jobs = [
      makeJob({
        id: "j-approve",
        title: "Read-only approval",
        status: "awaiting_approval",
      }),
    ]
    render(() => <CodeAttentionStrip />)
    expect(screen.getByTestId("code-attention-strip")).toBeInTheDocument()
    expect(screen.queryByTestId("code-attention-approve")).toBeNull()
  })

  it("caps rendered rows at 4 while showing the full uncapped attention count", () => {
    mocks.jobs = Array.from({ length: 6 }, (_, i) =>
      makeJob({
        id: `j-appr-${i + 1}`,
        title: `Pending task ${i + 1}`,
        status: "awaiting_approval",
      })
    )
    render(() => <CodeAttentionStrip />)
    expect(screen.getAllByTestId("code-attention-item")).toHaveLength(4)
    expect(screen.getByTestId("code-attention-count")).toHaveTextContent("6")
  })

  it("excludes non-code DOCX jobs from the Code attention strip", () => {
    mocks.jobs = [
      makeJob({
        id: "j-docx",
        title: "Quarterly report.docx",
        executionKind: "docx",
        status: "awaiting_approval",
      }),
    ]
    render(() => <CodeAttentionStrip />)
    expect(screen.queryByTestId("code-attention-strip")).toBeNull()
  })
})
