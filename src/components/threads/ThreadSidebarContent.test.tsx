/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mockCreateOpenHandler = vi.fn(() => mockOpenNewThread)
const mockOpenNewThread = vi.fn()
const mockSetEditingSession = vi.fn()
const mockSetActiveThreadId = vi.fn()
const mockUpdateThread = vi.fn()
const mockTrack = vi.fn()

const threadState = {
  activeThreadId: null as string | null,
  sessions: [] as Array<{
    id: string
    title: string
    type?: string
    updatedAt: string
    pinned?: boolean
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
    Archive: Icon,
    Bot: Icon,
    Home: Icon,
    LoaderCircle: Icon,
    Pin: Icon,
    Plug2: Icon,
    Plus: Icon,
  }
})

vi.mock("sonner-solid", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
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
    updateThread: mockUpdateThread,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => threadState.mainSurface,
  requestMainAgent: vi.fn(),
  setMainSurface: vi.fn(),
}))

// The write-gate reads useSelectedKgWritable (a useDittoQuery hook); mock it so
// the sidebar renders without a QueryClient/Auth provider (writable by default).
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => true,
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

import { toast } from "sonner-solid"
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
    mockUpdateThread.mockReset()
    mockUpdateThread.mockResolvedValue(undefined)
    mockTrack.mockClear()
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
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

  it("replaces edit and delete with pin and archive actions", async () => {
    threadState.sessions = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent />)

    expect(screen.queryByLabelText("Edit agent")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Delete agent")).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText("Pin agent"))
    await waitFor(() =>
      expect(mockUpdateThread).toHaveBeenCalledWith("agent-1", {
        pinned: true,
      })
    )

    fireEvent.click(screen.getByLabelText("Archive agent"))
    await waitFor(() =>
      expect(mockUpdateThread).toHaveBeenCalledWith("agent-1", {
        status: "archived",
        pinned: false,
      })
    )
  })

  it("offers an undo action that restores the archived agent", async () => {
    threadState.sessions = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        pinned: true,
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]

    render(() => <ThreadSidebarContent />)

    fireEvent.click(screen.getByLabelText("Archive agent"))
    await waitFor(() =>
      expect(mockUpdateThread).toHaveBeenCalledWith("agent-1", {
        status: "archived",
        pinned: false,
      })
    )

    // The success toast should expose an "Undo" action.
    const successCalls = vi.mocked(toast.success).mock.calls
    const archiveCall = successCalls.find(
      ([message]) => message === "Agent archived"
    )
    expect(archiveCall?.[1]?.action?.label).toBe("Undo")

    mockUpdateThread.mockClear()
    archiveCall?.[1]?.action?.onClick?.(
      new MouseEvent("click") as unknown as MouseEvent
    )

    // Undo restores the active status and the original pinned state.
    await waitFor(() =>
      expect(mockUpdateThread).toHaveBeenCalledWith("agent-1", {
        status: "active",
        pinned: true,
      })
    )
  })
})
