import { Errored, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

// The live self-heal fetch is what tells the card whether its snapshot is stale.
const mocks = vi.hoisted(() => ({
  liveData: undefined as unknown,
  livePending: false,
  liveError: false,
  artifacts: undefined as unknown,
  viewArtifact: vi.fn(),
  invalidateQueries: vi.fn(),
  requestTask: vi.fn(),
  approveJob: vi.fn(),
  legacyScope: undefined as { jobId: string; kgID: string } | undefined,
  graph: {
    alias: "feedback",
    kgID: "app_feedback_owner",
    status: "resolved",
    ready: true,
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  invalidateAgentJobScope: vi.fn(),
  // Disabled (no job id) reads as no data, like the real hook, so the
  // pre-approval self-heal query stays out of a dispatched card.
  useAgentJobDetail: (jobId: () => string | undefined) => ({
    get data() {
      if (jobId() && mocks.liveError) {
        throw new Error("live job fetch failed")
      }
      return jobId() ? mocks.liveData : undefined
    },
    get isPending() {
      return !jobId() || mocks.livePending
    },
    get isError() {
      return !!jobId() && mocks.liveError
    },
    get isRefetchError() {
      return false
    },
    get isSuccess() {
      return (
        !!jobId() &&
        !mocks.livePending &&
        !mocks.liveError &&
        mocks.liveData !== undefined
      )
    },
  }),
  useAgentJobArtifacts: () => ({
    get data() {
      return mocks.artifacts
    },
    get isPending() {
      return mocks.artifacts === undefined
    },
    get isSuccess() {
      return mocks.artifacts !== undefined
    },
  }),
  useAgentJobScope: () => ({
    get isSuccess() {
      return mocks.legacyScope !== undefined
    },
    get data() {
      return mocks.legacyScope
    },
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ...mocks.graph, canWrite: true }),
}))
vi.mock("@/lib/queryClient", () => ({
  queryClient: { invalidateQueries: mocks.invalidateQueries },
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: mocks.viewArtifact }),
}))
vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: mocks.requestTask,
}))
vi.mock("@/api/agentJobs", () => ({
  approveAgentJob: mocks.approveJob,
  cancelAgentJob: vi.fn(),
}))

import { JobApprovalCard } from "./JobApprovalCard"
import { JobApprovalProposalSchema } from "./jobApprovalCardProtocol"
import type { JSX } from "@solidjs/web"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const proposal = {
  kind: "job_approval_proposal" as const,
  status: "awaiting_approval",
  jobId: "job-1",
  prompt: "Build the original feature",
  kgID: "app_feedback_owner",
}

describe("JobApprovalCard stale indicator (#1734)", () => {
  beforeEach(() => {
    mocks.liveData = undefined
    mocks.livePending = false
    mocks.liveError = false
    mocks.artifacts = undefined
    mocks.viewArtifact.mockReset()
    mocks.invalidateQueries.mockReset()
    mocks.requestTask.mockReset()
    mocks.approveJob.mockReset()
    mocks.legacyScope = undefined
    mocks.graph = {
      alias: "feedback",
      kgID: "app_feedback_owner",
      status: "resolved",
      ready: true,
    }
  })

  it("shows no 'Updated' badge when the live job matches the card snapshot", () => {
    mocks.liveData = {
      id: "job-1",
      status: "awaiting_approval",
      prompt: "Build the original feature",
    }
    render(withQuery(() => <JobApprovalCard proposal={proposal} />))
    expect(screen.queryByText(/updated/i)).toBeNull()
    // Still actionable.
    expect(screen.getByRole("button", { name: /approve & run/i })).toBeTruthy()
  })

  it("marks the card stale and shows the latest prompt when instructions changed", () => {
    mocks.liveData = {
      id: "job-1",
      status: "awaiting_approval",
      prompt: "Build the CORRECTED feature with new requirements",
    }
    render(withQuery(() => <JobApprovalCard proposal={proposal} />))
    // The "Updated" badge appears (exact match, not the longer note text).
    expect(screen.getByText(/^updated$/i)).toBeTruthy()
    // The latest (server) prompt is shown, not the stale snapshot.
    expect(screen.getByText(/build the corrected feature/i)).toBeTruthy()
    expect(screen.queryByText(/build the original feature/i)).toBeNull()
  })

  it("does not mark stale once the job is no longer awaiting approval", () => {
    // A dispatched job is no longer actionable, so staleness is moot.
    mocks.liveData = {
      id: "job-1",
      status: "running",
      prompt: "Build the CORRECTED feature with new requirements",
    }
    render(withQuery(() => <JobApprovalCard proposal={proposal} />))
    expect(screen.queryByText(/^updated$/i)).toBeNull()
  })

  it("identifies specialized DOCX proposals without calling them Ditto Code", () => {
    mocks.liveData = {
      id: "docx-1",
      status: "awaiting_approval",
      prompt: "Create a one-page executive resume",
    }
    render(
      withQuery(() => (
        <JobApprovalCard
          proposal={{
            ...proposal,
            jobId: "docx-1",
            prompt: "Create a one-page executive resume",
            executionKind: "docx",
          }}
        />
      ))
    )
    expect(screen.getAllByText(/docx studio/i).length).toBeGreaterThan(0)
    expect(screen.queryByText(/ditto code/i)).toBeNull()
  })

  it("opens the exact queued task with a 44px accessible action", async () => {
    mocks.liveData = {
      id: "docx-1",
      status: "running",
      prompt: "Restyle the report",
    }
    render(
      withQuery(() => (
        <JobApprovalCard
          proposal={{
            ...proposal,
            jobId: "docx-1",
            status: "running",
            prompt: "Restyle the report",
            executionKind: "docx",
          }}
        />
      ))
    )

    const action = screen.getByRole("button", {
      name: "Open task docx-1 in Tasks",
    })
    expect(action.className).toContain("min-h-11")
    await fireEvent.click(action)
    flush()
    expect(mocks.requestTask).toHaveBeenCalledWith({
      jobId: "docx-1",
      userId: "u1",
      kgID: "app_feedback_owner",
    })
  })

  const runningDocx = {
    ...proposal,
    jobId: "docx-1",
    status: "running",
    prompt: "Restyle the report",
    executionKind: "docx" as const,
  }

  it("keeps a running DOCX card queued with no document link", () => {
    mocks.liveData = { id: "docx-1", status: "running", prompt: "x" }
    render(withQuery(() => <JobApprovalCard proposal={runningDocx} />))
    expect(screen.getByText("Document queued")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /open document/i })).toBeNull()
  })

  it("opens the finished DOCX directly from the card (#2232)", async () => {
    mocks.liveData = { id: "docx-1", status: "completed", prompt: "x" }
    mocks.artifacts = {
      artifacts: [
        {
          id: "notes",
          agentId: "agent-1",
          path: "notes.md",
          fileType: "md",
          contentType: "text/markdown",
        },
        {
          id: "doc-art",
          agentId: "agent-1",
          path: "reports/risk_status.docx",
          fileType: "docx",
          contentType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        },
      ],
      manifest: [],
    }
    render(withQuery(() => <JobApprovalCard proposal={runningDocx} />))
    expect(screen.getByText("Document ready")).toBeTruthy()
    const open = screen.getByRole("button", { name: /open document/i })
    expect(open).toBeEnabled()
    await fireEvent.click(open)
    flush()
    expect(mocks.viewArtifact).toHaveBeenCalledWith("doc-art", "agent-1")
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["agent-artifacts"],
    })
    // The exact-task link stays alongside the document link.
    expect(
      screen.getByRole("button", { name: "Open task docx-1 in Tasks" })
    ).toBeTruthy()
  })

  it("waits for the run's artifacts before offering the document", () => {
    mocks.liveData = { id: "docx-1", status: "completed", prompt: "x" }
    render(withQuery(() => <JobApprovalCard proposal={runningDocx} />))
    const pending = screen.getByRole("button", { name: /finding document/i })
    expect(pending).toBeDisabled()
  })

  it("says the document failed and points at the task", () => {
    mocks.liveData = { id: "docx-1", status: "failed", prompt: "x" }
    render(withQuery(() => <JobApprovalCard proposal={runningDocx} />))
    expect(screen.getByText("Document failed")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /open document/i })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Open task docx-1 in Tasks" })
    ).toBeTruthy()
  })

  it("says a DOCX run stopped after approval was cancelled", () => {
    mocks.liveData = { id: "docx-1", status: "cancelled", prompt: "x" }
    render(withQuery(() => <JobApprovalCard proposal={runningDocx} />))
    expect(screen.getByText("Document cancelled")).toBeTruthy()
    expect(screen.queryByText("Document queued")).toBeNull()
    expect(screen.queryByText(/is building and checking/i)).toBeNull()
    expect(screen.queryByRole("button", { name: /open document/i })).toBeNull()
  })

  it("preserves DOCX edit source fields from the durable tool result", () => {
    expect(
      JobApprovalProposalSchema.parse({
        kind: "job_approval_proposal",
        status: "awaiting_approval",
        jobId: "docx-edit-1",
        prompt: "Restyle the report",
        executionKind: "docx",
        sourceArtifactId: "artifact-123",
        sourcePath: "reports/risk_status.docx",
        baseRevision: 7,
        kgID: "app_feedback_owner",
      })
    ).toMatchObject({
      jobId: "docx-edit-1",
      sourceArtifactId: "artifact-123",
      sourcePath: "reports/risk_status.docx",
      baseRevision: 7,
      kgID: "app_feedback_owner",
    })
  })

  it("does not approve or navigate while a shared alias is unresolved", async () => {
    mocks.graph = {
      alias: "feedback",
      kgID: "",
      status: "loading",
      ready: false,
    }
    mocks.liveData = {
      id: "docx-1",
      status: "awaiting_approval",
      prompt: "Restyle the report",
    }
    render(
      withQuery(() => (
        <JobApprovalCard
          proposal={{
            ...proposal,
            jobId: "docx-1",
            executionKind: "docx",
          }}
        />
      ))
    )

    const approve = screen.getByRole("button", { name: /approve & run/i })
    expect(approve).toBeDisabled()
    await fireEvent.click(approve)
    flush()
    expect(mocks.approveJob).not.toHaveBeenCalled()
    expect(mocks.requestTask).not.toHaveBeenCalled()
  })

  it("resolves a legacy DOCX card to its persisted shared KG before approving", async () => {
    mocks.legacyScope = {
      jobId: "legacy-shared",
      kgID: "app_feedback_owner",
    }
    mocks.liveData = {
      id: "legacy-shared",
      status: "awaiting_approval",
      prompt: "Restyle the report",
    }
    render(
      withQuery(() => (
        <JobApprovalCard
          proposal={{
            ...proposal,
            jobId: "legacy-shared",
            executionKind: "docx",
            kgID: undefined,
          }}
        />
      ))
    )

    const approve = screen.getByRole("button", { name: /approve & run/i })
    expect(approve).toBeEnabled()
    await fireEvent.click(approve)
    flush()
    expect(mocks.approveJob).toHaveBeenCalledWith("u1", "legacy-shared")
  })

  it("resolves authoritative blank KG for a legacy personal-main DOCX card", () => {
    mocks.graph = {
      alias: "main",
      kgID: "",
      status: "main",
      ready: true,
    }
    mocks.legacyScope = { jobId: "legacy-main", kgID: "" }
    mocks.liveData = {
      id: "legacy-main",
      status: "awaiting_approval",
      prompt: "Restyle the report",
    }
    render(
      withQuery(() => (
        <JobApprovalCard
          proposal={{
            ...proposal,
            jobId: "legacy-main",
            executionKind: "docx",
            kgID: undefined,
          }}
        />
      ))
    )

    expect(screen.getByRole("button", { name: /approve & run/i })).toBeEnabled()
  })

  it("resolves a legacy Ditto Code card to its persisted company KG", async () => {
    mocks.legacyScope = {
      jobId: "legacy-code-company",
      kgID: "app_feedback_owner",
    }
    mocks.liveData = {
      id: "legacy-code-company",
      status: "awaiting_approval",
      prompt: "Update the company dashboard",
    }
    render(
      withQuery(() => (
        <JobApprovalCard
          proposal={{
            ...proposal,
            jobId: "legacy-code-company",
            prompt: "Update the company dashboard",
            kgID: undefined,
          }}
        />
      ))
    )

    const approve = screen.getByRole("button", { name: /approve & run/i })
    expect(approve).toBeEnabled()
    await fireEvent.click(approve)
    flush()
    expect(mocks.approveJob).toHaveBeenCalledWith("u1", "legacy-code-company")
  })

  it("blocks a legacy Ditto Code card outside its persisted company KG", () => {
    mocks.graph = {
      alias: "main",
      kgID: "",
      status: "main",
      ready: true,
    }
    mocks.legacyScope = {
      jobId: "legacy-code-company",
      kgID: "app_feedback_owner",
    }
    mocks.liveData = {
      id: "legacy-code-company",
      status: "awaiting_approval",
      prompt: "Update the company dashboard",
    }
    render(
      withQuery(() => (
        <JobApprovalCard
          proposal={{
            ...proposal,
            jobId: "legacy-code-company",
            prompt: "Update the company dashboard",
            kgID: undefined,
          }}
        />
      ))
    )

    expect(
      screen.getByRole("button", { name: /approve & run/i })
    ).toBeDisabled()
  })

  it("fails a legacy Ditto Code card closed when persisted scope is unavailable", async () => {
    mocks.graph = {
      alias: "main",
      kgID: "",
      status: "main",
      ready: true,
    }
    mocks.legacyScope = undefined
    mocks.liveData = {
      id: "legacy-code-unknown",
      status: "awaiting_approval",
      prompt: "Update the dashboard",
    }
    render(
      withQuery(() => (
        <JobApprovalCard
          proposal={{
            ...proposal,
            jobId: "legacy-code-unknown",
            prompt: "Update the dashboard",
            kgID: undefined,
          }}
        />
      ))
    )

    const approve = screen.getByRole("button", { name: /approve & run/i })
    expect(approve).toBeDisabled()
    await fireEvent.click(approve)
    flush()
    expect(mocks.approveJob).not.toHaveBeenCalled()
  })

  it("does not crash the surrounding error boundary when the live job query errors", () => {
    mocks.liveError = true
    render(
      withQuery(() => (
        <Errored fallback={() => <div>chat-crashed</div>}>
          <JobApprovalCard proposal={proposal} />
        </Errored>
      ))
    )
    expect(screen.queryByText("chat-crashed")).toBeNull()
    expect(screen.getByRole("button", { name: /approve & run/i })).toBeTruthy()
  })
})
