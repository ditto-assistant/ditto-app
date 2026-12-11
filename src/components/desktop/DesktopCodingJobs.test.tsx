import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, describe, expect, it, vi } from "vitest"
import type {
  DesktopCodingJob,
  DesktopCodingJobsEvent,
  DesktopCodingJobsStatus,
  DittoDesktopCodingJobsAPI,
} from "@/types/desktop"

const [mockUser, setMockUser] = createSignal<{ uid: string } | null>({
  uid: "u-1",
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser }),
}))

const toastError = vi.fn()
vi.mock("@/lib/toast", () => ({
  toast: { error: (...args: unknown[]) => toastError(...args) },
}))

import DesktopCodingJobs from "./DesktopCodingJobs"

function job(patch: Partial<DesktopCodingJob> = {}): DesktopCodingJob {
  return {
    id: "job-1",
    harness: "claude",
    status: "running",
    title: "Fix the failing test",
    workspaceName: "project-a",
    origin: { workflowId: "wf-1" },
    inference: {
      mode: "auto",
      route: "cliproxy",
      model: "claude-sonnet-4-6",
      reason: null,
    },
    branch: "ditto/job-1",
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    startedAt: null,
    finishedAt: null,
    output: "line one\nline two",
    outputTruncated: false,
    tools: 1,
    errorCode: null,
    result: null,
    ...patch,
  }
}

function makeStatus(
  patch: Partial<DesktopCodingJobsStatus> = {}
): DesktopCodingJobsStatus {
  return {
    enabled: false,
    connected: false,
    capabilities: {
      harnesses: [
        {
          id: "claude",
          name: "Claude Code",
          installed: true,
          ready: true,
          route: "cliproxy",
          detail: "Installed on this Mac",
        },
        {
          id: "codex",
          name: "Codex",
          installed: true,
          ready: false,
          route: null,
          detail: "",
        },
        {
          id: "opencode",
          name: "OpenCode",
          installed: false,
          ready: false,
          route: null,
          detail: "",
        },
      ],
      cliproxy: {
        state: "ready",
        available: true,
        modelCount: 3,
        detail: "CLIProxy is serving 3 models.",
      },
      workspaces: [{ name: "project-a" }],
      active: 0,
      queued: 0,
    },
    jobs: [],
    ...patch,
  }
}

function setupBridge(initial: DesktopCodingJobsStatus) {
  let listener: ((event: DesktopCodingJobsEvent) => void) | undefined
  let current = initial
  const api = {
    status: vi.fn(async () => ({ ok: true as const, value: current })),
    setEnabled: vi.fn(async (_uid: string, enabled: boolean) => {
      current = { ...current, enabled }
      return {
        ok: true as const,
        value: { enabled, connected: false },
      }
    }),
    link: vi.fn(),
    unlink: vi.fn(),
    cancel: vi.fn(async () => ({
      ok: true as const,
      value: { cancelled: true },
    })),
    job: vi.fn(),
    onEvent: vi.fn((callback: (event: DesktopCodingJobsEvent) => void) => {
      listener = callback
      return () => {
        listener = undefined
      }
    }),
  }
  window.dittoDesktop = {
    platform: "electron",
    codingJobs: api as unknown as DittoDesktopCodingJobsAPI,
  } as never
  return { api, push: (event: DesktopCodingJobsEvent) => listener?.(event) }
}

const mount = () =>
  render(() => (
    <TranslationProvider translations={{}}>
      <DesktopCodingJobs />
    </TranslationProvider>
  ))

describe("DesktopCodingJobs", () => {
  afterEach(() => {
    cleanup()
    delete window.dittoDesktop
    setMockUser({ uid: "u-1" })
    toastError.mockReset()
  })

  it("shows the opt-in off by default with what jobs would use", async () => {
    const { api } = setupBridge(makeStatus())
    mount()

    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-coding-jobs-connection").textContent
      ).toBe("Off")
    )
    expect(api.status).toHaveBeenCalledWith("u-1")
    const toggle = screen.getByRole("switch", {
      name: /Run Ditto coding jobs on this computer/i,
    }) as HTMLInputElement
    expect(toggle.checked).toBe(false)
    expect(
      screen.getByText(/with no Ditto credits used/i).textContent
    ).toContain("on a separate git branch")
    expect(screen.getByTestId("desktop-coding-jobs-project").textContent).toBe(
      "project-a"
    )
    expect(screen.getByTestId("desktop-coding-jobs-cliproxy").textContent).toBe(
      "Using CLIProxy (3 models)"
    )
    const harnesses = screen.getByTestId("desktop-coding-jobs-harnesses")
    expect(harnesses.textContent).toContain("Ready for jobs · CLIProxy")
    expect(harnesses.textContent).toContain(
      "Installed · not available for jobs yet"
    )
    expect(harnesses.textContent).toContain("Not installed")
  })

  it("turns the opt-in on for the signed-in account and follows the relay", async () => {
    const { api, push } = setupBridge(makeStatus())
    mount()
    const toggle = await screen.findByRole("switch", {
      name: /Run Ditto coding jobs on this computer/i,
    })
    await waitFor(() =>
      expect((toggle as HTMLInputElement).disabled).toBe(false)
    )
    fireEvent.click(toggle)

    await waitFor(() =>
      expect(api.setEnabled).toHaveBeenCalledWith("u-1", true)
    )
    const connection = screen.getByTestId("desktop-coding-jobs-connection")
    await waitFor(() =>
      expect(connection.textContent).toBe("Connecting to Ditto…")
    )
    push({ type: "relay", connected: true })
    await waitFor(() => expect(connection.textContent).toContain("Connected"))
  })

  it("explains a missing project folder and an unavailable CLIProxy", async () => {
    setupBridge(
      makeStatus({
        capabilities: {
          ...makeStatus().capabilities!,
          workspaces: [],
          cliproxy: {
            state: "unreachable",
            available: false,
            modelCount: 0,
            detail: "",
          },
        },
      })
    )
    mount()
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-coding-jobs-project").textContent
      ).toContain("Choose one under Local project & coding engine")
    )
    expect(screen.getByTestId("desktop-coding-jobs-cliproxy").textContent).toBe(
      "CLIProxy isn't running, so jobs use each tool's sign-in."
    )
  })

  it("lists recent jobs with output, branch and diff stat, and cancels running ones", async () => {
    const { api, push } = setupBridge(
      makeStatus({
        enabled: true,
        connected: true,
        jobs: [
          job(),
          job({
            id: "job-0",
            status: "succeeded",
            title: "Add a README",
            output: "",
            inference: {
              mode: "auto",
              route: "subscription",
              model: null,
              reason: null,
            },
            createdAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
            branch: "ditto/job-0",
            result: {
              branch: "ditto/job-0",
              commit: "abc",
              baseCommit: "def",
              stat: " README.md | 3 +++\n 1 file changed, 3 insertions(+)",
              files: [{ status: "A", path: "README.md" }],
            },
          }),
        ],
      })
    )
    mount()
    const rows = await screen.findAllByTestId("desktop-coding-job")
    expect(rows).toHaveLength(2)

    const running = rows[0]
    expect(running.textContent).toContain("Claude Code")
    expect(running.textContent).toContain("Running")
    expect(running.textContent).toContain("CLIProxy · 5m ago")
    expect(running.textContent).toContain("line two")

    const done = rows[1]
    expect(done.textContent).toContain("Own sign-in · 2h ago")
    expect(done.textContent).toContain(
      "ditto/job-0 · 1 file changed, 3 insertions(+)"
    )
    expect(within(done).queryByRole("button", { name: /Cancel/ })).toBeNull()

    push({
      type: "output",
      id: "job-1",
      output: "line one\nline two\nline three",
      outputTruncated: false,
    })
    await waitFor(() => expect(running.textContent).toContain("line three"))

    fireEvent.click(
      within(running).getByRole("button", { name: "Cancel Claude Code job" })
    )
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith("job-1"))
    expect(toastError).not.toHaveBeenCalled()

    push({ type: "job", job: job({ status: "cancelled" }) })
    await waitFor(() =>
      expect(
        within(screen.getAllByTestId("desktop-coding-job")[0]).queryByRole(
          "button",
          { name: /Cancel/ }
        )
      ).toBeNull()
    )
  })

  it("adds a new job from an event and shows failure copy, not error text", async () => {
    const { push } = setupBridge(makeStatus({ enabled: true, connected: true }))
    mount()
    await screen.findByTestId("desktop-coding-jobs-harnesses")
    expect(screen.queryByTestId("desktop-coding-jobs-list")).toBeNull()

    push({
      type: "job",
      job: job({ id: "job-9", status: "failed", errorCode: "no_workspace" }),
    })
    const row = await screen.findByTestId("desktop-coding-job")
    expect(row.textContent).toContain(
      "Choose a project folder, then run the job again."
    )
  })

  it("tells the person when a cancel did not take", async () => {
    const { api } = setupBridge(makeStatus({ jobs: [job()] }))
    api.cancel.mockResolvedValueOnce({
      ok: true as const,
      value: { cancelled: false },
    })
    mount()
    const row = await screen.findByTestId("desktop-coding-job")
    fireEvent.click(within(row).getByRole("button", { name: /Cancel/ }))
    await waitFor(() => expect(toastError).toHaveBeenCalled())
  })

  it("rereads status for the next account after a switch", async () => {
    const { api } = setupBridge(makeStatus())
    mount()
    await waitFor(() => expect(api.status).toHaveBeenCalledWith("u-1"))
    setMockUser({ uid: "u-2" })
    await waitFor(() => expect(api.status).toHaveBeenCalledWith("u-2"))
  })
})
