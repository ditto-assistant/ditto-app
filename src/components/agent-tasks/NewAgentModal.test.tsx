/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mockCloseHandler = vi.fn()
const mockCreateCloseHandler = vi.fn(() => mockCloseHandler)
const mockWithScrollPreservationSync = vi.fn(
  (action: () => void, _options?: { durationMs?: number }) => action()
)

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
  RepoPicker: (props: { value: string; onChange: (value: string) => void }) => (
    <input
      data-testid="repo-picker"
      value={props.value}
      onInput={(event) => props.onChange(event.currentTarget.value)}
    />
  ),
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
import {
  NewAgentModal,
  setNewAgentTaskDefaults,
} from "@/components/agent-tasks/NewAgentModal"

describe("NewAgentModal", () => {
  beforeEach(() => {
    mockCloseHandler.mockClear()
    mockCreateCloseHandler.mockClear()
    mockWithScrollPreservationSync.mockClear()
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

  it("uses the Code workspace repo default when dispatching a task", async () => {
    const repoUrl = "https://github.com/ditto-assistant/backend"
    vi.mocked(createAgentJob).mockResolvedValue({ id: "job-123" } as never)
    setNewAgentTaskDefaults({ repoUrl })

    render(() => <NewAgentModal />)

    expect((screen.getByTestId("repo-picker") as HTMLInputElement).value).toBe(
      repoUrl
    )

    fireEvent.input(screen.getByPlaceholderText(/Describe what/), {
      target: { value: "Build the project" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Run task" }))

    await waitFor(() =>
      expect(createAgentJob).toHaveBeenCalledWith(
        "user-123",
        expect.objectContaining({ repoUrl })
      )
    )
  })
})
