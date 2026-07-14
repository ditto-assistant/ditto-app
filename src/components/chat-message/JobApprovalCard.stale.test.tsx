/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

// The live self-heal fetch is what tells the card whether its snapshot is stale.
const mocks = vi.hoisted(() => ({
  liveData: undefined as unknown,
  livePending: false,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobDetail: () => ({
    get data() {
      return mocks.liveData
    },
    get isPending() {
      return mocks.livePending
    },
  }),
}))
vi.mock("@/api/agentJobs", () => ({
  approveAgentJob: vi.fn(),
  cancelAgentJob: vi.fn(),
}))

import { JobApprovalCard } from "./JobApprovalCard"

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
}

describe("JobApprovalCard stale indicator (#1734)", () => {
  beforeEach(() => {
    mocks.liveData = undefined
    mocks.livePending = false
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
})
