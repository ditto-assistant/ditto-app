import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"

const mocks = vi.hoisted(() => ({
  resume: vi.fn(),
  openThread: vi.fn(),
  invalidate: vi.fn(),
}))
vi.mock("@/api/agentJobs", () => ({
  resumeCodeTask: mocks.resume,
  downloadTaskRecovery: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  invalidateAgentJobScope: mocks.invalidate,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.openThread }),
}))
import { TaskRecoveryStatus } from "./TaskRecoveryStatus"

const job = {
  id: "failed-run",
  threadId: "same-thread",
  kgId: "same-space",
  status: "failed",
  timeoutSeconds: 259800,
  errorCode: "TIMEOUT",
  canResume: true,
  recovery: { savedAt: "2026-10-02T12:00:00Z", sessionReady: true },
  taskUsage: {
    modelCalls: 3,
    inputTokens: 500,
    outputTokens: 100,
    billedDittoTokens: 1250000000,
    runtimeSeconds: 3660,
    usageUnknown: true,
  },
} as AgentJob

describe("Code task recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })
  it("shows cumulative spending and incomplete usage after timeout", () => {
    render(() => <TaskRecoveryStatus job={job} />)
    expect(screen.getByText(/\$1.25/)).toBeTruthy()
    expect(screen.getByText(/61/)).toBeTruthy()
    expect(screen.getByText(/Usage incomplete/)).toBeTruthy()
    expect(screen.getByText(/Task timed out/)).toBeTruthy()
    expect(screen.getByText(/72.0/)).toBeTruthy()
  })
  it("never displays a negative runtime for a legacy short timeout", () => {
    render(() => <TaskRecoveryStatus job={{ ...job, timeoutSeconds: 180 }} />)
    expect(screen.getByText(/Runtime limit: 0.0 hours/)).toBeTruthy()
  })
  it("claims one resume while pending and returns to the same thread", async () => {
    let resolve!: (job: AgentJob) => void
    mocks.resume.mockReturnValue(
      new Promise<AgentJob>((done) => {
        resolve = done
      })
    )
    render(() => <TaskRecoveryStatus job={job} />)
    const button = screen.getByRole("button", { name: "Resume task" })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(mocks.resume).toHaveBeenCalledTimes(1)
    expect(mocks.resume).toHaveBeenCalledWith(
      "owner",
      "failed-run",
      "same-space"
    )
    resolve({ ...job, id: "next-run", status: "running", canResume: false })
    await waitFor(() =>
      expect(mocks.openThread).toHaveBeenCalledWith("same-thread")
    )
  })
  it("does not offer resume without recovery or write permission", () => {
    render(() => (
      <TaskRecoveryStatus
        job={{
          ...job,
          canResume: false,
          recoveryIssue: "Saved work is unavailable.",
        }}
        canMutate={false}
      />
    ))
    expect(screen.queryByRole("button", { name: "Resume task" })).toBeNull()
    expect(screen.getByRole("status").textContent).toContain(
      "Saved work is unavailable"
    )
  })
})
