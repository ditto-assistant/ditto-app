import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mockCreateOpenHandler = vi.fn(() => mockOpenNewThread)
const mockOpenNewThread = vi.fn()
const mockSetEditingSession = vi.fn()
const mockSetActiveThreadId = vi.fn()
const mockUpdateThread = vi.fn()
const mockRefetchThreads = vi.fn()
const mockTrack = vi.fn()
let readSidebarStateVersion: () => number = () => 0
let refreshSidebarState: () => void = () => undefined

const threadState = {
  activeThreadId: null as string | null,
  sessions: [] as Array<{
    id: string
    title: string
    type?: string
    updatedAt: string
    pinned?: boolean
    agentId?: string
    threadKind?: "main" | "normal" | "subagent"
    metadata?: {
      searchCard?: { version: 1; state: "active" }
      provider?: string
      connector?: string
      logoKey?: string
      threadKind?: string
      threadId?: string
      inference?: {
        endpointId?: string
        slug?: string
        model?: string
        session?: string
        harness?: string
        parentThreadId?: string
      }
    }
  }>,
  isPending: false,
  isLoading: false,
  isFetching: false,
  isError: false,
  streamingAssistant: false,
  streamingSessionId: null as string | null,
  mainSurface: "chat" as "chat" | "settings" | "new-chat" | "files",
  writable: true,
  sidebarCounts: null as {
    total: number
    pinnedTotal: number
    unreadTotal: number
    unreadMessages: number
    agentsTotal?: number
    providers: Array<{
      provider: string
      total: number
      pinned: number
      unread?: number
      unreadMessages?: number
    }>
  } | null,
  unreadSessions: [] as Array<{
    id: string
    title: string
    type?: string
    updatedAt: string
    pinned?: boolean
    unread?: boolean
    unreadMessages?: number
    metadata?: { searchCard?: { version: 1; state: "active" } }
  }>,
  hasUnreadNextPage: false,
}

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    AlertCircle: Icon,
    Archive: Icon,
    ArrowRightLeft: Icon,
    Bot: Icon,
    Check: Icon,
    ChevronRight: Icon,
    GitMerge: Icon,
    Home: Icon,
    LoaderCircle: Icon,
    MoreHorizontal: Icon,
    Pin: Icon,
    Plug2: Icon,
    Plus: Icon,
    Send: Icon,
    Server: Icon,
    SquarePen: Icon,
  }
})

vi.mock("@/lib/toast", () => ({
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
  listChatQueueSummariesREST: vi.fn().mockResolvedValue({ items: [] }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => threadState.activeThreadId,
    setActiveThreadId: mockSetActiveThreadId,
    setEditingSession: mockSetEditingSession,
    sessions: () => {
      readSidebarStateVersion()
      return threadState.sessions
    },
    isPending: () => threadState.isPending,
    isLoading: () => threadState.isLoading,
    isFetching: () => threadState.isFetching,
    isFetchingNextPage: () => false,
    hasNextPage: () => false,
    fetchNextPage: vi.fn(),
    hasPinnedNextPage: () => false,
    isFetchingPinnedNextPage: () => false,
    fetchNextPinnedPage: vi.fn(),
    isError: () => threadState.isError,
    refetchThreads: mockRefetchThreads,
    updateThread: mockUpdateThread,
    sidebarCounts: () => threadState.sidebarCounts,
    unreadSessions: () => threadState.unreadSessions,
    hasUnreadNextPage: () => threadState.hasUnreadNextPage,
    isFetchingUnreadNextPage: () => false,
    fetchNextUnreadPage: vi.fn(),
    sidebarAgents: () => agentsState.agents ?? [],
    registerThreadMetadata: vi.fn(),
  }),
  useThreadSearch: (query: () => string) => ({
    sessions: () => {
      if (searchState.sessions !== undefined) return searchState.sessions
      const term = query().trim().toLowerCase()
      if (!term) return []
      return threadState.sessions.filter((session) =>
        session.title.toLowerCase().includes(term)
      )
    },
    agents: () => searchState.agents ?? agentsState.agents ?? [],
    isPending: () => false,
    isFetching: () => searchState.isFetching,
    hasNextPage: () => searchState.hasNextPage,
    fetchNextPage: searchState.fetchNextPage,
  }),
}))

const mockRequestNewChat = vi.fn()
vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => threadState.mainSurface,
  requestMainAgent: vi.fn(),
  requestNewChat: (...args: unknown[]) => mockRequestNewChat(...args),
  setMainSurface: vi.fn(),
}))

// First-class agents (guarded query). Tests set `agentsState.agents` to drive
// the agent-based grouping; undefined exercises the metadata fallback.
const agentsState = {
  agents: undefined as
    | Array<{
        id: string
        kind: string
        name: string
        mainThreadId: string
        status?: string
        pinned?: boolean
        threadCount?: number
      }>
    | undefined,
}
const searchState = {
  sessions: undefined as typeof threadState.sessions | undefined,
  agents: undefined as typeof agentsState.agents,
  hasNextPage: false,
  isFetching: false,
  fetchNextPage: vi.fn(),
}
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    get isSuccess() {
      return agentsState.agents !== undefined
    },
    get isPending() {
      return false
    },
    get data() {
      readSidebarStateVersion()
      return agentsState.agents ? { agents: agentsState.agents } : undefined
    },
  }),
  // The agent actions menu mounts its dialogs (and these hooks) only once an
  // item is chosen; the stubs keep the module shape honest.
  useMoveChatAgent: () => ({ mutate: vi.fn(), isPending: false }),
  useMergeChatAgents: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateAgentTransfer: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelAgentTransfer: () => ({ mutate: vi.fn(), isPending: false }),
  useAgentTransfer: () => ({ isPending: true, data: undefined }),
}))

const mockStartNewAgentThread = vi.fn()
const mockClearPendingAgentThread = vi.fn()
vi.mock("@/hooks/usePendingAgentThread", () => ({
  startNewAgentThread: (...args: unknown[]) => mockStartNewAgentThread(...args),
  clearPendingAgentThread: (...args: unknown[]) =>
    mockClearPendingAgentThread(...args),
  pendingAgentThread: () => null,
}))

// The write-gate reads useSelectedKgWritable (a useDittoQuery hook); mock it so
// the sidebar renders without a QueryClient/Auth provider (writable by default).
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => threadState.writable,
  useSelectedKgID: () => () => "",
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

import { toast } from "@/lib/toast"
import { ThreadSidebarContent } from "@/components/threads/ThreadSidebarContent"
import type { JSX, JSX as SolidJSX } from "@solidjs/web"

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
    const [version, setVersion] = createSignal(0)
    readSidebarStateVersion = version
    refreshSidebarState = () => setVersion((current) => current + 1)
    // Folder open/closed choices persist in localStorage; start each case clean.
    try {
      localStorage.clear()
    } catch {
      /* stubbed storage may not support clear */
    }
    threadState.activeThreadId = null
    threadState.sessions = []
    agentsState.agents = undefined
    mockStartNewAgentThread.mockClear()
    mockRequestNewChat.mockClear()
    threadState.isPending = false
    threadState.isLoading = false
    threadState.isFetching = false
    threadState.isError = false
    threadState.streamingAssistant = false
    threadState.streamingSessionId = null
    threadState.mainSurface = "chat"
    threadState.writable = true
    threadState.sidebarCounts = null
    threadState.unreadSessions = []
    threadState.hasUnreadNextPage = false
    searchState.sessions = undefined
    searchState.agents = undefined
    searchState.hasNextPage = false
    searchState.isFetching = false
    searchState.fetchNextPage.mockReset()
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
    flush()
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

  it("renders authoritative counts and unread rows outside the loaded list", () => {
    threadState.sidebarCounts = {
      total: 791,
      pinnedTotal: 12,
      unreadTotal: 3,
      unreadMessages: 9,
      agentsTotal: 52,
      providers: [
        { provider: "telegram", total: 439, pinned: 2, unread: 3 },
        { provider: "ditto", total: 141, pinned: 4 },
        { provider: "whatsapp", total: 22, pinned: 1 },
        { provider: "slack", total: 18, pinned: 0 },
        { provider: "discord", total: 9, pinned: 0 },
        { provider: "googlemessages", total: 7, pinned: 0 },
      ],
    }
    threadState.unreadSessions = [
      {
        id: "old-unread",
        title: "Old unread contact",
        type: "external",
        updatedAt: "2025-09-12T12:00:00.000Z",
        unread: true,
        unreadMessages: 3,
      },
    ]
    threadState.hasUnreadNextPage = true

    renderSidebar(() => <ThreadSidebarContent />)

    expect(screen.getByLabelText("Sidebar counts")).toHaveTextContent("791")
    expect(screen.getByLabelText("Sidebar counts")).toHaveTextContent("52")
    expect(screen.getByLabelText("Sidebar counts")).toHaveTextContent("439")
    expect(screen.getByLabelText("Sidebar counts")).toHaveTextContent(
      "Googlemessages"
    )
    expect(screen.getByLabelText("Unread threads")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Old unread contact" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Load older unread chats" })
    ).toBeInTheDocument()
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
    flush()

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
    flush()
    await waitFor(() =>
      expect(mockUpdateThread).toHaveBeenCalledWith("agent-1", {
        pinned: true,
      })
    )

    fireEvent.click(screen.getByLabelText("Archive agent"))
    flush()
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
    flush()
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

  it("excludes Search-card sessions from bounded unread and search results", () => {
    const searchCard = {
      id: "search-session-1",
      title: "Search research",
      type: "chat",
      updatedAt: "2026-08-21T12:00:00.000Z",
      unread: true,
      metadata: {
        searchCard: { version: 1 as const, state: "active" as const },
      },
    }
    threadState.unreadSessions = [searchCard]

    const { unmount } = renderSidebar(() => <ThreadSidebarContent />)
    expect(screen.queryByLabelText("Unread threads")).toBeNull()
    unmount()

    const research = {
      id: "agent-research",
      title: "Research",
      type: "chat",
      updatedAt: "2026-08-20T12:00:00.000Z",
    }
    threadState.sessions = []
    searchState.sessions = [searchCard, research]
    renderSidebar(() => <ThreadSidebarContent searchFilter="research" />)

    expect(screen.queryByRole("button", { name: "Search research" })).toBeNull()
    expect(screen.getByRole("button", { name: "Research" })).toBeInTheDocument()
  })

  it("opens the edit dialog for the Main Agent from its Edit action", () => {
    const mainSession = {
      id: "main",
      title: "Ditto",
      type: "chat",
      updatedAt: "2026-05-12T12:00:00.000Z",
    }
    threadState.sessions = [mainSession]

    renderSidebar(() => <ThreadSidebarContent />)

    fireEvent.click(screen.getByRole("button", { name: "Edit agent" }))
    flush()

    expect(mockSetEditingSession).toHaveBeenCalledWith(mainSession)
    expect(mockCreateOpenHandler).toHaveBeenCalledWith("newThread")
    expect(mockOpenNewThread).toHaveBeenCalledTimes(1)
    expect(mockTrack).toHaveBeenCalledWith("threads", {
      action: "open_edit",
      context: "main",
      entry: "sidebar",
    })
  })

  it("hides the Main Agent Edit action until the main session is loaded", () => {
    renderSidebar(() => <ThreadSidebarContent />)

    expect(screen.queryByRole("button", { name: "Edit agent" })).toBeNull()
  })

  it("shares connector folder prefs with the V2 sidebar", () => {
    // The V2 sidebar's legacy collapsed-keys array migrates into the shared
    // prefs, so a folder collapsed there stays collapsed here.
    localStorage.setItem(
      "ditto:sidebar:collapsed-connector-folders",
      JSON.stringify(["connector:telegram"])
    )
    threadState.sessions = [
      {
        id: "tg-1",
        title: "Alice",
        type: "external",
        updatedAt: "2026-09-04T12:00:00.000Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
    ]

    renderSidebar(() => <ThreadSidebarContent />)

    const toggle = screen.getByRole("button", { name: /Telegram logo/ })
    expect(toggle).toHaveAttribute("aria-expanded", "false")

    fireEvent.click(toggle)
    flush()

    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(
      JSON.parse(
        localStorage.getItem("ditto:sidebar:connector-folder-prefs") ?? "{}"
      )
    ).toEqual({ "connector:telegram": true })
  })

  it("disambiguates same-named threads inside a connector folder", () => {
    threadState.sessions = [
      {
        id: "external:telegram-chat-5152192324",
        title: "Ditto Board",
        type: "external",
        updatedAt: "2026-09-04T12:00:00.000Z",
        metadata: {
          provider: "telegram",
          connector: "Telegram",
          threadKind: "group",
          threadId: "chat:5152192324",
        },
      },
      {
        id: "external:telegram-channel-4449218883",
        title: "Ditto Board",
        type: "external",
        updatedAt: "2026-09-04T11:00:00.000Z",
        metadata: {
          provider: "telegram",
          connector: "Telegram",
          threadKind: "supergroup",
          threadId: "channel:4449218883",
        },
      },
      {
        id: "external:telegram-user-1",
        title: "Alice",
        type: "external",
        updatedAt: "2026-09-04T10:00:00.000Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
    ]

    renderSidebar(() => <ThreadSidebarContent />)

    expect(
      screen.getByRole("button", { name: "Ditto Board · Group" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Ditto Board · Channel" })
    ).toBeInTheDocument()
    // Unique titles are never decorated.
    expect(screen.getByRole("button", { name: "Alice" })).toBeInTheDocument()
  })

  it("folders inference-endpoint threads per endpoint with the main thread first", () => {
    threadState.sessions = [
      {
        id: "external:inference-aaa111",
        title: "work · claude-code 9e9a93c3",
        type: "external",
        updatedAt: "2026-09-04T12:00:00.000Z",
        metadata: {
          inference: {
            endpointId: "ep-1",
            slug: "work",
            session: "9e9a93c3-8886-4f4e-9462-ca5a0978cc5b",
            harness: "claude-code",
            parentThreadId: "external:inference-000000",
          },
        },
      },
      {
        id: "external:inference-000000",
        title: "inference:work",
        type: "external",
        updatedAt: "2026-09-04T11:00:00.000Z",
        metadata: {
          inference: { endpointId: "ep-1", slug: "work", session: "" },
        },
      },
      {
        id: "external:inference-bbb222",
        title: "work · codex 01a06d43",
        type: "external",
        updatedAt: "2026-09-04T10:00:00.000Z",
        metadata: {
          inference: {
            endpointId: "ep-1",
            slug: "work",
            session: "01a06d43-4ae2-74f2-bfdc-6061485c0460",
            harness: "codex",
            parentThreadId: "external:inference-000000",
          },
        },
      },
      {
        id: "external:cursor",
        title: "cursor",
        type: "external",
        updatedAt: "2026-09-04T09:00:00.000Z",
      },
    ]

    renderSidebar(() => <ThreadSidebarContent />)

    // The endpoint's main thread is the agent row; a chevron toggles its threads.
    const folder = screen.getByRole("button", {
      name: "inference:work threads",
    })
    expect(folder).toHaveAttribute("aria-expanded", "true")

    // The main thread leads the folder even though a session was more recent.
    const main = screen.getByRole("button", { name: "inference:work" })
    const claude = screen.getByRole("button", {
      name: "work · claude-code 9e9a93c3",
    })
    const codex = screen.getByRole("button", { name: "work · codex 01a06d43" })
    expect(
      main.compareDocumentPosition(claude) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      claude.compareDocumentPosition(codex) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(claude).toHaveTextContent("Claude Code")
    expect(codex).toHaveTextContent("Codex")

    // A loose external thread with no endpoint or connector stays outside.
    const cursor = screen.getByRole("button", { name: "cursor" })
    expect(cursor.closest("[id^='connector-folder-']")).toBeNull()
    expect(
      codex.closest("[id='connector-folder-agent:external:inference-000000']")
    ).not.toBeNull()

    // Collapsing the folder hides the session threads but keeps the agent row.
    fireEvent.click(folder)
    flush()
    expect(folder).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.queryByRole("button", { name: "work · codex 01a06d43" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "inference:work" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "cursor" })).toBeInTheDocument()
  })

  it("keeps connector folders separate from endpoint folders", () => {
    threadState.sessions = [
      {
        id: "tg-1",
        title: "Alice",
        type: "external",
        updatedAt: "2026-09-04T12:00:00.000Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
      {
        id: "external:inference-000000",
        title: "inference:work",
        type: "external",
        updatedAt: "2026-09-04T11:00:00.000Z",
        metadata: {
          inference: { endpointId: "ep-1", slug: "work", session: "" },
        },
      },
    ]

    renderSidebar(() => <ThreadSidebarContent />)

    expect(
      screen.getByRole("button", { name: /Telegram logo/ })
    ).toHaveTextContent("1")
    expect(screen.getByRole("button", { name: "Alice" })).toBeInTheDocument()
    // An endpoint with only its main thread is a plain row, no chevron.
    expect(
      screen.getByRole("button", { name: "inference:work" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "inference:work threads" })
    ).not.toBeInTheDocument()
  })

  it("folders threads under their agent from the agents API, main first", () => {
    agentsState.agents = [
      {
        id: "agent-work",
        kind: "chat",
        name: "Work",
        mainThreadId: "agent-work",
        threadCount: 3,
      },
      { id: "main", kind: "main", name: "Main Agent", mainThreadId: "main" },
    ]
    threadState.sessions = [
      {
        id: "t-2",
        title: "Deploy notes",
        type: "chat",
        updatedAt: "2026-09-04T12:00:00.000Z",
        agentId: "agent-work",
        threadKind: "normal",
      },
      {
        id: "agent-work",
        title: "Work",
        type: "chat",
        updatedAt: "2026-09-04T10:00:00.000Z",
        agentId: "agent-work",
        threadKind: "main",
      },
      {
        id: "t-1",
        title: "Standup",
        type: "chat",
        updatedAt: "2026-09-04T11:00:00.000Z",
        agentId: "agent-work",
        threadKind: "normal",
      },
      {
        id: "m-1",
        title: "Groceries",
        type: "chat",
        updatedAt: "2026-09-04T09:00:00.000Z",
        agentId: "main",
        threadKind: "normal",
      },
    ]

    renderSidebar(() => <ThreadSidebarContent />)

    // Main Agent's own thread sits right under the Main Agent row.
    const mainRow = screen.getByLabelText("Main Agent")
    const groceries = screen.getByRole("button", { name: "Groceries" })
    expect(
      mainRow.compareDocumentPosition(groceries) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    // The Work agent: main thread row first, then threads by activity.
    const work = screen.getByRole("button", { name: "Work" })
    const deploy = screen.getByRole("button", { name: "Deploy notes" })
    const standup = screen.getByRole("button", { name: "Standup" })
    expect(
      work.compareDocumentPosition(deploy) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      deploy.compareDocumentPosition(standup) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Work threads" })
    ).toHaveAttribute("aria-expanded", "true")
  })

  it("offers the agent actions menu on an agent that has only its main thread", () => {
    agentsState.agents = [
      {
        id: "agent-solo",
        kind: "chat",
        name: "Solo",
        mainThreadId: "agent-solo",
        threadCount: 1,
      },
    ]
    threadState.sessions = [
      {
        id: "agent-solo",
        title: "Solo",
        type: "chat",
        updatedAt: "2026-09-04T10:00:00.000Z",
        agentId: "agent-solo",
        threadKind: "main",
      },
    ]
    renderSidebar(() => <ThreadSidebarContent />)
    expect(screen.getByRole("button", { name: "Ditto actions" })).toBeTruthy()
  })

  it("offers the agent actions menu while the agents API has not answered", () => {
    agentsState.agents = undefined
    threadState.sessions = [
      {
        id: "agent-solo",
        title: "Solo",
        type: "chat",
        updatedAt: "2026-09-04T10:00:00.000Z",
        agentId: "agent-solo",
        threadKind: "main",
      },
    ]
    renderSidebar(() => <ThreadSidebarContent />)
    expect(screen.getByRole("button", { name: "Ditto actions" })).toBeTruthy()
  })

  it("starts a pending thread from an agent's write icon without creating it", () => {
    threadState.sessions = [
      {
        id: "agent-work",
        title: "Work",
        type: "chat",
        updatedAt: "2026-09-04T10:00:00.000Z",
      },
    ]

    renderSidebar(() => <ThreadSidebarContent />)

    fireEvent.click(screen.getByRole("button", { name: "New thread in Work" }))
    flush()
    expect(mockStartNewAgentThread).toHaveBeenCalledWith({
      agentId: "agent-work",
      agentName: "Work",
    })
    expect(mockSetActiveThreadId).toHaveBeenCalledWith(null)
    expect(mockRequestNewChat).toHaveBeenCalled()
    // No thread row appears: creation waits for the first message.
    expect(screen.getAllByRole("button", { name: "Work" })).toHaveLength(1)

    fireEvent.click(
      screen.getByRole("button", { name: "New thread in Main Agent" })
    )
    flush()
    expect(mockStartNewAgentThread).toHaveBeenLastCalledWith({
      agentId: "main",
      agentName: "Main Agent",
    })
  })

  it("preserves row nodes and visible order across background inference refreshes", async () => {
    threadState.sessions = [
      {
        id: "external:a",
        title: "Endpoint A",
        type: "external",
        updatedAt: "2026-09-04T12:00:00.000Z",
      },
      {
        id: "external:b",
        title: "Endpoint B",
        type: "external",
        updatedAt: "2026-09-04T11:00:00.000Z",
      },
    ]
    renderSidebar(() => <ThreadSidebarContent />)

    const endpointA = screen.getByRole("button", { name: "Endpoint A" })
    const endpointB = screen.getByRole("button", { name: "Endpoint B" })
    const endpointAMenu = screen.getAllByRole("button", {
      name: "Ditto actions",
    })[0]
    endpointAMenu.focus()

    // A poll returns entirely new objects and newer activity for B. Metadata
    // must refresh, but already-visible rows must neither move nor remount.
    threadState.sessions = [
      {
        id: "external:b",
        title: "Endpoint B refreshed",
        type: "external",
        updatedAt: "2026-09-04T14:00:00.000Z",
      },
      {
        id: "external:a",
        title: "Endpoint A refreshed",
        type: "external",
        updatedAt: "2026-09-04T13:00:00.000Z",
      },
      {
        id: "external:c",
        title: "Endpoint C",
        type: "external",
        updatedAt: "2026-09-04T15:00:00.000Z",
      },
    ]
    refreshSidebarState()

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Endpoint A refreshed" })).toBe(
        endpointA
      )
    )
    const refreshedB = screen.getByRole("button", {
      name: "Endpoint B refreshed",
    })
    const endpointC = screen.getByRole("button", { name: "Endpoint C" })
    expect(refreshedB).toBe(endpointB)
    expect(
      endpointA.compareDocumentPosition(refreshedB) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      refreshedB.compareDocumentPosition(endpointC) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(screen.getAllByRole("button", { name: "Ditto actions" })[0]).toBe(
      endpointAMenu
    )
    expect(document.activeElement).toBe(endpointAMenu)

    // Clicking is explicit user intent, so B may promote without remounting.
    fireEvent.click(refreshedB)
    flush()
    await waitFor(() =>
      expect(
        refreshedB.compareDocumentPosition(endpointA) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    )
    expect(screen.getByRole("button", { name: "Endpoint B refreshed" })).toBe(
      endpointB
    )

    // Removal cannot leave an effect-window where a retained ID resolves to an
    // undefined session; the surviving rows keep their owners.
    threadState.sessions = threadState.sessions.filter(
      (session) => session.id !== "external:a"
    )
    refreshSidebarState()
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Endpoint A refreshed" })
      ).not.toBeInTheDocument()
    )
    expect(screen.getByRole("button", { name: "Endpoint B refreshed" })).toBe(
      endpointB
    )
  })

  it("does not rewrite canonical order when search temporarily hides rows", async () => {
    threadState.sessions = [
      {
        id: "external:a",
        title: "Endpoint A",
        type: "external",
        updatedAt: "2026-09-04T13:00:00.000Z",
      },
      {
        id: "external:b",
        title: "Endpoint B",
        type: "external",
        updatedAt: "2026-09-04T12:00:00.000Z",
      },
      {
        id: "external:c",
        title: "Endpoint C",
        type: "external",
        updatedAt: "2026-09-04T11:00:00.000Z",
      },
    ]
    const [search, setSearch] = createSignal("")
    renderSidebar(() => <ThreadSidebarContent searchFilter={search()} />)

    const endpointB = screen.getByRole("button", { name: "Endpoint B" })
    setSearch("Endpoint B")
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Endpoint A" })
      ).not.toBeInTheDocument()
    )
    expect(screen.getByRole("button", { name: "Endpoint B" })).toBe(endpointB)

    setSearch("")
    const endpointA = await screen.findByRole("button", { name: "Endpoint A" })
    const restoredB = screen.getByRole("button", { name: "Endpoint B" })
    const endpointC = screen.getByRole("button", { name: "Endpoint C" })
    expect(restoredB).toBe(endpointB)
    expect(
      endpointA.compareDocumentPosition(restoredB) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      restoredB.compareDocumentPosition(endpointC) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it("renders standalone server agent search matches with explicit overflow", async () => {
    searchState.sessions = []
    searchState.agents = [
      {
        id: "agent-standalone",
        kind: "chat",
        name: "Standalone Research",
        mainThreadId: "thread-standalone",
        status: "active",
        pinned: false,
        threadCount: 1,
      },
    ]
    searchState.hasNextPage = true

    renderSidebar(() => <ThreadSidebarContent searchFilter="research" />)

    expect(
      screen.getByRole("button", { name: "Standalone Research" })
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Load older search results" })
    )
    flush()
    expect(searchState.fetchNextPage).toHaveBeenCalledOnce()
  })

  it("moves rows across the pinned boundary while preserving their nodes", async () => {
    threadState.sessions = [
      {
        id: "external:a",
        title: "Endpoint A",
        type: "external",
        pinned: true,
        updatedAt: "2026-09-04T13:00:00.000Z",
      },
      {
        id: "external:b",
        title: "Endpoint B",
        type: "external",
        pinned: true,
        updatedAt: "2026-09-04T12:00:00.000Z",
      },
      {
        id: "external:c",
        title: "Endpoint C",
        type: "external",
        pinned: false,
        updatedAt: "2026-09-04T11:00:00.000Z",
      },
    ]
    renderSidebar(() => <ThreadSidebarContent />)

    const endpointA = screen.getByRole("button", { name: "Endpoint A" })
    const endpointB = screen.getByRole("button", { name: "Endpoint B" })
    const endpointC = screen.getByRole("button", { name: "Endpoint C" })

    threadState.sessions = threadState.sessions.map((session) =>
      session.id === "external:a" ? { ...session, pinned: false } : session
    )
    refreshSidebarState()
    await waitFor(() =>
      expect(
        endpointB.compareDocumentPosition(endpointA) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    )
    expect(screen.getByRole("button", { name: "Endpoint A" })).toBe(endpointA)

    threadState.sessions = threadState.sessions.map((session) =>
      session.id === "external:c" ? { ...session, pinned: true } : session
    )
    refreshSidebarState()
    await waitFor(() =>
      expect(
        endpointC.compareDocumentPosition(endpointA) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    )
    expect(screen.getByRole("button", { name: "Endpoint C" })).toBe(endpointC)
    expect(
      endpointB.compareDocumentPosition(endpointC) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })
})
