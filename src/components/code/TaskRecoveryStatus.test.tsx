import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"

const mocks = vi.hoisted(() => ({
  resume: vi.fn(),
  download: vi.fn(),
  notify: vi.fn(),
  user: { uid: "owner" } as { uid: string } | null,
  openThread: vi.fn(),
  invalidate: vi.fn(),
}))
vi.mock("@/api/agentJobs", () => ({
  resumeCodeTask: mocks.resume,
  downloadTaskRecovery: mocks.download,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  invalidateAgentJobScope: mocks.invalidate,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.openThread }),
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notify }))
import { TaskRecoveryStatus } from "./TaskRecoveryStatus"
import {
  clearCodeTask,
  selectCodeTask,
  selectedCodeTask,
} from "./codeModeState"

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
    mocks.user = { uid: "owner" }
  })
  it("shows cumulative spending and incomplete usage after timeout", () => {
    render(() => <TaskRecoveryStatus job={job} />)
    expect(screen.getByText(/\$1.25/)).toBeTruthy()
    expect(screen.getByText(/61/)).toBeTruthy()
    expect(screen.getByText(/Usage incomplete/)).toBeTruthy()
    expect(screen.getByText(/Task timed out/)).toBeTruthy()
    expect(screen.getByText(/72.0/)).toBeTruthy()
  })
  it("shows spending on a weekly plan as a share of the week, not an amount", () => {
    render(() => (
      <TaskRecoveryStatus
        job={{
          ...job,
          taskUsage: {
            ...job.taskUsage!,
            weekly: true,
            planShare: 0.5,
            walletCredits: 100_000_000,
          },
        }}
      />
    ))
    expect(
      screen.getByText(/50% of weekly usage \+ 100M Ditto usage credits/)
    ).toBeTruthy()
    expect(screen.queryByText(/\$/)).toBeNull()
  })
  it.each(["DISPATCH_FAILED", "EXECUTION_START_FAILED", "RUNNER_START_FAILED"])(
    "says a task that never started (%s) can be started again",
    (errorCode) => {
      render(() => (
        <TaskRecoveryStatus
          job={{ ...job, errorCode, canResume: false, recovery: undefined }}
        />
      ))
      expect(screen.getByText(/This task didn't start/)).toBeTruthy()
      expect(screen.queryByText(/Task timed out/)).toBeNull()
    }
  )
  it("does not call a timed-out run unstarted", () => {
    render(() => <TaskRecoveryStatus job={job} />)
    expect(screen.queryByText(/This task didn't start/)).toBeNull()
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
  it("reports signed-out Resume through the sign-in error contract", () => {
    mocks.user = null
    render(() => <TaskRecoveryStatus job={job} />)
    fireEvent.click(screen.getByRole("button", { name: "Resume task" }))
    expect(mocks.resume).not.toHaveBeenCalled()
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.objectContaining({ status: 401 }),
      expect.anything(),
      expect.anything()
    )
  })
  it("clears the previous legacy selection before opening a resumed Router thread", async () => {
    selectCodeTask({ uid: "owner", kgID: "same-space", jobId: "old-legacy" })
    mocks.resume.mockResolvedValue({ ...job, id: "next-run" })
    mocks.openThread.mockImplementation(() => {
      expect(selectedCodeTask("owner", "same-space")).toBeUndefined()
      expect(
        sessionStorage.getItem("code:selected:owner:same-space")
      ).toBeNull()
    })
    try {
      render(() => <TaskRecoveryStatus job={job} />)
      fireEvent.click(screen.getByRole("button", { name: "Resume task" }))
      await waitFor(() =>
        expect(mocks.openThread).toHaveBeenCalledWith("same-thread")
      )
      expect(mocks.notify).not.toHaveBeenCalled()
    } finally {
      clearCodeTask("owner", "same-space")
      mocks.openThread.mockReset()
    }
  })
  it("claims one archive download until the pending request settles", async () => {
    vi.useFakeTimers()
    let resolve!: (blob: Blob) => void
    mocks.download.mockReturnValue(
      new Promise<Blob>((done) => {
        resolve = done
      })
    )
    const objectURL = vi.fn(() => "blob:qa-archive")
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = objectURL
        static revokeObjectURL = vi.fn()
      }
    )
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.isConnected).toBe(true)
      })
    try {
      render(() => (
        <TaskRecoveryStatus job={{ ...job, workspaceArchiveUrl: "saved" }} />
      ))
      const button = screen.getByRole("button", {
        name: "Download saved work",
      })
      fireEvent.click(button)
      fireEvent.click(button)
      flush()
      expect(mocks.download).toHaveBeenCalledTimes(1)
      expect(button).toBeDisabled()
      resolve(new Blob(["archive"]))
      await Promise.resolve()
      await Promise.resolve()
      expect(click).toHaveBeenCalledTimes(1)
      expect(mocks.notify).not.toHaveBeenCalled()
      expect(document.querySelector('a[href="blob:qa-archive"]')).toBeNull()
      expect(button).not.toBeDisabled()
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
      click.mockRestore()
      vi.unstubAllGlobals()
    }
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
