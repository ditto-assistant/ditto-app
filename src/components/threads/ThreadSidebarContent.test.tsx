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
const mockAgentChatMessages = vi.fn<
  (
    _agentId: string,
    _threadId: string
  ) => { items: Array<{ type: string; status: string }> } | undefined
>(() => undefined)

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
  streamingAssistant: false,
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
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const query = factory()
    return {
      get data() {
        const result = mockAgentChatMessages(
          String(query.queryKey[1] ?? ""),
          String(query.queryKey[2] ?? "")
        )
        return result
      },
    }
  },
}))

vi.mock("@/api/agentChat", () => ({
  listAgentChatMessages: vi.fn(),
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
    mockCreateOpenHandler.mockClear()
    mockOpenNewThread.mockClear()
    mockSetEditingSession.mockClear()
    mockSetActiveThreadId.mockClear()
    mockDeleteThread.mockClear()
    mockTrack.mockClear()
    mockAgentChatMessages.mockReset()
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

  it("shows queued agent work in the expanded sidebar", () => {
    threadState.sessions = [
      {
        id: "agent-queue",
        title: "Ops Agent",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    mockAgentChatMessages.mockImplementation((agentId: string) =>
      agentId === "agent-queue"
        ? {
            items: [
              { type: "message", status: "running" },
              { type: "message", status: "queued" },
              { type: "message", status: "queued" },
            ],
          }
        : undefined
    )

    render(() => <ThreadSidebarContent />)

    expect(screen.getByText("running")).toBeInTheDocument()
    expect(screen.getByText("1 running, 2 queued")).toBeInTheDocument()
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
    mockAgentChatMessages.mockImplementation((agentId: string) =>
      agentId === "agent-wait"
        ? {
            items: [{ type: "message", status: "waiting_permission" }],
          }
        : undefined
    )

    render(() => <ThreadSidebarContent compact={true} persistent={true} />)

    expect(screen.getByLabelText("1 waiting")).toBeInTheDocument()
    expect(screen.queryByText("1 waiting")).not.toBeInTheDocument()
  })
})
