/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mockCreateOpenHandler = vi.fn(() => mockOpenNewThread)
const mockOpenNewThread = vi.fn()
const mockSetEditingSession = vi.fn()
const mockSetActiveThreadId = vi.fn()
const mockDeleteThread = vi.fn()
const mockTrack = vi.fn()

const threadState = {
  activeThreadId: null as string | null,
  sessions: [] as Array<{
    id: string
    title: string
    type?: string
    updatedAt: string
  }>,
  isPending: false,
  isLoading: false,
  isFetching: false,
  streamingSessions: new Set<string>(),
  queueSummaries: [] as Array<{
    agentID: string
    queuedCount: number
    runningCount: number
  }>,
  mainSurface: "chat" as "chat" | "settings" | "new-chat" | "files",
}

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Bot: Icon,
    Home: Icon,
    LoaderCircle: Icon,
    Pencil: Icon,
    Plug2: Icon,
    Plus: Icon,
    Trash2: Icon,
  }
})

vi.mock("sonner-solid", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock("@tanstack/solid-query", () => ({
  useQuery: () => ({ data: { items: threadState.queueSummaries } }),
}))

vi.mock("@/api/agentChat", () => ({
  listAgentChatQueueSummaries: vi.fn(),
}))

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: (props: { children: JSX.Element }) => <>{props.children}</>,
  TooltipTrigger: (props: {
    children: JSX.Element
    onClick?: () => void
    disabled?: boolean
    type?: "button"
    title?: string
    "aria-label"?: string
  }) =>
    props["aria-label"] ? (
      <button
        type={props.type ?? "button"}
        onClick={props.onClick}
        disabled={props.disabled}
        title={props.title}
        aria-label={props["aria-label"]}
      >
        {props.children}
      </button>
    ) : (
      <>{props.children}</>
    ),
  TooltipContent: (props: { children: JSX.Element }) => (
    <div role="tooltip">{props.children}</div>
  ),
}))

vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: () => <div data-testid="skeleton" />,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => threadState.activeThreadId,
    setActiveThreadId: mockSetActiveThreadId,
    setEditingSession: mockSetEditingSession,
    sessions: () => threadState.sessions,
    isPending: () => threadState.isPending,
    isLoading: () => threadState.isLoading,
    isFetching: () => threadState.isFetching,
    deleteThread: mockDeleteThread,
  }),
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    isSessionStreaming: (sessionId?: string | null) =>
      threadState.streamingSessions.has(sessionId ?? "main"),
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: vi.fn(),
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "test-user" }),
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => threadState.mainSurface,
  requestMainAgent: vi.fn(),
  setMainSurface: vi.fn(),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: "newThread" },
  useModal: () => ({
    createOpenHandler: mockCreateOpenHandler,
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: Parameters<typeof mockTrack>) => mockTrack(...args),
}))

import { ThreadSidebarContent } from "@/components/threads/ThreadSidebarContent"

describe("ThreadSidebarContent", () => {
  beforeEach(() => {
    threadState.activeThreadId = null
    threadState.sessions = []
    threadState.isPending = false
    threadState.isLoading = false
    threadState.isFetching = false
    threadState.streamingSessions = new Set()
    threadState.queueSummaries = []
    threadState.mainSurface = "chat"
    mockCreateOpenHandler.mockClear()
    mockOpenNewThread.mockClear()
    mockSetEditingSession.mockClear()
    mockSetActiveThreadId.mockClear()
    mockDeleteThread.mockClear()
    mockTrack.mockClear()
  })

  it("keeps the full empty-state guidance in expanded mode", () => {
    render(() => <ThreadSidebarContent />)

    expect(screen.getByText("No agents yet")).toBeInTheDocument()
    expect(
      screen.getByText("Create an agent to organize conversations by topic")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "New Agent" })
    ).toBeInTheDocument()
  })

  it("uses the compact header action instead of cramped empty-state copy", () => {
    render(() => <ThreadSidebarContent compact={true} persistent={true} />)

    expect(screen.queryByText("No agents yet")).not.toBeInTheDocument()
    expect(
      screen.queryByText("Create an agent to organize conversations by topic")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Create your first agent" })
    ).not.toBeInTheDocument()

    const createButton = screen.getByRole("button", { name: "New agent" })
    fireEvent.click(createButton)

    expect(mockSetEditingSession).toHaveBeenCalledWith(null)
    expect(mockCreateOpenHandler).toHaveBeenCalledWith("newThread")
    expect(mockOpenNewThread).toHaveBeenCalledOnce()
  })

  it("keeps the compact new-agent action visible when agents exist", () => {
    threadState.sessions = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent compact={true} persistent={true} />)

    expect(
      screen.getByRole("button", { name: "New agent" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Work" })).toBeInTheDocument()
  })

  it("does not duplicate a backend main session in the agent list", () => {
    threadState.sessions = [
      {
        id: "main",
        title: "Main Agent",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.queueSummaries = [
      { agentID: "main", queuedCount: 1, runningCount: 1 },
    ]

    render(() => <ThreadSidebarContent />)

    expect(
      screen.getAllByRole("button", { name: "Main Agent, Streaming, 1 queued" })
    ).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Work" })).toBeInTheDocument()
    expect(screen.getByText("Streaming, 1 queued")).toBeInTheDocument()
  })

  it("treats a backend main session as no named agents for empty state", () => {
    threadState.sessions = [
      {
        id: "main",
        title: "Main Agent",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent />)

    expect(screen.getAllByRole("button", { name: "Main Agent" })).toHaveLength(
      1
    )
    expect(screen.getByText("No agents yet")).toBeInTheDocument()
  })

  it("shows streaming and queued state separately for each agent", () => {
    threadState.sessions = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.queueSummaries = [
      { agentID: "agent-1", queuedCount: 2, runningCount: 1 },
    ]

    render(() => <ThreadSidebarContent />)

    expect(screen.getByText("Streaming, 2 queued")).toBeInTheDocument()
    expect(screen.queryByText("3 queued")).not.toBeInTheDocument()
  })

  it("shows running stream status without inflating queued count", () => {
    threadState.sessions = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.queueSummaries = [
      { agentID: "agent-1", queuedCount: 0, runningCount: 1 },
    ]

    render(() => <ThreadSidebarContent />)

    expect(screen.getByText("Streaming")).toBeInTheDocument()
    expect(screen.queryByText("1 queued")).not.toBeInTheDocument()
  })

  it("shows local foreground streaming status when nothing is queued", () => {
    threadState.activeThreadId = "agent-1"
    threadState.sessions = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.streamingSessions.add("agent-1")

    render(() => <ThreadSidebarContent />)

    expect(screen.getByText("Streaming")).toBeInTheDocument()
    expect(screen.queryByText("1 queued")).not.toBeInTheDocument()
  })

  it("exposes compact local streaming status in the item label", () => {
    threadState.activeThreadId = "agent-1"
    threadState.sessions = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.streamingSessions.add("agent-1")

    render(() => <ThreadSidebarContent compact={true} persistent={true} />)

    expect(
      screen.getByRole("button", { name: "Work, Streaming" })
    ).toBeInTheDocument()
    expect(
      screen
        .getAllByRole("tooltip")
        .some((tooltip) => tooltip.textContent === "Work - Streaming")
    ).toBe(true)
  })
})
