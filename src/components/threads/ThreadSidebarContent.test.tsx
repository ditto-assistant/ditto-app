/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mockCreateOpenHandler = vi.fn(() => mockOpenNewThread)
const mockOpenNewThread = vi.fn()
const mockSetEditingSession = vi.fn()
const mockSetActiveThreadId = vi.fn()
const mockUpdateThread = vi.fn()
const mockRefetchThreads = vi.fn()
const mockTrack = vi.fn()

const threadState = {
  activeThreadId: null as string | null,
  sessions: [] as Array<{
    id: string
    title: string
    type?: string
    updatedAt: string
    pinned?: boolean
    metadata?: { searchCard?: { version: 1; state: "active" } }
  }>,
  isPending: false,
  isLoading: false,
  isFetching: false,
  isError: false,
  streamingAssistant: false,
  streamingSessionId: null as string | null,
  mainSurface: "chat" as "chat" | "settings" | "new-chat" | "files",
  writable: true,
}

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    AlertCircle: Icon,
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
    isSessionStreaming: (id: string) => id === threadState.streamingSessionId,
  }),
}))

// The per-agent stream indicator reads these; stub them so the sidebar renders
// without the ComposeProvider / auth. The queue query stays disabled (no routes),
// so no network + no chatQueue cache reads happen.
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    isThreadWaiting: () => false,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "test-uid" }),
  }),
}))

vi.mock("@/api/chatSocket", () => ({
  chatSocketRoutesAvailable: () => false,
  listChatMessagesREST: vi.fn().mockResolvedValue({ items: [] }),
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
    isFetchingNextPage: () => false,
    isError: () => threadState.isError,
    refetchThreads: mockRefetchThreads,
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
  useSelectedKgWritable: () => () => threadState.writable,
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ kgID: "", ready: true }),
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

import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX as SolidJSX } from "solid-js"
import { toast } from "sonner-solid"
import { ThreadSidebarContent } from "@/components/threads/ThreadSidebarContent"

// Each named row + the Main Agent item mount a (disabled) chatQueue useQuery, so
// renders need a QueryClient in scope.
const renderSidebar = (ui: () => SolidJSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  ))
}

describe("ThreadSidebarContent", () => {
  beforeEach(() => {
    threadState.activeThreadId = null
    threadState.sessions = []
    threadState.isPending = false
    threadState.isLoading = false
    threadState.isFetching = false
    threadState.isError = false
    threadState.streamingAssistant = false
    threadState.streamingSessionId = null
    threadState.mainSurface = "chat"
    threadState.writable = true
    mockCreateOpenHandler.mockClear()
    mockOpenNewThread.mockClear()
    mockSetEditingSession.mockClear()
    mockSetActiveThreadId.mockClear()
    mockUpdateThread.mockReset()
    mockUpdateThread.mockResolvedValue(undefined)
    mockRefetchThreads.mockClear()
    mockTrack.mockClear()
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
  })

  it("keeps the full empty-state guidance in expanded mode", () => {
    renderSidebar(() => <ThreadSidebarContent />)

    expect(screen.getByText("No agents yet")).toBeInTheDocument()
    expect(
      screen.getByText("Create an agent to organize conversations by topic")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "New Agent" })
    ).toBeInTheDocument()
  })

  it("shows a retryable error state when the fetch fails with nothing to show", () => {
    threadState.isError = true

    renderSidebar(() => <ThreadSidebarContent />)

    expect(screen.getByText("Couldn't load agents")).toBeInTheDocument()
    expect(screen.queryByText("No agents yet")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Try Again" }))
    expect(mockRefetchThreads).toHaveBeenCalledTimes(1)
  })

  it("keeps the rendered agent list when a background refetch fails", () => {
    threadState.isError = true
    threadState.sessions = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]

    renderSidebar(() => <ThreadSidebarContent />)

    expect(screen.getByText("Work")).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load agents")).not.toBeInTheDocument()
  })

  it("uses the compact header action instead of cramped empty-state copy", () => {
    renderSidebar(() => (
      <ThreadSidebarContent compact={true} persistent={true} />
    ))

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

    renderSidebar(() => (
      <ThreadSidebarContent compact={true} persistent={true} />
    ))

    expect(
      screen.getByRole("button", { name: "New agent" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Work" })).toBeInTheDocument()
  })

  it("hides every new-agent affordance for viewers while preserving agents", () => {
    threadState.writable = false
    threadState.sessions = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]

    const expanded = renderSidebar(() => <ThreadSidebarContent />)

    expect(
      screen.queryByRole("button", { name: "New agent" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Work" })).toBeInTheDocument()

    expanded.unmount()
    renderSidebar(() => (
      <ThreadSidebarContent compact={true} persistent={true} />
    ))

    expect(
      screen.queryByRole("button", { name: "New agent" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Work" })).toBeInTheDocument()
  })

  it("hides the empty-state new-agent button for viewers", () => {
    threadState.writable = false

    renderSidebar(() => <ThreadSidebarContent />)

    expect(screen.getByText("No agents yet")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "New Agent" })
    ).not.toBeInTheDocument()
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

    renderSidebar(() => <ThreadSidebarContent />)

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

    renderSidebar(() => <ThreadSidebarContent />)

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

  it("shows a Streaming subtitle for a streaming agent", () => {
    threadState.sessions = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    threadState.streamingSessionId = "agent-1"

    renderSidebar(() => <ThreadSidebarContent />)

    expect(screen.getByText("Streaming")).toBeInTheDocument()
  })

  it("does not render the backend 'main' session as a named row", () => {
    threadState.sessions = [
      {
        id: "main",
        title: "Main",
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

    renderSidebar(() => <ThreadSidebarContent />)

    // The fixed Main Agent item is present; the synthetic "main" session row is
    // filtered out (so it does not appear as a second, duplicate row).
    expect(screen.getByLabelText("Main Agent")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Main" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Work" })).toBeInTheDocument()
  })

  it("keeps Search-card sessions in Cards instead of duplicating them as agents", () => {
    threadState.sessions = [
      {
        id: "search-session-1",
        title: "Search",
        type: "chat",
        updatedAt: "2026-08-21T12:00:00.000Z",
        metadata: { searchCard: { version: 1, state: "active" } },
      },
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        updatedAt: "2026-08-20T12:00:00.000Z",
      },
    ]

    renderSidebar(() => <ThreadSidebarContent />)

    expect(screen.queryByRole("button", { name: "Search" })).toBeNull()
    expect(screen.getByRole("button", { name: "Work" })).toBeInTheDocument()
  })
})
