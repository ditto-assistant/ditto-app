/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"

const mocks = vi.hoisted(() => ({
  activeThreadId: null as string | null,
  jobs: [] as AgentJob[],
  cancelJob: vi.fn(),
  connectGitHub: vi.fn(),
  openNewAgent: vi.fn(),
  refetchJobs: vi.fn(),
  requestSubjectView: vi.fn(),
  track: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Archive: Icon,
    Boxes: Icon,
    Check: Icon,
    ChevronRight: Icon,
    Circle: Icon,
    Code2: Icon,
    ExternalLink: Icon,
    FileCode2: Icon,
    Folder: Icon,
    FolderClosed: Icon,
    GitBranch: Icon,
    Github: Icon,
    History: Icon,
    ListChecks: Icon,
    Loader2: Icon,
    Network: Icon,
    PanelRight: Icon,
    Play: Icon,
    RefreshCw: Icon,
    ShieldCheck: Icon,
    Terminal: Icon,
    Timer: Icon,
  }
})

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
  }),
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobsList: () => ({
    isPending: false,
    data: { jobs: mocks.jobs, total: mocks.jobs.length },
    refetch: mocks.refetchJobs,
  }),
  useAgentJobEvents: () => ({
    isLoading: false,
    data: { events: [] },
  }),
  useAgentJobActions: () => ({
    cancelJob: mocks.cancelJob,
  }),
  useRunningJobCount: () => ({
    count: () => mocks.jobs.filter((job) => job.status === "running").length,
    hasAnyJobs: () => mocks.jobs.some((job) => job.status === "running"),
    isLoading: () => false,
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactCount: () => ({ data: 0 }),
}))

vi.mock("@/hooks/useGitHub", () => ({
  useGitHubOAuth: () => ({ connect: mocks.connectGitHub }),
  useGitHubRepos: () => ({ isLoading: false, data: [] }),
  useGitHubStatus: () => ({ isLoading: false, data: { connected: false } }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSubjectView: mocks.requestSubjectView,
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newAgent: "newAgent" },
  useModal: () => ({
    createOpenHandler: () => mocks.openNewAgent,
  }),
}))

vi.mock("@/hooks/useTopSubjects", () => ({
  useTopSubjects: () => ({
    topSubjects: () => [],
    totalCount: () => 0,
    isPending: () => false,
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: Parameters<typeof mocks.track>) => mocks.track(...args),
}))

vi.mock("@/lib/recentRepos", () => ({
  deriveRepoFullName: (url: string) =>
    url.replace(/^https:\/\/github.com\//, ""),
  getRecentRepos: () => [],
}))

import { CodeWorkspaceSurface } from "@/components/code-workspace/CodeWorkspaceSurface"

const makeJob = (overrides: Partial<AgentJob> = {}): AgentJob => ({
  id: "job-1",
  userId: "user-123",
  workspaceId: "main",
  status: "completed",
  prompt: "Fix code task visibility",
  model: "gpt-5.4-mini",
  billingMode: "ditto_tokens",
  timeoutSeconds: 900,
  tools: [],
  repoUrl: "https://github.com/ditto-assistant/ditto-app",
  output: "Completed.",
  modelCalls: 1,
  inputTokens: 10,
  outputTokens: 5,
  totalTokens: 15,
  estimatedCostMillicents: 0,
  runtimeSeconds: 2,
  attempt: 1,
  maxAttempts: 1,
  createdAt: "2026-06-15T17:00:00.000Z",
  updatedAt: "2026-06-15T17:01:00.000Z",
  completedAt: "2026-06-15T17:01:00.000Z",
  ...overrides,
})

describe("CodeWorkspaceSurface", () => {
  beforeEach(() => {
    mocks.activeThreadId = null
    mocks.jobs.length = 0
    mocks.cancelJob.mockClear()
    mocks.connectGitHub.mockClear()
    mocks.openNewAgent.mockClear()
    mocks.refetchJobs.mockClear()
    mocks.requestSubjectView.mockClear()
    mocks.track.mockClear()
  })

  it("renders jobs returned by the workspace-scoped task query", () => {
    mocks.jobs.push(makeJob({ workspaceId: "server-normalized-workspace" }))

    render(() => <CodeWorkspaceSurface embedded />)

    expect(
      screen.getAllByText("Fix code task visibility").length
    ).toBeGreaterThan(0)
    expect(
      screen.queryByText("No Ditto Code tasks yet")
    ).not.toBeInTheDocument()
  })
})
