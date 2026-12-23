/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

// The card is still actionable (awaiting approval) so the billing line reflects
// the proposed harness. Mocks mirror JobApprovalCard.stale.test.tsx.
const mocks = vi.hoisted(() => ({
  liveData: undefined as unknown,
  livePending: false,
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
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/hooks/useKeyStorage", () => ({
  useUserKeyStorage: () => ({ isPending: false, data: { keys: [] } }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  invalidateAgentJobScope: vi.fn(),
  useAgentJobDetail: () => ({
    get data() {
      return mocks.liveData
    },
    get isPending() {
      return mocks.livePending
    },
  }),
  useAgentJobScope: () => ({ isSuccess: false, data: undefined }),
  useAgentJobArtifacts: () => ({ isPending: true, data: undefined }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ...mocks.graph, canWrite: true }),
}))
vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: vi.fn(),
}))
vi.mock("@/api/agentJobs", () => ({
  approveAgentJob: vi.fn(),
  cancelAgentJob: vi.fn(),
}))

import { JobApprovalCard } from "./JobApprovalCard"
import type { JSX } from "@solidjs/web"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const baseProposal = {
  kind: "job_approval_proposal" as const,
  status: "awaiting_approval",
  jobId: "job-1",
  prompt: "Build the feature",
  kgID: "app_feedback_owner",
  billingMode: "ditto_tokens",
}

describe("JobApprovalCard billing label (#2098)", () => {
  beforeEach(() => {
    mocks.liveData = {
      id: "job-1",
      status: "awaiting_approval",
      prompt: "Build the feature",
    }
    mocks.livePending = false
  })

  it("shows the user's own key for a BYO harness instead of the raw billingMode", () => {
    render(
      withQuery(() => (
        <JobApprovalCard
          proposal={{ ...baseProposal, harness: "claude-code" }}
        />
      ))
    )
    expect(screen.getByText("Your Anthropic key")).toBeTruthy()
    // The misleading platform value must not leak through.
    expect(screen.queryByText("ditto_tokens")).toBeNull()
  })

  it("humanizes the billingMode for the default Ditto Code harness", () => {
    render(
      withQuery(() => (
        <JobApprovalCard
          proposal={{ ...baseProposal, harness: "ditto-code" }}
        />
      ))
    )
    expect(screen.getByText("Ditto credits")).toBeTruthy()
    expect(screen.queryByText("ditto_tokens")).toBeNull()
  })
})
