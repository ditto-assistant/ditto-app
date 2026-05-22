/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { compactQueueBadgeLabel, threadQueueBadgeText } from "./ThreadItem"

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
    agentID?: string
    title: string
    type?: string
    updatedAt: string
  }>,
  isPending: false,
  isLoading: false,
  isFetching: false,
  streamingAssistant: false,
  mainSurface: "chat" as "chat" | "settings" | "new-chat" | "files",
  queueSummaries: [] as Array<{
    agentID: string
    agentTitle?: string
    threadID: string
    queuedCount: number
    runningCount: number
    waitingCount: number
    pendingPermissionCount: number
    lastActivityAt: string
  }>,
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
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const query = factory()
    return {
      get data() {
        if (query.queryKey[0] === "agent-chat-queue-summary") {
          return { items: threadState.queueSummaries }
        }
        return undefined
      },
    }
  },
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

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    streamingAssistant: () => threadState.streamingAssistant,
  }),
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

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: vi.fn(),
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
    threadState.streamingAssistant = false
    threadState.mainSurface = "chat"
    threadState.queueSummaries = []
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

  it("preserves the real agent id when switching to an agent conversation", () => {
    threadState.sessions = [
      {
        id: "thread-research",
        agentID: "agent-research",
        title: "Research",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent />)

    fireEvent.click(screen.getByRole("button", { name: "Research" }))

    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-research", {
      agentId: "agent-research",
    })
  })

  it("falls back to the thread id for legacy sessions without agent metadata", () => {
    threadState.sessions = [
      {
        id: "legacy-agent",
        title: "Legacy",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent />)

    fireEvent.click(screen.getByRole("button", { name: "Legacy" }))

    expect(mockSetActiveThreadId).toHaveBeenCalledWith("legacy-agent", {
      agentId: "legacy-agent",
    })
  })

  it("shows queued agent work in the expanded sidebar", () => {
    threadState.sessions = [
      {
        id: "agent-queue",
        title: "Ops Agent",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.queueSummaries = [
      {
        agentID: "agent-queue",
        agentTitle: "Ops Agent",
        threadID: "agent-queue",
        queuedCount: 2,
        runningCount: 1,
        waitingCount: 0,
        pendingPermissionCount: 0,
        lastActivityAt: "2026-05-12T12:04:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent />)

    expect(screen.getByText("3")).toBeInTheDocument()
    expect(screen.getByText("1 running, 2 queued")).toBeInTheDocument()
  })

  it("rolls up queued work from every active thread for an agent", () => {
    threadState.sessions = [
      {
        id: "agent-parallel",
        title: "Parallel Agent",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.queueSummaries = [
      {
        agentID: "agent-parallel",
        agentTitle: "Parallel Agent",
        threadID: "agent-parallel",
        queuedCount: 1,
        runningCount: 1,
        waitingCount: 0,
        pendingPermissionCount: 0,
        lastActivityAt: "2026-05-12T12:04:00.000Z",
      },
      {
        agentID: "agent-parallel",
        agentTitle: "Parallel Agent",
        threadID: "side-thread",
        queuedCount: 2,
        runningCount: 0,
        waitingCount: 1,
        pendingPermissionCount: 1,
        lastActivityAt: "2026-05-12T12:05:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent />)

    expect(screen.getByText("6")).toBeInTheDocument()
    expect(
      screen.getByText("1 paused / 1 approval / 1 running / 3 queued")
    ).toBeInTheDocument()
  })

  it("moves active queued agents above idle agents in the sidebar", () => {
    threadState.sessions = [
      {
        id: "agent-idle",
        title: "Idle Agent",
        type: "chat",
        updatedAt: "2026-05-12T12:10:00.000Z",
      },
      {
        id: "agent-active",
        title: "Active Agent",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.queueSummaries = [
      {
        agentID: "agent-active",
        agentTitle: "Active Agent",
        threadID: "agent-active",
        queuedCount: 1,
        runningCount: 0,
        waitingCount: 0,
        pendingPermissionCount: 0,
        lastActivityAt: "2026-05-12T12:04:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent />)

    const active = screen.getByRole("button", { name: "Active Agent" })
    const idle = screen.getByRole("button", { name: "Idle Agent" })
    expect(
      active.compareDocumentPosition(idle) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it("matches queue summaries by session agent id when it differs from the thread id", () => {
    threadState.sessions = [
      {
        id: "thread-research",
        agentID: "agent-research",
        title: "Research Thread",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.queueSummaries = [
      {
        agentID: "agent-research",
        agentTitle: "Research Agent",
        threadID: "thread-research",
        queuedCount: 3,
        runningCount: 0,
        waitingCount: 0,
        pendingPermissionCount: 0,
        lastActivityAt: "2026-05-12T12:04:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent />)

    expect(screen.getByText("3 queued")).toBeInTheDocument()
  })

  it("shows pending approval-only agent work in the expanded sidebar", () => {
    threadState.sessions = [
      {
        id: "agent-approval-only",
        title: "Approval Agent",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.queueSummaries = [
      {
        agentID: "agent-approval-only",
        agentTitle: "Approval Agent",
        threadID: "agent-approval-only",
        queuedCount: 0,
        runningCount: 0,
        waitingCount: 0,
        pendingPermissionCount: 1,
        lastActivityAt: "2026-05-12T12:04:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent />)

    expect(screen.getByText("approval")).toBeInTheDocument()
    expect(screen.getByText("1 approval")).toBeInTheDocument()
    expect(screen.queryByText("0")).not.toBeInTheDocument()
  })

  it("shows a compact queue badge without expanding text", () => {
    threadState.sessions = [
      {
        id: "agent-wait",
        title: "Approvals",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.queueSummaries = [
      {
        agentID: "agent-wait",
        agentTitle: "Approvals",
        threadID: "agent-wait",
        queuedCount: 0,
        runningCount: 0,
        waitingCount: 1,
        pendingPermissionCount: 0,
        lastActivityAt: "2026-05-12T12:04:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent compact={true} persistent={true} />)

    expect(screen.getByLabelText("1 paused")).toBeInTheDocument()
    expect(screen.getByText("1 paused")).toBeInTheDocument()
  })

  it("marks compact queue badges as overflow when many tasks are queued", () => {
    threadState.sessions = [
      {
        id: "agent-backlog",
        title: "Backlog Agent",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.queueSummaries = [
      {
        agentID: "agent-backlog",
        agentTitle: "Backlog Agent",
        threadID: "agent-backlog",
        queuedCount: 23,
        runningCount: 0,
        waitingCount: 0,
        pendingPermissionCount: 0,
        lastActivityAt: "2026-05-12T12:04:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent compact={true} persistent={true} />)

    expect(compactQueueBadgeLabel(23)).toBe("9+")
    expect(
      threadQueueBadgeText({
        queued: 23,
        running: 0,
        waiting: 0,
        approvals: 0,
        total: 23,
      })
    ).toBe("9+")
    expect(screen.getByText("9+")).toBeInTheDocument()
    expect(screen.getByLabelText("23 queued")).toBeInTheDocument()
    expect(screen.getByText("23 queued")).toBeInTheDocument()
  })
})
