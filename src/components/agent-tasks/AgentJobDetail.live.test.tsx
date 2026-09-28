/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob, AgentJobEvent } from "@/api/agentJobs"

const live = vi.hoisted(() => ({
  events: [] as AgentJobEvent[],
  invalidate: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "actor" }) }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobEvents: () => ({
    events: () => live.events,
    isLoading: () => false,
  }),
  useAgentJobArtifacts: () => ({ isPending: false, data: { artifacts: [] } }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ requestFiles: vi.fn() }))
vi.mock("@/lib/queryClient", () => ({
  queryClient: { invalidateQueries: live.invalidate },
}))
vi.mock("./AgentJobArtifacts", () => ({ AgentJobArtifacts: () => null }))
vi.mock("./JobTranscript", () => ({
  JobTranscript: () => <div data-testid="job-transcript" />,
}))

import { AgentJobDetail } from "./AgentJobDetail"

const running = {
  id: "pi-job",
  userId: "actor",
  kgId: "",
  workspaceId: "workspace",
  status: "running",
  prompt: "Write four scripts",
  executionKind: "agent",
  harness: "pi",
  model: "openai/gpt-6-sol",
  billingMode: "ditto_tokens",
  timeoutSeconds: 4200,
  tools: [],
  modelCalls: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  estimatedCostMillicents: 0,
  runtimeSeconds: 0,
  attempt: 1,
  maxAttempts: 2,
  firstEventAt: null,
  createdAt: "2026-09-28T07:51:00Z",
  updatedAt: "2026-09-28T07:51:00Z",
} as unknown as AgentJob

const detail = (job: () => AgentJob) => (
  <AgentJobDetail
    job={job()}
    canMutate
    onBack={vi.fn()}
    onApprove={vi.fn()}
    onDelete={vi.fn()}
    onCancel={vi.fn()}
  />
)

describe("AgentJobDetail while a task runs", () => {
  beforeEach(() => {
    live.events = []
    live.invalidate.mockClear()
  })

  it("readies the Steer bar with the agent's first event, not the slower job poll", () => {
    // Observed on a preview: "Agent is starting up…" under the agent's reply,
    // because the job (and its firstEventAt) is polled less often than its
    // events.
    live.events = [
      {
        id: 1,
        jobId: "pi-job",
        eventType: "agent_action",
        payload: { label: "bash", content: '{"command":"ls"}' },
        createdAt: "2026-09-28T07:51:10Z",
      },
    ]
    render(() => detail(() => running))
    const input = screen.getByRole("textbox")
    expect(input).not.toBeDisabled()
    expect(input.getAttribute("placeholder")).toBe(
      "Message the agent to steer it…"
    )
  })

  it("still says starting up before any work event", () => {
    render(() => detail(() => running))
    expect(screen.getByRole("textbox").getAttribute("placeholder")).toBe(
      "Agent is starting up…"
    )
  })

  it("refreshes the task lists when it sees the run end", () => {
    const [job, setJob] = createSignal(running)
    render(() => detail(job))
    expect(live.invalidate).not.toHaveBeenCalledWith({
      queryKey: ["agent-jobs"],
    })
    setJob({ ...running, status: "completed" } as AgentJob)
    expect(live.invalidate).toHaveBeenCalledWith({ queryKey: ["agent-jobs"] })
  })
})
