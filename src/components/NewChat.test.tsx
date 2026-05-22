import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  setActiveThreadId: vi.fn(),
  setEditingSession: vi.fn(),
  focusMainInput: vi.fn(),
  registerBeforeSubmitCallback: vi.fn(),
  createOpenHandler: vi.fn(() => vi.fn()),
  requestThreadView: vi.fn(),
  track: vi.fn(),
}))

const mockSessions = createSignal([
  {
    id: "thread-research",
    agentID: "agent-research",
    title: "Research",
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
  },
  {
    id: "agent-ops",
    title: "Ops",
    updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
  },
])

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ displayName: "Peyton" }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isLoading: false,
    data: { firstName: "Peyton" },
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: mockSessions[0],
    setActiveThreadId: mocks.setActiveThreadId,
    setEditingSession: mocks.setEditingSession,
  }),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    focusMainInput: mocks.focusMainInput,
    registerBeforeSubmitCallback: mocks.registerBeforeSubmitCallback,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestThreadView: mocks.requestThreadView,
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: "newThread" },
  useModal: () => ({
    createOpenHandler: mocks.createOpenHandler,
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: (props: { children: JSX.Element }) => <>{props.children}</>,
  TooltipContent: (props: { children: JSX.Element }) => (
    <div>{props.children}</div>
  ),
  TooltipTrigger: (props: { children: JSX.Element }) => <>{props.children}</>,
}))

vi.mock("lucide-solid", () => ({
  ArrowUpRight: () => <span data-testid="icon-open" />,
  Bot: () => <span data-testid="icon-bot" />,
  Plus: () => <span data-testid="icon-plus" />,
}))

import NewChat from "./NewChat"

describe("NewChat", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSessions[1]([
      {
        id: "thread-research",
        agentID: "agent-research",
        title: "Research",
        updatedAt: new Date(Date.now() - 60_000).toISOString(),
      },
      {
        id: "agent-ops",
        title: "Ops",
        updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
      },
    ])
  })

  it("shows agents as visible choices instead of a dropdown trigger", () => {
    render(() => <NewChat />)

    expect(
      screen
        .getAllByRole("button", { name: /Main Agent/ })
        .find((button) => button.getAttribute("aria-pressed") === "true")
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: /Research/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Ops/ })).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Send to/ })
    ).not.toBeInTheDocument()
  })

  it("opens the selected agent thread", () => {
    render(() => <NewChat />)

    fireEvent.click(screen.getByRole("button", { name: /Research/ }))
    fireEvent.click(screen.getByRole("button", { name: "Open Research chat" }))

    expect(mocks.setActiveThreadId).toHaveBeenCalledWith("thread-research", {
      agentId: "agent-research",
    })
    expect(mocks.requestThreadView).toHaveBeenCalled()
    expect(mocks.track).toHaveBeenCalledWith("new_chat", {
      action: "open_agent_thread",
      agent: "agent-research",
    })
  })

  it("preserves the selected agent id when submitting from the home picker", () => {
    render(() => <NewChat />)

    fireEvent.click(screen.getByRole("button", { name: /Research/ }))
    const beforeSubmit =
      mocks.registerBeforeSubmitCallback.mock.calls.at(-1)?.[0]

    expect(beforeSubmit()).toBe("thread-research")
    expect(mocks.setActiveThreadId).toHaveBeenCalledWith("thread-research", {
      agentId: "agent-research",
      invalidateConversations: false,
    })
  })

  it("opens the new agent modal from the visible picker", () => {
    const openHandler = vi.fn()
    mocks.createOpenHandler.mockReturnValue(openHandler)
    render(() => <NewChat />)

    fireEvent.click(screen.getByRole("button", { name: "New agent" }))

    expect(mocks.setEditingSession).toHaveBeenCalledWith(null)
    expect(mocks.createOpenHandler).toHaveBeenCalledWith("newThread")
    expect(openHandler).toHaveBeenCalled()
  })
})
