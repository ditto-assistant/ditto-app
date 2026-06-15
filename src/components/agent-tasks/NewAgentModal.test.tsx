/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mockCloseHandler = vi.fn()
const mockCreateCloseHandler = vi.fn(() => mockCloseHandler)
const mockWithScrollPreservationSync = vi.fn(
  (action: () => void, _options?: { durationMs?: number }) => action()
)
const mockActiveThreadId = vi.fn<() => string | null>(() => null)

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Layers: Icon,
    Loader2: Icon,
    Terminal: Icon,
  }
})

vi.mock("sonner-solid", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock("@/api/agentJobs", () => ({
  createAgentJob: vi.fn(),
}))

vi.mock("@/api/agentWorkflows", () => ({
  approveAgentWorkflow: vi.fn(),
  cancelAgentWorkflow: vi.fn(),
  createAgentWorkflow: vi.fn(),
}))

vi.mock("@/components/agent-tasks/RepoPicker", () => ({
  RepoPicker: () => <div data-testid="repo-picker" />,
}))

vi.mock("@/components/modals/Modal", () => ({
  default: (props: {
    title: string
    tabs?: Array<{ id: string; content: JSX.Element }>
    children?: JSX.Element
    onRequestClose?: () => void
  }) => (
    <div role="dialog" aria-label={props.title}>
      <button aria-label="Close" onClick={props.onRequestClose}>
        Close
      </button>
      {props.tabs?.[0]?.content ?? props.children}
    </div>
  ),
}))

vi.mock("@/components/ui/button", () => ({
  Button: (props: {
    children: JSX.Element
    onClick?: () => void
    disabled?: boolean
    variant?: string
  }) => (
    <button onClick={props.onClick} disabled={props.disabled}>
      {props.children}
    </button>
  ),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-123" }),
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => false,
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newAgent: 12 },
  useModal: () => ({
    createCloseHandler: mockCreateCloseHandler,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: mockActiveThreadId,
  }),
}))

vi.mock("@/lib/queryClient", () => ({
  queryClient: {
    invalidateQueries: vi.fn(),
  },
}))

vi.mock("@/lib/recentRepos", () => ({
  addRecentRepo: vi.fn(),
  deriveRepoFullName: vi.fn(() => "owner/repo"),
}))

vi.mock("@/lib/scroll-preservation", () => ({
  withScrollPreservationSync: (
    action: () => void,
    options?: { durationMs?: number }
  ) => mockWithScrollPreservationSync(action, options),
}))

import { createAgentJob } from "@/api/agentJobs"
import { NewAgentModal } from "@/components/agent-tasks/NewAgentModal"

const mockCreateAgentJob = vi.mocked(createAgentJob)

describe("NewAgentModal", () => {
  beforeEach(() => {
    mockCloseHandler.mockClear()
    mockCreateCloseHandler.mockClear()
    mockWithScrollPreservationSync.mockClear()
    mockActiveThreadId.mockReturnValue(null)
    mockCreateAgentJob.mockReset()
  })

  it("preserves chat scroll when Cancel dismisses the modal", () => {
    render(() => <NewAgentModal />)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    expect(mockWithScrollPreservationSync).toHaveBeenCalledWith(
      mockCloseHandler,
      { durationMs: 1800 }
    )
    expect(mockCloseHandler).toHaveBeenCalledOnce()
  })

  it("preserves chat scroll when the modal close affordance dismisses it", () => {
    render(() => <NewAgentModal />)

    fireEvent.click(screen.getByRole("button", { name: "Close" }))

    expect(mockWithScrollPreservationSync).toHaveBeenCalledWith(
      mockCloseHandler,
      { durationMs: 1800 }
    )
    expect(mockCloseHandler).toHaveBeenCalledOnce()
  })

  it("creates new tasks in the currently selected workspace", async () => {
    mockActiveThreadId.mockReturnValue("agent-42")
    mockCreateAgentJob.mockResolvedValue({
      id: "job-1",
      userId: "user-123",
      workspaceId: "agent-42",
      status: "pending",
      prompt: "Make the code tab work",
      model: "gpt-5.4-mini",
      billingMode: "ditto_tokens",
      timeoutSeconds: 900,
      tools: [],
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostMillicents: 0,
      runtimeSeconds: 0,
      attempt: 1,
      maxAttempts: 1,
      createdAt: "2026-06-15T17:00:00.000Z",
      updatedAt: "2026-06-15T17:00:00.000Z",
    })

    render(() => <NewAgentModal />)

    fireEvent.input(screen.getByPlaceholderText(/Describe what you want/i), {
      target: { value: "Make the code tab work" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Run task" }))

    await waitFor(() =>
      expect(mockCreateAgentJob).toHaveBeenCalledWith("user-123", {
        prompt: "Make the code tab work",
        workspaceId: "agent-42",
        billingMode: "ditto_tokens",
        repoUrl: undefined,
      })
    )
  })
})
