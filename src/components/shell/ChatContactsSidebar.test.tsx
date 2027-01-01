import { telegramContact } from "@/lib/telegramContact"
import { ConnectionSchema } from "@/api/connectors"
import {
  fireEvent,
  screen,
  render as testingRender,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createSignal, flush, Show } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { FLAG_AGENT_PANEL_WORKFLOWS } from "@/api/features"
import { featuresQueryKey } from "@/hooks/useFeatures"
import {
  clearPendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import { AgentConnectionSchema, type ChatAgent } from "@/api/chatAgents"
import type { Automation } from "@/api/automations"
import type { Recipe } from "@/api/recipes"
import type { Session } from "@/api/sessions"
import ChatContactsSidebar from "./ChatContactsSidebar"
import { saveContactNavigation } from "./contactNavigation"
import {
  type MobileChatNavigationRequest,
  mobileChatNavigationScope,
} from "./mobileChatNavigation"
import type { JSX } from "@solidjs/web"

vi.mock("@/components/memories/agentMemory/AgentMemoryRow", () => ({
  default: (props: { onOpen: () => void }) => (
    <button type="button" onClick={props.onOpen}>
      Open memory
    </button>
  ),
}))

function render(
  component: () => JSX.Element,
  options?: { features?: Record<string, boolean>; client?: QueryClient }
) {
  const client =
    options?.client ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
  if (options?.features) {
    client.setQueryData(featuresQueryKey("user"), {
      features: options.features,
    })
  }
  return testingRender(() => (
    <QueryClientProvider client={client}>{component()}</QueryClientProvider>
  ))
}

vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  listConnectorMessages: vi.fn().mockResolvedValue({
    ok: { messages: [], hasMore: false },
    err: null,
  }),
}))

const sessions: Session[] = [
  {
    id: "roadmap",
    type: "chat",
    title: "Roadmap",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-08-28T12:00:00.000Z",
    updatedAt: "2026-08-28T12:00:00.000Z",
  },
  {
    id: "telegram-mom",
    type: "external",
    title: "Mom",
    status: "active",
    pinned: false,
    metadata: {
      provider: "telegram",
      connector: "Telegram",
      logoKey: "telegram",
    },
    createdAt: "2026-08-28T13:00:00.000Z",
    updatedAt: "2026-08-28T13:00:00.000Z",
  },
]

const mocks = vi.hoisted(() => ({
  desktop: true,
  setContactContext: vi.fn(),
  activeThreadId: null as string | null,
  activeThread: undefined as (() => string | null) | undefined,
  sessionRows: undefined as (() => Session[]) | undefined,
  fetchNextPage: vi.fn(),
  fetchNextPinnedPage: vi.fn(),
  fetchNextSearchPage: vi.fn(),
  fetchNextArtifactPage: vi.fn(),
  hasNextPage: false,
  hasPinnedNextPage: false,
  hasSearchNextPage: false,
  hasArtifactNextPage: false,
  searchSessions: [] as Session[],
  searchAgents: [] as ChatAgent[],
  registerThreadMetadata: vi.fn(),
  openMainAgent: vi.fn(),
  openThread: vi.fn(),
  openSettings: vi.fn(),
  setEditingSession: vi.fn(),
  openModal: vi.fn(),
  fetchSession: vi.fn(),
  settingsError: vi.fn(),
  uid: (() => "user") as () => string | undefined,
  kgID: (() => "") as () => string | undefined,
  onNavigate: vi.fn(),
  viewArtifact: vi.fn(),
  streamingSessionIDs: [] as string[],
  unreadSessionIDs: [] as string[],
  providerCounts: [] as { provider: string; total: number }[],
  providerCountRows: undefined as
    | (() => { provider: string; total: number }[])
    | undefined,
  agents: undefined as ChatAgent[] | undefined,
  agentRows: undefined as (() => ChatAgent[]) | undefined,
  organize: "by-agent" as "by-agent" | "by-app" | "one-list",
  organizeValue: undefined as
    | (() => "by-agent" | "by-app" | "one-list")
    | undefined,
  setOrganize: vi.fn(),
  sort: "updated" as "priority" | "updated" | "manual",
  manualOrders: {} as Record<string, string[]>,
  moveInManualOrder: vi.fn(),
  folderPrefs: {} as Record<string, boolean>,
  // The per-app / per-Router scoped lane. Stubbed so a contact screen can be
  // driven without an AuthProvider or a live query client; the SCOPE the panel
  // asks for is recorded, because that is the contract under test.
  scopedSessions: [] as Session[],
  scopedArchivedSessions: [] as Session[],
  scopedArchivedProvider: "",
  scopedHasNextPage: false,
  scopedIsPending: false,
  fetchNextScopedPage: vi.fn(),
  scopedProvider: "",
  scopedRouter: "",
  scopedAgentId: "",
  scopedAgentCalls: [] as string[],
  openNewChat: vi.fn(),
  scopedSearch: (() => "") as () => string,
  recipes: [] as Recipe[],
  automations: [] as Automation[],
  openWorkflowTarget: vi.fn(),
}))

vi.mock("./ShellNavigationContext", () => ({
  useShellNavigation: () => ({ setContactContext: mocks.setContactContext }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.desktop,
}))

vi.mock("@/components/shell/CreateSheet", () => ({
  default: (props: { variant?: string }) => (
    <button data-variant={props.variant}>Create</button>
  ),
}))

vi.mock("@/components/shell/ThreadRowMenu", () => ({
  default: (props: { session: Session; isMain?: boolean }) => (
    <button
      data-main={String(!!props.isMain)}
      aria-label={`Chat actions for ${props.session.title}`}
    />
  ),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid() ? { uid: mocks.uid() } : null) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgID(),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: "new-thread" },
  useModal: () => ({
    createOpenHandler:
      (id: string, tabId?: string, openingContext?: "agent") => () =>
        openingContext === undefined
          ? mocks.openModal(id)
          : mocks.openModal(id, openingContext),
  }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mocks.fetchSession(...args),
}))

vi.mock("@/lib/toast", () => ({
  toast: { error: (...args: unknown[]) => mocks.settingsError(...args) },
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThread?.() ?? mocks.activeThreadId,
    fetchNextPage: mocks.fetchNextPage,
    fetchNextPinnedPage: mocks.fetchNextPinnedPage,
    hasNextPage: () => mocks.hasNextPage,
    hasPinnedNextPage: () => mocks.hasPinnedNextPage,
    isError: () => false,
    isFetchingNextPage: () => false,
    isFetchingPinnedNextPage: () => false,
    isPending: () => false,
    isThreadUnread: (session: Session) =>
      mocks.unreadSessionIDs.includes(session.id),
    registerThreadMetadata: mocks.registerThreadMetadata,
    setEditingSession: mocks.setEditingSession,
    sidebarAgents: () => mocks.agentRows?.() ?? mocks.agents ?? [],
    sidebarCounts: () => ({
      total: 437,
      pinnedTotal: 12,
      unreadTotal: mocks.unreadSessionIDs.length,
      unreadMessages: mocks.unreadSessionIDs.length,
      agentsTotal: mocks.agents?.length ?? 0,
      providers: mocks.providerCountRows?.() ?? mocks.providerCounts,
    }),
    sessions: () => mocks.sessionRows?.() ?? sessions,
  }),
  useThreadSearch: (query: () => string) => ({
    sessions: () => (query().trim() ? mocks.searchSessions : []),
    agents: () => (query().trim() ? mocks.searchAgents : []),
    isFetching: () => false,
    hasNextPage: () => mocks.hasSearchNextPage,
    fetchNextPage: mocks.fetchNextSearchPage,
  }),
}))

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  useChatAgentDirectory: (_enabled: () => boolean, search: () => string) => ({
    agents: () =>
      search()
        ? mocks.searchAgents
        : (mocks.agentRows?.() ?? mocks.agents ?? []),
    isPending: () => false,
    isError: () => false,
    isFetching: () => false,
    hasNextPage: () => false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}))

vi.mock("@/hooks/useChatsSidebarPrefs", () => ({
  useChatsSidebarPrefs: () => ({
    organize: () => mocks.organizeValue?.() ?? mocks.organize,
    sort: () => mocks.sort,
    deviceOnly: () => false,
    setOrganize: mocks.setOrganize,
    setSort: vi.fn(),
    setDeviceOnly: vi.fn(),
    manualOrder: (list: string) => mocks.manualOrders[list] ?? [],
    seedManualOrder: (list: string, ids: readonly string[]) => {
      if (!mocks.manualOrders[list]?.length) {
        mocks.manualOrders[list] = [...ids]
      }
    },
    moveInManualOrder: mocks.moveInManualOrder,
  }),
}))

vi.mock("@/lib/connectorFolders", () => ({
  loadConnectorFolderPrefs: () => mocks.folderPrefs,
  persistConnectorFolderPrefs: (next: Record<string, boolean>) => {
    mocks.folderPrefs = next
  },
}))

vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    isThreadStreaming: (id: string) => mocks.streamingSessionIDs.includes(id),
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openMainAgent: mocks.openMainAgent,
    openThread: mocks.openThread,
    openSettings: mocks.openSettings,
    openNewChat: mocks.openNewChat,
  }),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    data: {
      connections: [
        {
          id: "telegram-connection",
          accountBinding: "binding",
          capabilities: { canSend: true, sendMode: "user" },
          provider: "telegram",
          displayName: "Telegram",
          status: "active",
          agentId: "telegram-agent",
          logoKey: "telegram",
        },
      ],
    },
  }),
}))

vi.mock("@/hooks/useAppScopedThreads", () => ({
  APP_SCOPED_PAGE_SIZE: 30,
  useAppScopedThreads: (options: {
    provider: () => string
    router?: () => string
    agentId?: () => string
    status?: () => "active" | "archived"
    search: () => string
  }) => {
    if (options.status?.() === "archived") {
      mocks.scopedArchivedProvider = options.provider()
      return {
        sessions: () => mocks.scopedArchivedSessions,
        isPending: () => false,
        isFetching: () => false,
        isError: () => false,
        hasNextPage: () => false,
        fetchNextPage: vi.fn(),
        isSearchPending: () => false,
        refetch: vi.fn(),
      }
    }
    mocks.scopedProvider = options.provider()
    mocks.scopedRouter = options.router?.() ?? ""
    mocks.scopedAgentId = options.agentId?.() ?? ""
    mocks.scopedAgentCalls.push(options.agentId?.() ?? "")
    // Keep the accessor, not a snapshot: the test types into the box after
    // render and then asserts what the lane would have been asked for.
    mocks.scopedSearch = options.search
    return {
      sessions: () =>
        mocks.scopedSessions.length
          ? mocks.scopedSessions.filter((session) =>
              options.agentId?.()
                ? (session.agentId ?? "main") === options.agentId?.()
                : true
            )
          : options.agentId?.()
            ? sessions.filter(
                (s) =>
                  s.type !== "external" &&
                  (s.agentId ?? "main") === options.agentId?.() &&
                  (s.kgID ?? "") === (mocks.kgID() ?? "")
              )
            : options.provider()
              ? sessions.filter(
                  (s) =>
                    s.metadata?.provider?.toLowerCase() ===
                    options.provider().toLowerCase()
                )
              : [],
      isPending: () => mocks.scopedIsPending,
      isFetching: () => false,
      isError: () => false,
      hasNextPage: () => mocks.scopedHasNextPage,
      fetchNextPage: mocks.fetchNextScopedPage,
      isSearchPending: () => false,
      refetch: vi.fn(),
    }
  },
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactsInfinite: () => ({
    hasNextPage: mocks.hasArtifactNextPage,
    isFetchingNextPage: false,
    fetchNextPage: mocks.fetchNextArtifactPage,
    isPending: false,
    isError: false,
    isSuccess: true,
    isRefetchError: false,
    data: {
      pages: [
        {
          items: [
            {
              id: "telegram-file",
              agentId: "telegram-agent",
              title: "Shared brief",
              path: "messages/85da3ffe-a45/input-2/brief.md",
              messageRole: "input",
              createdAt: "2026-08-20T12:00:00.000Z",
              artifactType: "markdown",
              fileType: "markdown",
              contentType: "text/markdown",
            },
          ],
        },
      ],
    },
  }),
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: mocks.viewArtifact }),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useRecipesList: () => ({
    isPending: false,
    isError: false,
    isSuccess: true,
    isRefetchError: false,
    get data() {
      return { recipes: mocks.recipes }
    },
  }),
}))

vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: () => ({
    isPending: false,
    isError: false,
    isSuccess: true,
    isRefetchError: false,
    get data() {
      return { automations: mocks.automations }
    },
  }),
  useMainAutomationsList: () => ({
    isPending: false,
    isError: false,
    isSuccess: true,
    isRefetchError: false,
    get data() {
      return { automations: mocks.automations }
    },
  }),
}))

vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: (...args: unknown[]) => mocks.openWorkflowTarget(...args),
}))

describe("ChatContactsSidebar", () => {
  beforeEach(() => {
    sessionStorage.clear()
    mocks.setContactContext.mockReset()
    mocks.recipes = []
    mocks.automations = []
    mocks.openWorkflowTarget.mockReset()
    mocks.desktop = true
    clearPendingAgentThread()
    flush()
    mocks.activeThreadId = null
    mocks.activeThread = undefined
    mocks.sessionRows = undefined
    mocks.fetchNextPage.mockReset()
    mocks.fetchNextPinnedPage.mockReset()
    mocks.fetchNextSearchPage.mockReset()
    mocks.fetchNextArtifactPage.mockReset()
    mocks.hasNextPage = false
    mocks.hasPinnedNextPage = false
    mocks.hasSearchNextPage = false
    mocks.hasArtifactNextPage = false
    mocks.searchSessions = []
    mocks.searchAgents = []
    mocks.registerThreadMetadata.mockReset()
    mocks.openMainAgent.mockReset()
    mocks.openThread.mockReset()
    mocks.openSettings.mockReset()
    mocks.setEditingSession.mockReset()
    mocks.openModal.mockReset()
    mocks.fetchSession.mockReset()
    mocks.settingsError.mockReset()
    mocks.uid = () => "user"
    mocks.kgID = () => ""
    mocks.onNavigate.mockReset()
    mocks.viewArtifact.mockReset()
    mocks.streamingSessionIDs = []
    mocks.unreadSessionIDs = []
    mocks.providerCounts = []
    mocks.providerCountRows = undefined
    mocks.agents = undefined
    mocks.agentRows = undefined
    mocks.organize = "by-agent"
    mocks.organizeValue = undefined
    mocks.setOrganize.mockReset()
    mocks.sort = "updated"
    mocks.manualOrders = {}
    mocks.moveInManualOrder.mockReset()
    mocks.folderPrefs = {}
    mocks.scopedSessions = []
    mocks.scopedArchivedSessions = []
    mocks.scopedArchivedProvider = ""
    mocks.scopedAgentCalls = []
    mocks.scopedHasNextPage = false
    mocks.scopedIsPending = false
    mocks.fetchNextScopedPage.mockReset()
    mocks.scopedProvider = ""
    mocks.scopedRouter = ""
    mocks.scopedSearch = () => ""
    mocks.openNewChat.mockReset()
  })

  afterEach(clearPendingAgentThread)

  it("resolves a cold deep-linked child outside the initial page from selected metadata", async () => {
    const [rows, setRows] = createSignal<Session[]>(sessions)
    mocks.sessionRows = rows
    const [agents, setAgents] = createSignal<ChatAgent[]>([])
    mocks.agentRows = agents
    render(() => (
      <ChatContactsSidebar
        navigationRequest={{
          kind: "owner",
          userId: "user",
          kgID: "",
          threadId: "older-child",
          pendingAgentId: null,
        }}
      />
    ))
    expect(
      screen.queryByRole("region", { name: "Main Ditto details" })
    ).toBeNull()
    expect(
      screen.queryByRole("region", { name: "Research details" })
    ).toBeNull()
    setAgents([
      {
        ...settingsAgent(),
        id: "research",
        mainThreadId: "research",
        name: "Research",
      },
    ])
    flush()
    // An arbitrary directory refresh cannot guess which Ditto owns this id.
    expect(
      screen.queryByRole("region", { name: "Research details" })
    ).toBeNull()
    setRows([
      ...sessions,
      {
        ...sessions[0],
        id: "older-child",
        agentId: "research",
        threadKind: "normal",
      },
    ])
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Research details" })
      ).toBeVisible()
    )
    expect(mocks.scopedAgentId).toBe("research")
    expect(mocks.openThread).not.toHaveBeenCalled()
    // The agent's own avatar, not the Ditto app mark Main Ditto uses.
    const mark = screen
      .getByRole("region", { name: "Research details" })
      .querySelector(".chat-contact-mark")
    expect(mark?.querySelector(".agent-avatar")).not.toBeNull()
    expect(mark?.querySelector("[data-v2-app-mark]")).toBeNull()
  })

  it.each([
    [null, null, "Main Ditto"],
    ["roadmap", null, "Main Ditto"],
    ["telegram-mom", null, "Telegram"],
    [null, "main", "Main Ditto"],
  ])(
    "opens the requested owner for thread %s / pending %s without navigation",
    (threadId, pendingAgentId, name) => {
      render(() => (
        <ChatContactsSidebar
          navigationRequest={{
            kind: "owner",
            userId: "user",
            kgID: "",
            threadId,
            pendingAgentId,
          }}
        />
      ))
      expect(
        screen.getByRole("region", { name: `${name} details` })
      ).toBeVisible()
      expect(screen.getByRole("tab", { name: "Chats" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
      expect(mocks.openThread).not.toHaveBeenCalled()
      expect(mocks.openMainAgent).not.toHaveBeenCalled()
    }
  )

  it("waits for a cold named owner and does not reselect it after the user goes back", async () => {
    const [agents, setAgents] = createSignal<ChatAgent[]>([])
    mocks.agentRows = agents
    render(() => (
      <ChatContactsSidebar
        navigationRequest={{
          kind: "owner",
          userId: "user",
          kgID: "",
          threadId: null,
          pendingAgentId: "research",
        }}
      />
    ))
    expect(
      screen.queryByRole("region", { name: "Main Ditto details" })
    ).toBeNull()
    setAgents([
      {
        ...settingsAgent(),
        id: "research",
        name: "Research",
        mainThreadId: "research",
      },
    ])
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Research details" })
      ).toBeVisible()
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Back to chat contacts" })
    )
    flush()
    setAgents(agents().map((agent) => ({ ...agent })))
    flush()
    expect(
      screen.queryByRole("region", { name: "Research details" })
    ).toBeNull()
    expect(
      screen.getByRole("searchbox", { name: "Search Dittos" })
    ).toBeVisible()
  })

  it.each(["user", "graph"])(
    "invalidates an owner request across %s changes without reviving it",
    async (change) => {
      const [scope, setScope] = createSignal(change === "user" ? "user" : "")
      if (change === "user") mocks.uid = scope
      else mocks.kgID = scope
      render(() => (
        <ChatContactsSidebar
          navigationRequest={{
            kind: "owner",
            userId: "user",
            kgID: "",
            threadId: "roadmap",
            pendingAgentId: null,
          }}
        />
      ))
      expect(
        screen.getByRole("region", { name: "Main Ditto details" })
      ).toBeVisible()
      setScope("other")
      flush()
      expect(
        screen.queryByRole("region", { name: "Main Ditto details" })
      ).toBeNull()
      setScope(change === "user" ? "user" : "")
      flush()
      expect(
        screen.queryByRole("region", { name: "Main Ditto details" })
      ).toBeNull()
    }
  )

  it("switches from owner details to drawer search on an explicit search request", () => {
    const [request, setRequest] = createSignal<MobileChatNavigationRequest>({
      kind: "owner",
      userId: "user",
      kgID: "",
      threadId: "telegram-mom",
      pendingAgentId: null,
    })
    render(() => <ChatContactsSidebar navigationRequest={request()} />)
    expect(
      screen.getByRole("region", { name: "Telegram details" })
    ).toBeVisible()
    setRequest({ ...request(), kind: "search" })
    flush()
    expect(
      screen.queryByRole("region", { name: "Telegram details" })
    ).toBeNull()
    expect(
      screen.getByRole("searchbox", { name: "Search Dittos" })
    ).toBeVisible()
  })

  it("uses the compact full Create control only in the narrow directory toolbar", () => {
    mocks.desktop = false
    render(() => <ChatContactsSidebar />)
    expect(screen.getByRole("button", { name: "Create" })).toHaveAttribute(
      "data-variant",
      "compact"
    )
    expect(screen.queryByRole("button", { name: "New Ditto" })).toBeNull()
  })

  it("switches the compact filter through existing preferences without replacing search", async () => {
    const [organize, setOrganize] = createSignal<
      "by-agent" | "by-app" | "one-list"
    >("by-agent")
    mocks.organizeValue = organize
    mocks.setOrganize.mockImplementation(setOrganize)
    const { container } = render(() => <ChatContactsSidebar />)
    const search = screen.getByRole("searchbox", { name: "Search Dittos" })
    const filter = screen.getByRole("button", { name: "Filter chats: Dittos" })
    const newAgent = screen.getByRole("button", { name: "New Ditto" })
    const toolbar = container.querySelector(".chat-contacts__toolbar")!
    expect(toolbar).toContainElement(search)
    expect(toolbar).toContainElement(filter)
    expect(toolbar).toContainElement(newAgent)
    expect(newAgent).toHaveAttribute("title", "New Ditto")
    expect(newAgent.querySelector(".sr-only")).toHaveTextContent("New Ditto")
    expect(screen.queryByRole("button", { name: "Dittos" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Recents" })).toBeNull()
    await fireEvent.input(search, { target: { value: "older" } })
    flush()
    await fireEvent.pointerDown(filter, { pointerType: "mouse", button: 0 })
    flush()
    await fireEvent.pointerUp(filter, { pointerType: "mouse", button: 0 })
    flush()
    await fireEvent.click(filter)
    flush()
    const recents = await screen.findByRole("menuitemradio", {
      name: "Recents",
    })
    await fireEvent.pointerDown(recents, { pointerType: "mouse", button: 0 })
    flush()
    await fireEvent.pointerUp(recents, { pointerType: "mouse", button: 0 })
    flush()
    await fireEvent.click(recents)
    flush()
    expect(mocks.setOrganize).toHaveBeenCalledWith("one-list")
    expect(screen.getByRole("searchbox", { name: "Search chats" })).toBe(search)
    expect(search).toHaveValue("older")
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(screen.getByRole("button", { name: "Filter chats: Recents" })).toBe(
      filter
    )
  })

  it("groups chats by messaging app and opens the app's full scoped lane", async () => {
    mocks.organize = "by-app"
    render(() => <ChatContactsSidebar />)

    expect(
      screen.getByRole("searchbox", { name: "Search app chats" })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Open Main Ditto details" })
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: "Open Telegram details" })
    ).toBeVisible()

    await fireEvent.click(
      screen.getByRole("button", { name: "Telegram chats" })
    )
    flush()
    expect(mocks.scopedProvider).toBe("telegram")
    expect(screen.getByRole("button", { name: /^Mom/ })).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Chat actions for Mom" })
    ).toHaveAttribute("data-main", "false")
  })

  it("keeps apps with older chats visible before their thread page loads", async () => {
    mocks.organize = "by-app"
    mocks.providerCounts = [
      { provider: "telegram", total: 25 },
      { provider: "whatsapp", total: 48 },
      { provider: "slack", total: 18 },
      { provider: "discord", total: 2 },
      { provider: "ditto", total: 6 },
    ]
    render(() => <ChatContactsSidebar />)

    for (const provider of ["Telegram", "WhatsApp", "Slack", "Discord"])
      expect(
        screen.getByRole("button", { name: `Open ${provider} details` })
      ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Open Ditto details" })
    ).toBeNull()

    await fireEvent.click(screen.getByRole("button", { name: "Slack chats" }))
    flush()
    expect(mocks.scopedProvider).toBe("slack")
  })

  it("adds older-chat apps when provider totals arrive after first render", async () => {
    mocks.organize = "by-app"
    const [providerCounts, setProviderCounts] = createSignal<
      { provider: string; total: number }[]
    >([])
    mocks.providerCountRows = providerCounts
    render(() => <ChatContactsSidebar />)

    expect(
      screen.queryByRole("button", { name: "Open Slack details" })
    ).toBeNull()

    setProviderCounts([{ provider: "slack", total: 18 }])
    flush()

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open Slack details" })
      ).toBeVisible()
    )
  })

  it("keeps manual reordering within the visible agent section", async () => {
    mocks.agents = [settingsAgent()]
    mocks.sort = "manual"
    mocks.manualOrders.root = ["ditto:main", "app:telegram", "agent:research"]
    render(() => <ChatContactsSidebar />)
    await fireEvent.keyDown(
      screen.getByRole("button", { name: "Open Main Ditto details" }),
      { key: "ArrowDown", altKey: true }
    )
    flush()
    expect(mocks.moveInManualOrder).toHaveBeenCalledWith(
      "root",
      ["app:telegram", "ditto:main", "agent:research"],
      "ditto:main",
      2
    )
    mocks.moveInManualOrder.mockClear()
    await fireEvent.keyDown(
      screen.getByRole("button", { name: "Open Research agent details" }),
      { key: "ArrowDown", altKey: true }
    )
    flush()
    expect(mocks.moveInManualOrder).not.toHaveBeenCalled()
  })

  it("hands a mobile contact to the foreground surface instead of nesting details", async () => {
    mocks.desktop = false
    const openDetails = vi.fn()
    render(() => <ChatContactsSidebar onOpenDetails={openDetails} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()

    expect(openDetails).toHaveBeenCalledWith("app:telegram")
    expect(
      screen.queryByRole("region", { name: "Telegram details" })
    ).toBeNull()
  })

  it("identifies namesakes in chat details and memory only within this Space", async () => {
    const research = settingsAgent()
    const other = { ...research, id: "planning", mainThreadId: "planning-main" }
    const [agents, setAgents] = createSignal([research, other])
    mocks.agentRows = agents
    const open = vi.fn()
    render(() => (
      <ChatContactsSidebar
        detailContactId="agent:research"
        embeddedDetails
        onOpenAgentMemory={open}
      />
    ))
    const profile = screen.getByRole("region", {
      name: "Research agent · search details",
    })
    expect(
      within(profile).getByRole("heading", { name: "Research agent · search" })
    ).toBeVisible()
    await fireEvent.click(screen.getByRole("button", { name: "Open memory" }))
    const [agent, displayName] = open.mock.calls[0]
    expect(agent).toMatchObject({ id: "research", name: "Research agent" })
    expect(displayName()).toBe("Research agent · search")
    setAgents([research, { ...other, kgId: "elsewhere" }])
    flush()
    expect(
      screen.getByRole("region", { name: "Research agent details" })
    ).toBeVisible()
    expect(displayName()).toBe("Research agent")
  })

  it("gives an empty mobile agent screen a clear new-chat action", async () => {
    mocks.desktop = false
    mocks.agents = [settingsAgent()]
    render(() => (
      <ChatContactsSidebar
        detailContactId="agent:research"
        detailsPresentation="surface"
      />
    ))

    expect(
      screen.getByRole("heading", { name: "Start your first chat" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Your conversations with Research agent will appear here."
      )
    ).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Start a new chat" })
    )
    flush()

    expect(mocks.openNewChat).toHaveBeenCalledWith({
      agentId: "research",
      agentName: "Research agent",
    })
  })

  it("keeps mobile search-empty feedback focused on the search", async () => {
    mocks.desktop = false
    mocks.agents = [settingsAgent()]
    render(() => (
      <ChatContactsSidebar
        detailContactId="agent:research"
        detailsPresentation="surface"
      />
    ))

    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Search Research agent" }),
      { target: { value: "missing" } }
    )
    flush()

    expect(
      screen.getByText('No chats in Research agent match "missing".')
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Start a new chat" })
    ).toBeNull()
  })

  it("separates messaging apps from native and connected agents without redundant identity copy", () => {
    mocks.agents = [
      {
        id: "planner",
        mainThreadId: "planner-main",
        name: "Product planner",
        kind: "chat",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      },
      {
        id: "coding",
        mainThreadId: "coding-main",
        name: "My coding assistant",
        kind: "chat",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: null,
        metadata: { connector: "Claude Code" },
        connections: [],
      },
    ]
    render(() => <ChatContactsSidebar />)
    const agents = screen.getByRole("region", { name: "Dittos" })
    const apps = screen.getByRole("region", { name: "Messaging apps" })
    expect(
      within(agents).getByRole("button", {
        name: "Open Product planner details",
      })
    ).toBeVisible()
    const coding = within(agents).getByRole("button", {
      name: "Open My coding assistant details",
    })
    expect(within(coding).getByText("Claude Code")).toBeVisible()
    expect(
      within(agents).queryByRole("button", { name: "Open Telegram details" })
    ).toBeNull()
    expect(
      within(apps).getByRole("button", { name: "Open Telegram details" })
    ).toBeVisible()
    expect(screen.queryByText("Ditto agent")).toBeNull()
    expect(
      apps.compareDocumentPosition(agents) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(screen.getAllByRole("button", { name: "New Ditto" })).toHaveLength(1)
  })

  it.each(["updated", "priority", "manual"] as const)(
    "keeps messaging apps above agents in %s order",
    (sort) => {
      mocks.sort = sort
      mocks.agents = [settingsAgent()]
      mocks.manualOrders.root = ["agent:research", "app:telegram", "ditto:main"]
      const { container } = render(() => <ChatContactsSidebar />)
      expect(
        Array.from(
          container.querySelectorAll("[data-chat-directory-section]")
        ).map((section) => section.getAttribute("data-chat-directory-section"))
      ).toEqual(["messaging", "agents"])
      const apps = screen.getByRole("region", { name: "Messaging apps" })
      expect(
        within(apps).getByRole("button", { name: "Open Telegram details" })
      ).toBeVisible()
    }
  )

  it("loads an expanded agent's own cold chats without opening details or Recents", async () => {
    mocks.agents = [
      {
        id: "research",
        mainThreadId: "research-main",
        name: "Research agent",
        kind: "chat",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 2,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      },
    ]
    mocks.scopedSessions = [
      {
        ...sessions[0],
        id: "research-child",
        title: "Cold research chat",
        agentId: "research",
        threadKind: "normal",
      },
    ]
    render(() => <ChatContactsSidebar />)
    expect(mocks.scopedAgentCalls).not.toContain("research")
    expect(
      screen.queryByRole("button", { name: /^Cold research chat/ })
    ).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Research agent chats" })
    )
    flush()
    expect(
      await screen.findByRole("button", { name: /^Cold research chat/ })
    ).toBeVisible()
    expect(mocks.scopedAgentCalls).toContain("research")
    expect(
      screen.getByRole("searchbox", { name: "Search Dittos" })
    ).toBeVisible()
    expect(
      screen.queryByRole("searchbox", { name: "Search Research agent" })
    ).toBeNull()
    expect(mocks.fetchNextPage).not.toHaveBeenCalled()
  })

  it("keeps labels and tabs distinct when the phone directory and drawer coexist", async () => {
    const { container } = render(() => (
      <>
        <ChatContactsSidebar />
        <ChatContactsSidebar />
      </>
    ))
    const inputs = screen.getAllByRole("searchbox", {
      name: "Search Dittos",
    })
    expect(inputs).toHaveLength(2)
    expect(inputs[0].id).not.toBe(inputs[1].id)
    const assertUniqueIds = () => {
      const ids = [...container.querySelectorAll("[id]")].map((node) => node.id)
      expect(new Set(ids).size).toBe(ids.length)
    }
    assertUniqueIds()
    for (const button of screen.getAllByRole("button", {
      name: "Open Main Ditto details",
    })) {
      await fireEvent.click(button)
      flush()
    }
    assertUniqueIds()
    for (const tab of screen.getAllByRole("tab", {
      name: "Chats",
    })) {
      const panelId = tab.getAttribute("aria-controls")!
      expect(
        document.getElementById(panelId)?.getAttribute("aria-labelledby")
      ).toBe(tab.id)
    }
  })

  it.each(["by-agent", "by-app", "one-list"] as const)(
    "filters a known Code endpoint through loaded rows and search in %s",
    async (organize) => {
      mocks.organize = organize
      mocks.sessionRows = () => [
        {
          ...sessions[0],
          id: "code-child",
          agentId: "code-endpoint",
          metadata: {
            codeTask: { jobId: "code-job" },
            inference: { endpointId: "code-ep" },
          },
        },
      ]
      mocks.agents = [
        {
          id: "code-endpoint",
          mainThreadId: "code-main",
          name: "Code endpoint",
          kind: "inference_endpoint",
          kgId: "",
          status: "active",
          pinned: false,
          threadCount: 1,
          lastActivityAt: null,
          metadata: {},
          connections: [],
        },
      ]
      mocks.searchAgents = mocks.agents
      mocks.searchSessions = [
        {
          ...sessions[0],
          id: "legacy-code-search",
          title: "Code legacy work",
          agentId: "code-endpoint",
          metadata: { inference: { endpointId: "code-ep" } },
        },
      ]
      render(() => <ChatContactsSidebar />)
      expect(screen.queryByText("Code endpoint")).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Open Code endpoint details" })
      ).toBeNull()
      expect(
        document.querySelector('[data-chat-thread-id="code-main"]')
      ).toBeNull()
      expect(
        document.querySelector('[data-chat-thread-id="code-child"]')
      ).toBeNull()
      fireEvent.input(
        screen.getByRole("searchbox", {
          name:
            organize === "by-agent"
              ? "Search Dittos"
              : organize === "by-app"
                ? "Search app chats"
                : "Search chats",
        }),
        { target: { value: "Code" } }
      )
      flush()
      expect(screen.getByText('No chats found for "Code".')).toBeTruthy()
      expect(screen.queryByText("Code endpoint")).toBeNull()
      expect(screen.queryByText("Code legacy work")).toBeNull()
    }
  )
  it("retains directory and child row DOM when a second observer refreshes the same identities", async () => {
    const research: ChatAgent = {
      id: "research",
      mainThreadId: "research-main",
      name: "Research agent",
      kind: "chat",
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 1,
      lastActivityAt: null,
      metadata: { source: "Claude Code" },
      connections: [],
    }
    const [agents, setAgents] = createSignal([research])
    const [drawer, setDrawer] = createSignal(false)
    mocks.agentRows = agents
    render(() => (
      <>
        <div data-testid="stage">
          <ChatContactsSidebar />
        </div>
        <Show when={drawer()}>
          <ChatContactsSidebar />
        </Show>
      </>
    ))
    const stage = within(screen.getByTestId("stage"))
    const mainRow = stage.getByRole("button", {
      name: "Open Main Ditto details",
    })
    const researchRow = stage.getByRole("button", {
      name: "Open Research agent details",
    })
    await fireEvent.click(
      stage.getByRole("button", { name: "Research agent chats" })
    )
    flush()
    const childRow = screen
      .getByTestId("stage")
      .querySelector('[data-chat-thread-id="research-main"]')!
    researchRow.focus()

    setDrawer(true)
    flush()
    setAgents([
      { ...research, metadata: { ...research.metadata }, connections: [] },
    ])
    flush()
    expect(stage.getByRole("button", { name: "Open Main Ditto details" })).toBe(
      mainRow
    )
    expect(
      stage.getByRole("button", { name: "Open Research agent details" })
    ).toBe(researchRow)
    expect(
      mainRow.isConnected && researchRow.isConnected && childRow.isConnected
    ).toBe(true)
    expect(
      screen
        .getByTestId("stage")
        .querySelector('[data-chat-thread-id="research-main"]')
    ).toBe(childRow)
    expect(document.activeElement).toBe(researchRow)
    setDrawer(false)
    flush()
    expect(researchRow.isConnected).toBe(true)

    setAgents([{ ...research, name: "Updated research", metadata: {} }])
    flush()
    expect(
      stage.getByRole("button", { name: "Open Updated research details" })
    ).toBe(researchRow)
    expect(researchRow).not.toHaveTextContent("Claude Code")
    // An authoritative empty/new-scope result must remove the old identity,
    // rather than retain stale labels or threads merely to keep DOM stable.
    setAgents([])
    flush()
    expect(researchRow.isConnected).toBe(false)
    expect(childRow.isConnected).toBe(false)
    expect(mainRow.isConnected).toBe(true)
    setAgents([
      {
        ...research,
        kgId: "other-space",
        name: "Private-space agent",
        metadata: {},
      },
    ])
    flush()
    expect(
      stage.getByRole("button", { name: "Open Private-space agent details" })
    ).not.toBe(researchRow)
    expect(stage.queryByText("Claude Code")).not.toBeInTheDocument()
  })

  it("marks the contact and the chat whose reply is streaming", async () => {
    mocks.streamingSessionIDs = ["telegram-mom"]

    render(() => <ChatContactsSidebar />)

    const telegram = screen.getByRole("button", {
      name: "Open Telegram details",
    })
    expect(telegram).toHaveClass("is-streaming")
    // Ditto replies in a connector chat, so Ditto is the one thinking.
    expect(telegram).toHaveTextContent("Ditto is thinking…")
    expect(telegram).not.toHaveTextContent("Streaming")
    expect(telegram.querySelector(".streaming-dot")).not.toBeNull()
    expect(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    ).not.toHaveClass("is-streaming")

    await fireEvent.click(telegram)
    flush()

    const mom = screen.getByRole("button", { name: /^Mom/ })
    expect(mom).toHaveClass("is-streaming")
    expect(mom).toHaveTextContent("Ditto is thinking…")
  })

  it("lights up Main Ditto while its own thread is streaming", () => {
    mocks.streamingSessionIDs = ["main"]

    render(() => <ChatContactsSidebar />)

    expect(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    ).toHaveClass("is-streaming")
  })

  it("shows identities at the root and their own threads one level down", () => {
    render(() => <ChatContactsSidebar />)

    const mainDitto = screen.getByRole("button", {
      name: "Open Main Ditto details",
    })
    expect(mainDitto).toBeInTheDocument()
    // This row is fed by cursor-paged data, so a number here would describe
    // only the pages loaded so far (8 on the reported Android account, then 23
    // after paging to the end), not the user's actual personal-chat total.
    expect(mainDitto).toHaveTextContent("Main Ditto")
    expect(mainDitto.querySelector("small")).toBeNull()
    expect(mainDitto).not.toHaveTextContent(/\d+ chats?/)
    expect(
      screen.getByRole("button", { name: "Open Telegram details" })
    ).toBeInTheDocument()
    // Main Ditto's own thread nests under it; a connector's chats stay folded
    // in that contact's detail.
    const threads = screen.getByRole("button", { name: "Main Ditto chats" })
    expect(threads).toHaveAttribute("aria-expanded", "true")
    const list = document.getElementById(threads.getAttribute("aria-controls")!)
    expect(list).toContainElement(screen.getByText("Roadmap"))
    expect(screen.queryByText("Mom")).not.toBeInTheDocument()
  })

  it("collapses a group and remembers the choice", async () => {
    render(() => <ChatContactsSidebar />)

    const toggle = screen.getByRole("button", { name: "Main Ditto chats" })
    await fireEvent.click(toggle)
    flush()

    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("Roadmap")).not.toBeInTheDocument()
    expect(mocks.folderPrefs["agent:main"]).toBe(false)
  })

  it("keeps the pending agent expanded and selected when its new chat has no thread yet", async () => {
    mocks.agents = [settingsAgent()]
    const [activeThread, setActiveThread] = createSignal<string | null>(
      "research-main"
    )
    mocks.activeThread = activeThread
    render(() => <ChatContactsSidebar />)
    const research = screen.getByRole("button", {
      name: "Open Research agent details",
    })
    const main = screen.getByRole("button", {
      name: "Open Main Ditto details",
    })
    const researchToggle = screen.getByRole("button", {
      name: "Research agent chats",
    })
    const mainToggle = screen.getByRole("button", { name: "Main Ditto chats" })
    expect(researchToggle).toHaveAttribute("aria-expanded", "true")
    mocks.openNewChat.mockImplementation((target) => {
      setActiveThread(null)
      flush()
      startNewAgentThread(target)
      flush()
    })

    await fireEvent.click(
      screen.getByRole("button", { name: "New chat in Research agent" })
    )
    flush()

    expect(researchToggle).toHaveAttribute("aria-expanded", "true")
    expect(mainToggle).toHaveAttribute("aria-expanded", "false")
    expect(research).toHaveAttribute("aria-current", "page")
    expect(main).not.toHaveAttribute("aria-current")
    expect(
      screen.getByRole("button", { name: "Open Research agent details" })
    ).toBe(research)
    expect(
      document.querySelectorAll("[data-chat-thread-id].is-active")
    ).toHaveLength(0)

    // Deliberate folder choices still work during a draft and stay persisted.
    await fireEvent.click(researchToggle)
    flush()
    expect(researchToggle).toHaveAttribute("aria-expanded", "false")
    expect(mocks.folderPrefs["agent:research"]).toBe(false)
    clearPendingAgentThread()
    flush()
    expect(mainToggle).toHaveAttribute("aria-expanded", "true")
    expect(main).toHaveAttribute("aria-current", "page")
    expect(research).not.toHaveAttribute("aria-current")
  })

  it("does not mark Main's existing chat selected while an agent draft is pending", () => {
    mocks.folderPrefs = { "agent:main": true }
    mocks.agents = [settingsAgent()]
    startNewAgentThread({ agentId: "research", agentName: "Research agent" })
    flush()
    render(() => <ChatContactsSidebar />)
    expect(
      screen.getByRole("button", { name: "Main Ditto chats" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(
      document.querySelectorAll("[data-chat-thread-id].is-active")
    ).toHaveLength(0)
  })

  it("gives an API-known agent its own root row holding its threads", async () => {
    sessions.push(
      {
        id: "subnet-main",
        type: "chat",
        title: "subnet",
        status: "active",
        pinned: false,
        metadata: null,
        agentId: "subnet",
        threadKind: "main",
        createdAt: "2026-08-28T12:00:00.000Z",
        updatedAt: "2026-08-28T12:00:00.000Z",
      },
      {
        id: "subnet-two",
        type: "chat",
        title: "Second pass",
        status: "active",
        pinned: false,
        metadata: null,
        agentId: "subnet",
        threadKind: "normal",
        createdAt: "2026-08-28T12:00:00.000Z",
        updatedAt: "2026-08-28T14:00:00.000Z",
      }
    )
    mocks.agents = [
      {
        id: "subnet",
        kind: "chat",
        name: "subnet",
        mainThreadId: "subnet-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 2,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      },
    ]

    render(() => <ChatContactsSidebar />)

    expect(
      screen.getByRole("button", { name: "Open subnet details" })
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "subnet chats" }))
    flush()
    const list = document.getElementById(
      screen
        .getByRole("button", { name: "subnet chats" })
        .getAttribute("aria-controls")!
    )
    expect(list).toContainElement(screen.getByText("Second pass"))
    // The agent's main thread IS the row, so it is not repeated underneath.
    expect(list).not.toContainElement(screen.getByText("subnet"))

    sessions.splice(-2, 2)
  })

  it("drops every expander in one-list mode", () => {
    mocks.organize = "one-list"

    render(() => <ChatContactsSidebar />)

    expect(
      screen.queryByRole("button", { name: "Main Ditto chats" })
    ).toBeNull()
    expect(screen.getByText("Roadmap")).toBeInTheDocument()
  })

  it("shows agent-owned chats directly in explicit Recents", async () => {
    mocks.organize = "one-list"
    const fitness: Session = {
      id: "fitness-main",
      type: "chat",
      title: "Fitness",
      status: "active",
      pinned: false,
      metadata: null,
      agentId: "fitness",
      threadKind: "main",
      createdAt: "2026-09-11T12:00:00.000Z",
      updatedAt: "2026-09-11T12:00:00.000Z",
    }
    sessions.push(fitness)
    mocks.agents = [
      {
        id: "fitness",
        kind: "chat",
        name: "Fitness",
        mainThreadId: fitness.id,
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      },
    ]

    try {
      render(() => <ChatContactsSidebar />)

      expect(
        screen.queryByRole("button", { name: "Open Fitness details" })
      ).not.toBeInTheDocument()

      expect(
        screen.getByRole("button", { name: /^Fitness/ })
      ).toBeInTheDocument()
    } finally {
      sessions.pop()
    }
  })

  it("opens every thread from one provider-named connector row", async () => {
    const added: Session[] = [
      {
        id: "slack-launch",
        type: "external",
        title: "#launch-week",
        status: "active",
        pinned: false,
        metadata: {
          provider: "slack",
          connector: "Slack",
          connectionId: "slack-workspace-one",
        },
        createdAt: "2026-08-28T14:00:00.000Z",
        updatedAt: "2026-08-28T14:00:00.000Z",
      },
      {
        id: "slack-support",
        type: "external",
        title: "#support",
        status: "active",
        pinned: false,
        metadata: {
          provider: "slack",
          connector: "Slack",
          connectionId: "slack-workspace-two",
        },
        createdAt: "2026-08-28T15:00:00.000Z",
        updatedAt: "2026-08-28T15:00:00.000Z",
      },
    ]
    sessions.push(...added)
    try {
      render(() => <ChatContactsSidebar />)

      const slackRows = screen.getAllByRole("button", {
        name: "Open Slack details",
      })
      expect(slackRows).toHaveLength(1)
      expect(slackRows[0]).not.toHaveTextContent("Active")
      expect(slackRows[0]).not.toHaveTextContent(/\d+ chats?/)

      await fireEvent.click(slackRows[0])
      flush()

      expect(
        screen.getByRole("region", { name: "Slack details" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: /^#launch-week/ })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: /^#support/ })
      ).toBeInTheDocument()
    } finally {
      sessions.splice(sessions.length - added.length, added.length)
    }
  })

  it("embeds contact details without the redundant contacts back header", async () => {
    render(() => (
      <ChatContactsSidebar detailContactId="app:telegram" embeddedDetails />
    ))
    expect(
      await screen.findByRole("region", { name: "Telegram details" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Back to chat contacts" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Configure" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(
      screen.queryByText("Other chats", { selector: "summary" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /^Mom/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Linked agents" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText("Connection files", { selector: "summary" })
    ).toBeVisible()
    expect(screen.getByText("Images", { selector: "summary" })).toBeVisible()
    const profile = screen.getByRole("region", { name: "Telegram details" })
    expect(profile.closest(".chat-contact-detail")).toHaveClass("is-embedded")
    expect(profile.querySelector(".chat-contact-mark")).toHaveClass(
      "is-compact"
    )
    expect(
      within(profile).queryByRole("button", { name: "Open chat" })
    ).not.toBeInTheDocument()
    expect(
      within(profile).queryByRole("button", { name: "New chat" })
    ).not.toBeInTheDocument()
  })

  it("omits duplicated Ditto metadata from embedded assistant identity", async () => {
    render(() => (
      <ChatContactsSidebar detailContactId="ditto:main" embeddedDetails />
    ))
    const profile = await screen.findByRole("region", {
      name: "Main Ditto details",
    })
    expect(
      profile.querySelector(".chat-contact-profile__identity p")
    ).toBeNull()
    expect(
      within(profile).getByRole("button", { name: "Configure" })
    ).toBeInTheDocument()
  })

  it("protects Main contact menus while keeping ordinary chats editable", () => {
    mocks.scopedSessions = [
      {
        ...sessions[0]!,
        id: "main:A",
        title: "Primary",
        agentId: "main",
        threadKind: "main",
      },
      {
        ...sessions[0]!,
        id: "side",
        title: "Side",
        agentId: "main",
        threadKind: "normal",
      },
      sessions[0]!,
    ]
    render(() => <ChatContactsSidebar detailContactId="ditto:main" />)
    for (const title of ["Side", "Roadmap"]) {
      expect(
        screen.getByRole("button", { name: `Chat actions for ${title}` })
      ).toHaveAttribute("data-main", "false")
    }
    expect(
      screen.getByRole("button", { name: "Chat actions for Primary" })
    ).toHaveAttribute("data-main", "true")
  })

  it("separates MCP data sessions from ordinary chats in Ditto details", () => {
    mocks.scopedSessions = [
      {
        id: "main",
        type: "chat",
        title: "Main Ditto",
        status: "active",
        pinned: false,
        agentId: "main",
        threadKind: "main",
        metadata: null,
        createdAt: "2026-08-28T12:00:00.000Z",
        updatedAt: "2026-08-28T12:00:00.000Z",
      },
      {
        id: "mcp-memory-session",
        type: "chat",
        title: "MCP memory session",
        status: "active",
        pinned: false,
        agentId: "main",
        threadKind: "mcp_session",
        metadata: null,
        createdAt: "2026-08-28T13:00:00.000Z",
        updatedAt: "2026-08-28T13:00:00.000Z",
      },
    ]

    render(() => <ChatContactsSidebar detailContactId="ditto:main" />)

    expect(screen.getByRole("button", { name: "Main chat" })).toBeVisible()
    const mcpSessions = screen.getByRole("region", { name: "MCP sessions" })
    expect(
      within(mcpSessions).getByRole("button", {
        name: /MCP memory session.*MCP session/,
      })
    ).toBeVisible()
  })

  it("keeps MCP data sessions out of the compact ordinary-chat list", () => {
    mocks.scopedSessions = [
      {
        id: "main",
        type: "chat",
        title: "Main Ditto",
        status: "active",
        pinned: false,
        agentId: "main",
        threadKind: "main",
        metadata: null,
        createdAt: "2026-08-28T12:00:00.000Z",
        updatedAt: "2026-08-28T12:00:00.000Z",
      },
      {
        id: "mcp-memory-session",
        type: "chat",
        title: "MCP memory session",
        status: "active",
        pinned: false,
        agentId: "main",
        threadKind: "mcp_session",
        metadata: null,
        createdAt: "2026-08-28T13:00:00.000Z",
        updatedAt: "2026-08-28T13:00:00.000Z",
      },
    ]

    render(() => <ChatContactsSidebar />)

    expect(
      screen.getByRole("button", { name: "Main Ditto chats" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("button", { name: "Main chat" })).toBeVisible()
    expect(screen.queryByText("MCP memory session")).toBeNull()
    expect(screen.queryByRole("region", { name: "MCP sessions" })).toBeNull()
  })

  it("keeps MCP data sessions out of flat Recents", () => {
    mocks.organize = "one-list"
    mocks.sessionRows = () => [
      ...sessions,
      {
        id: "mcp-recent-session",
        type: "chat",
        title: "MCP recent session",
        status: "active",
        pinned: false,
        agentId: "main",
        threadKind: "mcp_session",
        metadata: null,
        createdAt: "2026-08-28T13:00:00.000Z",
        updatedAt: "2026-08-28T13:00:00.000Z",
      },
    ]

    render(() => <ChatContactsSidebar />)

    expect(screen.queryByText("MCP recent session")).toBeNull()
    expect(screen.getByText("Roadmap")).toBeVisible()
  })

  it.each(["Assistant files", "Images"])(
    "ignores held Enter on the %s disclosure outside composition",
    async (name) => {
      render(() => (
        <ChatContactsSidebar detailContactId="ditto:main" embeddedDetails />
      ))
      const summary = await screen.findByText(name, { selector: "summary" })
      const held = { key: "Enter", repeat: true }
      expect(await fireEvent.keyDown(summary, held)).toBe(false)
      expect(
        await fireEvent.keyDown(summary, { ...held, isComposing: true })
      ).toBe(true)
      expect(await fireEvent.keyDown(summary, { key: "Enter" })).toBe(true)
      expect(await fireEvent.keyDown(summary, { key: " ", repeat: true })).toBe(
        true
      )
    }
  )

  it("places the context footer after assistant files and Images", async () => {
    render(() => (
      <ChatContactsSidebar
        detailContactId="ditto:main"
        embeddedDetails
        contextContent={<input aria-label="Inline context" />}
        contextFooter={
          <details>
            <summary>Memories used 2</summary>
          </details>
        }
      />
    ))
    const files = await screen.findByText("Assistant files", {
      selector: "summary",
    })
    const images = screen.getByText("Images", { selector: "summary" })
    const footer = screen.getByText("Memories used 2", { selector: "summary" })
    expect(
      files.compareDocumentPosition(images) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      images.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(footer).toBeVisible()
    expect(screen.getByLabelText("Inline context")).toBeVisible()
  })

  it("keeps context visible while lazily expanding only file and image resources", async () => {
    mocks.activeThreadId = "telegram-mom"
    render(() => (
      <ChatContactsSidebar
        detailContactId="app:telegram"
        embeddedDetails
        contextContent={<input aria-label="Inline context" />}
      />
    ))
    const context = screen.getByLabelText("Inline context")
    const summary = screen.getByText("Connection files", {
      selector: "summary",
    })
    expect(
      screen.queryByRole("searchbox", { name: "Search Telegram" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText("Other chats", { selector: "summary" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Shared brief" })
    ).not.toBeInTheDocument()
    await fireEvent.click(summary)
    flush()
    const file = await screen.findByRole("button", {
      name: "Open Shared brief",
    })
    expect(file).toHaveTextContent(/Attached · Aug 20/)
    expect(file).not.toHaveTextContent("messages/")
    expect(context).toBeVisible()
    expect(
      screen.queryByRole("button", { name: /^Mom/ })
    ).not.toBeInTheDocument()
    await fireEvent.click(summary)
    flush()
    expect(file).toBeInTheDocument()
    await fireEvent.click(summary)
    flush()
    expect(screen.getByRole("button", { name: "Open Shared brief" })).toBe(file)
    expect(screen.getByLabelText("Inline context")).toBe(context)
    await fireEvent.click(file)
    flush()
    expect(file).toHaveFocus()
    expect(mocks.viewArtifact).toHaveBeenCalledWith(
      "telegram-file",
      "telegram-agent"
    )
  })

  it("opens contact detail without navigating, then opens a real child chat", async () => {
    render(() => <ChatContactsSidebar onNavigate={mocks.onNavigate} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()

    expect(
      screen.getByRole("region", { name: "Telegram details" })
    ).toBeInTheDocument()
    expect(mocks.openThread).not.toHaveBeenCalled()
    expect(mocks.onNavigate).not.toHaveBeenCalled()

    await fireEvent.click(screen.getByRole("button", { name: /^Mom/ }))
    flush()

    expect(mocks.openThread).toHaveBeenCalledWith("telegram-mom")
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
  })

  it("offers later artifact pages instead of claiming a filtered tab is empty", async () => {
    mocks.hasArtifactNextPage = true
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()
    await fireEvent.click(screen.getByRole("tab", { name: "Images" }))
    flush()
    expect(screen.queryByText("No images yet")).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load more resources" })
    )
    flush()
    expect(mocks.fetchNextArtifactPage).toHaveBeenCalledOnce()
  })

  it("restores the contact resource tab after leaving and remounting", async () => {
    const first = render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()
    await fireEvent.click(screen.getByRole("tab", { name: "Images" }))
    flush()
    first.unmount()
    render(() => <ChatContactsSidebar />)
    expect(
      screen.getByRole("region", { name: "Telegram details" })
    ).toBeVisible()
    expect(screen.getByRole("tab", { name: "Images" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.queryByRole("tab", { name: "Links" })).toBeNull()
  })

  it.each(["user", "graph"])(
    "clears a saved contact resource after a %s change",
    async (change) => {
      const [value, setValue] = createSignal(change === "user" ? "user" : "")
      if (change === "user") mocks.uid = value
      else mocks.kgID = value
      const first = render(() => <ChatContactsSidebar />)
      await fireEvent.click(
        screen.getByRole("button", { name: "Open Telegram details" })
      )
      flush()
      await fireEvent.click(screen.getByRole("tab", { name: "Images" }))
      flush()
      setValue("other")
      flush()
      expect(
        screen.queryByRole("region", { name: "Telegram details" })
      ).toBeNull()
      setValue(change === "user" ? "user" : "")
      flush()
      first.unmount()
      render(() => <ChatContactsSidebar />)
      expect(
        screen.queryByRole("region", { name: "Telegram details" })
      ).toBeNull()
    }
  )

  it("moves focus and selection through resource tabs with the keyboard", async () => {
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()
    await fireEvent.keyDown(screen.getByRole("tab", { name: "Chats" }), {
      key: "ArrowRight",
    })
    flush()
    expect(screen.getByRole("tab", { name: "Files" })).toHaveFocus()
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await fireEvent.keyDown(screen.getByRole("tab", { name: "Files" }), {
      key: "End",
    })
    flush()
    expect(screen.getByRole("tab", { name: "Images" })).toHaveFocus()
  })

  const settingsAgent = (kind = "chat"): ChatAgent => ({
    id: "research",
    kind,
    name: "Research agent",
    mainThreadId: "research-main",
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 2,
    lastActivityAt: null,
    metadata: kind === "chat" ? {} : { source: "Claude Code" },
    connections: [],
  })

  it("retains a shared connection identity when opening its owning agent thread", async () => {
    mocks.desktop = false
    mocks.agents = [
      {
        ...settingsAgent(),
        connections: [
          AgentConnectionSchema.parse({
            id: "shared-link",
            agentId: "research",
            kind: "mcp_key",
            refId: "shared-key",
            name: "Shared tools",
            isWriteOwner: true,
            createdAt: "2026-09-15T00:00:00Z",
          }),
        ],
      },
    ]
    mocks.scopedSessions = [configuredMain()]
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", {
        name: "Open Shared tools details",
      })
    )
    flush()
    const links = within(screen.getByRole("region", { name: "Linked agents" }))
    expect(links.getAllByRole("button")).toHaveLength(1)
    expect(
      links.getByRole("button", { name: "Research agent" })
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: /^Main chat/ }))
    flush()
    expect(mocks.openThread).toHaveBeenCalledWith("research-main")
    expect(mocks.setContactContext).toHaveBeenLastCalledWith({
      contactId: "connection:mcp_key:shared-key",
      threadId: "research-main",
    })
    await fireEvent.click(screen.getByRole("button", { name: /^New chat$/ }))
    flush()
    expect(mocks.setContactContext).toHaveBeenLastCalledWith(null)
  })

  it("keeps the selected detail and focused search through filtered directory gaps, but clears on Space changes", async () => {
    const [agents, setAgents] = createSignal([settingsAgent()])
    const [kgID, setKgID] = createSignal("")
    mocks.agentRows = agents
    mocks.kgID = kgID
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Research agent details" })
    )
    flush()
    const input = screen.getByRole("searchbox", {
      name: "Search Research agent",
    }) as HTMLInputElement
    input.focus()
    await fireEvent.input(input, { target: { value: "Older chat" } })
    flush()
    setAgents([])
    flush()
    await Promise.resolve()
    expect(
      screen.getByRole("searchbox", { name: "Search Research agent" })
    ).toBe(input)
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe("Older chat")
    setAgents([{ ...settingsAgent(), threadCount: 3 }])
    flush()
    await Promise.resolve()
    expect(
      screen.getByRole("searchbox", { name: "Search Research agent" })
    ).toBe(input)
    expect(document.activeElement).toBe(input)
    setKgID("another-space")
    flush()
    await waitFor(() => expect(input.isConnected).toBe(false))
  })

  it("marks unread chats fetched only through the selected scoped lane", async () => {
    mocks.agents = [settingsAgent()]
    mocks.scopedSessions = [
      {
        ...configuredMain(),
        id: "historical-unread",
        title: "Older unread chat",
        threadKind: "normal",
      },
    ]
    mocks.unreadSessionIDs = ["historical-unread"]
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Research agent details" })
    )
    flush()
    const row = document.querySelector<HTMLElement>(
      '.chat-contact-conversations [data-chat-thread-id="historical-unread"]'
    )!
    expect(within(row).getByLabelText("Unread")).toBeInTheDocument()
  })

  const configuredMain = (): Session => ({
    id: "research-main",
    type: "chat",
    title: "Research agent",
    status: "active",
    pinned: false,
    agentId: "research",
    threadKind: "main",
    metadata: {
      thought_train_id: 91,
      allowed_tools: ["search_memories"],
      description: "Existing agent details",
    },
    createdAt: "2026-08-28T12:00:00.000Z",
    updatedAt: "2026-08-28T13:00:00.000Z",
  })

  const openResearchSettings = async () => {
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Research agent details" })
    )
    flush()
    await fireEvent.click(screen.getByRole("button", { name: "Configure" }))
    flush()
  }

  it.each(["chat", "inference_endpoint"])(
    "hydrates %s agent's canonical main configuration instead of its selected child",
    async (kind) => {
      mocks.agents = [settingsAgent(kind)]
      mocks.activeThreadId = "research-child"
      mocks.kgID = () => "app_team/owner"
      const main = configuredMain()
      main.type = kind === "chat" ? "chat" : "external"
      if (kind === "inference_endpoint")
        main.title = "inference:research-endpoint"
      mocks.scopedSessions = [
        { ...main, id: "research-child", threadKind: "normal", metadata: null },
      ]
      mocks.fetchSession.mockResolvedValue({ ok: main })
      render(() => <ChatContactsSidebar onNavigate={mocks.onNavigate} />)

      await openResearchSettings()

      await waitFor(() => expect(mocks.openModal).toHaveBeenCalledOnce())
      expect(mocks.fetchSession).toHaveBeenCalledWith(
        "/api/v3/users/user/sessions/research-main?kg=app_team%2Fowner",
        expect.anything(),
        expect.objectContaining({
          user: expect.objectContaining({ uid: "user" }),
          signal: expect.any(AbortSignal),
        })
      )
      expect(mocks.setEditingSession).toHaveBeenCalledWith({
        ...main,
        title: "Research agent",
      })
      expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(main)
      expect(mocks.openModal).toHaveBeenCalledWith("new-thread", "agent")
      expect(mocks.openSettings).not.toHaveBeenCalled()
      expect(mocks.openThread).not.toHaveBeenCalled()
      expect(mocks.onNavigate).toHaveBeenCalledOnce()
    }
  )

  it("opens verified Space Main alias configuration with its complete canonical metadata", async () => {
    const kgID = "app_design_owner"
    const id = `main:${kgID}`
    mocks.kgID = () => kgID
    const canonical = {
      ...configuredMain(),
      id,
      agentId: id,
      kgID,
      title: "Main Ditto",
    }
    mocks.fetchSession.mockResolvedValue({ ok: canonical })
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    )
    flush()
    await fireEvent.click(screen.getByRole("button", { name: "Configure" }))
    flush()
    await waitFor(() =>
      expect(mocks.setEditingSession).toHaveBeenCalledWith(canonical)
    )
    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(canonical)
    expect(mocks.fetchSession.mock.calls[0][0]).toContain(
      `/sessions/main?kg=${kgID}`
    )
    expect(mocks.openModal).toHaveBeenCalledWith("new-thread", "agent")
  })

  it.each([
    { kgID: "other-space" },
    { kgID: undefined },
    { agentId: "other-agent" },
    { threadKind: "normal" },
    { id: "main:other-space" },
  ])("rejects mismatched Space Main alias metadata %j", async (overrides) => {
    const kgID = "app_design_owner"
    const id = `main:${kgID}`
    mocks.kgID = () => kgID
    mocks.fetchSession.mockResolvedValue({
      ok: { ...configuredMain(), id, agentId: id, kgID, ...overrides },
    })
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    )
    flush()
    await fireEvent.click(screen.getByRole("button", { name: "Configure" }))
    flush()
    await waitFor(() => expect(mocks.settingsError).toHaveBeenCalledOnce())
    expect(mocks.registerThreadMetadata).not.toHaveBeenCalled()
    expect(mocks.setEditingSession).not.toHaveBeenCalled()
    expect(mocks.openModal).not.toHaveBeenCalled()
  })

  it("keeps a real Space Main single and opens its actual thread and new-chat target", async () => {
    const kgID = "app_design_owner"
    const id = `main:${kgID}`
    mocks.kgID = () => kgID
    mocks.agents = [
      {
        ...settingsAgent(),
        id,
        mainThreadId: id,
        kgId: kgID,
        name: "Design assistant",
      },
    ]
    mocks.activeThreadId = id
    render(() => <ChatContactsSidebar />)
    expect(
      screen.getAllByRole("button", { name: "Open Design assistant details" })
    ).toHaveLength(1)
    expect(
      screen.queryByRole("button", { name: "Open Main Ditto details" })
    ).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: /^Main chat/ }))
    flush()
    expect(mocks.openThread).toHaveBeenCalledWith(id)
    expect(mocks.openMainAgent).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "New chat in Design assistant" })
    )
    flush()
    expect(mocks.openNewChat).toHaveBeenCalledWith({
      agentId: id,
      agentName: "Design assistant",
    })
  })

  it("rejects a canonical Space Main configuration if its returned KG differs", async () => {
    const kgID = "app_design_owner"
    const id = `main:${kgID}`
    mocks.kgID = () => kgID
    mocks.agents = [
      {
        ...settingsAgent(),
        id,
        mainThreadId: id,
        kgId: kgID,
        name: "Design assistant",
      },
    ]
    mocks.fetchSession.mockResolvedValue({
      ok: { ...configuredMain(), id, agentId: id, kgID: "other-space" },
    })
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Design assistant details" })
    )
    flush()
    await fireEvent.click(screen.getByRole("button", { name: "Configure" }))
    flush()
    await waitFor(() => expect(mocks.settingsError).toHaveBeenCalledOnce())
    expect(mocks.openModal).not.toHaveBeenCalled()
  })

  it("opens an unmaterialized Space Main as its Main draft instead of navigating it", async () => {
    const kgID = "app_design_owner"
    mocks.kgID = () => kgID
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(screen.getByRole("button", { name: /^Main chat/ }))
    flush()
    // The coordinator opens the Main draft whose first send writes Main.
    expect(mocks.openMainAgent).toHaveBeenCalledOnce()
    expect(mocks.openNewChat).not.toHaveBeenCalled()
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it("keeps an alias Main draft selected when the directory reveals its canonical Space identity", () => {
    const kgID = "app_design_owner"
    const id = `main:${kgID}`
    mocks.kgID = () => kgID
    mocks.agents = [
      {
        ...settingsAgent(),
        id,
        mainThreadId: id,
        kgId: kgID,
        name: "Design assistant",
      },
    ]
    startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
    flush()
    render(() => <ChatContactsSidebar />)
    expect(
      screen.getByRole("button", { name: "Design assistant chats" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByRole("button", { name: "Open Design assistant details" })
    ).toHaveAttribute("aria-current", "page")
    expect(
      document.querySelectorAll("[data-chat-thread-id].is-active")
    ).toHaveLength(0)
  })

  it("hydrates personal Main settings without inventing configuration", async () => {
    const main = { ...configuredMain(), id: "main", agentId: "main" }
    mocks.fetchSession.mockResolvedValue({ ok: main })
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    )
    flush()
    await fireEvent.click(screen.getByRole("button", { name: "Configure" }))
    flush()
    await waitFor(() =>
      expect(mocks.setEditingSession).toHaveBeenCalledWith(main)
    )
    expect(mocks.fetchSession.mock.calls[0]?.[0]).toBe(
      "/api/v3/users/user/sessions/main"
    )
  })

  it.each([
    "0001-01-01T00:00:00Z",
    "1969-12-31T23:59:59Z",
    "1970-01-01T00:00:00Z",
  ])(
    "does not invent Main activity for canonical timestamp %s",
    async (timestamp) => {
      const main = {
        ...configuredMain(),
        id: "main",
        agentId: "main",
        metadata: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      mocks.scopedSessions = [main]
      mocks.fetchSession.mockResolvedValue({ ok: main })
      render(() => <ChatContactsSidebar />)
      await fireEvent.click(
        screen.getByRole("button", { name: "Open Main Ditto details" })
      )
      flush()
      await fireEvent.click(screen.getByRole("button", { name: "Configure" }))
      flush()
      await waitFor(() =>
        expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(main)
      )
      expect(
        screen.getByRole("button", {
          name: /^Main chat$/,
        })
      ).toBeInTheDocument()
      expect(mocks.setEditingSession).toHaveBeenCalledWith(main)
    }
  )

  it.each(["request failure", "child response", "wrong owner"])(
    "does not open agent settings after %s and permits retry",
    async (failure) => {
      mocks.agents = [settingsAgent()]
      const bad = configuredMain()
      if (failure === "child response") bad.threadKind = "normal"
      if (failure === "wrong owner") bad.agentId = "other-agent"
      mocks.fetchSession.mockResolvedValue(
        failure === "request failure"
          ? { err: new Error("Unavailable") }
          : { ok: bad }
      )
      render(() => <ChatContactsSidebar onNavigate={mocks.onNavigate} />)
      await openResearchSettings()
      await waitFor(() => expect(mocks.settingsError).toHaveBeenCalledOnce())
      expect(mocks.openModal).not.toHaveBeenCalled()
      expect(mocks.setEditingSession).not.toHaveBeenCalled()
      expect(mocks.registerThreadMetadata).not.toHaveBeenCalled()
      expect(mocks.onNavigate).not.toHaveBeenCalled()

      mocks.fetchSession.mockResolvedValue({ ok: configuredMain() })
      await fireEvent.click(screen.getByRole("button", { name: "Configure" }))
      flush()
      await waitFor(() => expect(mocks.openModal).toHaveBeenCalledOnce())
    }
  )

  it.each(["account", "Space", "contact", "unmount"])(
    "discards pending settings hydration after %s changes",
    async (change) => {
      const [uid, setUID] = createSignal<string | undefined>("user")
      const [kg, setKG] = createSignal<string | undefined>("")
      mocks.uid = uid
      mocks.kgID = kg
      mocks.agents = [settingsAgent()]
      let resolve!: (result: { ok: Session }) => void
      mocks.fetchSession.mockImplementation(
        () =>
          new Promise((done) => {
            resolve = done
          })
      )
      const { unmount } = render(() => (
        <ChatContactsSidebar onNavigate={mocks.onNavigate} />
      ))
      await openResearchSettings()
      expect(screen.getByRole("button", { name: "Opening…" })).toBeDisabled()
      const signal = mocks.fetchSession.mock.calls[0]?.[2].signal as AbortSignal
      if (change === "account") {
        setUID("someone-else")
        flush()
        setUID("user")
        flush()
      } else if (change === "Space") {
        setKG("app_other_owner")
        flush()
        setKG("")
        flush()
      } else if (change === "contact") {
        await fireEvent.click(
          screen.getByRole("button", { name: "Back to chat contacts" })
        )
        flush()
      } else unmount()
      resolve({ ok: configuredMain() })
      await Promise.resolve()
      expect(signal.aborted).toBe(true)
      expect(mocks.openModal).not.toHaveBeenCalled()
      expect(mocks.setEditingSession).not.toHaveBeenCalled()
      expect(mocks.registerThreadMetadata).not.toHaveBeenCalled()
      expect(mocks.settingsError).not.toHaveBeenCalled()
      expect(mocks.onNavigate).not.toHaveBeenCalled()
    }
  )

  it("does not borrow an account-global resource owner for a Space source", async () => {
    mocks.kgID = () => "writing"
    mocks.agents = []
    mocks.sessionRows = () => [{ ...sessions[1], kgID: "writing" }]
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()
    await fireEvent.click(screen.getByRole("tab", { name: "Files" }))
    flush()
    expect(screen.getByText("Files aren’t linked yet")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Shared brief" })
    ).not.toBeInTheDocument()
  })

  it("routes app settings and opens real scoped artifacts", async () => {
    render(() => <ChatContactsSidebar onNavigate={mocks.onNavigate} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()

    await fireEvent.click(screen.getByRole("button", { name: "Configure" }))
    flush()
    expect(mocks.openSettings).toHaveBeenCalledWith("apps")

    await fireEvent.click(screen.getByRole("tab", { name: "Files" }))
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Shared brief" })
    )
    flush()
    expect(mocks.viewArtifact).toHaveBeenCalledWith(
      "telegram-file",
      "telegram-agent"
    )
  })

  it("keeps explicit Recents bounded without count clutter", async () => {
    mocks.organize = "one-list"
    mocks.unreadSessionIDs = ["telegram-mom"]
    mocks.hasPinnedNextPage = true
    mocks.hasNextPage = true
    mocks.agents = [
      {
        id: "agent-old",
        kind: "chat",
        name: "Old research agent",
        mainThreadId: "agent-old-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 0,
        lastActivityAt: new Date("2026-08-20T12:00:00.000Z"),
        metadata: {},
        connections: [],
      },
    ]

    render(() => <ChatContactsSidebar />)

    expect(screen.queryByText("437 chats")).not.toBeInTheDocument()
    expect(screen.queryByText("1 unread")).not.toBeInTheDocument()
    expect(screen.queryByText("12 pinned")).not.toBeInTheDocument()
    expect(screen.queryByText("1 agent")).not.toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Load older chats" })
    )
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older pinned chats" })
    )
    flush()

    expect(mocks.fetchNextPage).toHaveBeenCalledOnce()
    expect(mocks.fetchNextPinnedPage).toHaveBeenCalledOnce()
    // Both controls stay reachable, but while recent still has pages the
    // pinned lane never self-arms: one scroll to the bottom must not spend
    // two lanes.
    expect(
      document.querySelector('[data-infinite-sentinel="pinned chats"]')
    ).toHaveAttribute("data-auto-exhausted", "true")
    expect(
      document.querySelector('[data-infinite-sentinel="chats"]')
    ).not.toHaveAttribute("data-auto-exhausted")
    // The backend pages standalone agents for search only; the default rail
    // must not promise an agent lane it cannot serve.
    expect(
      screen.queryByRole("button", { name: /Load more Dittos/ })
    ).not.toBeInTheDocument()
  })

  it("lets the pinned lane auto-load once recent is exhausted", async () => {
    mocks.organize = "one-list"
    mocks.hasPinnedNextPage = true
    mocks.hasNextPage = false

    render(() => <ChatContactsSidebar />)

    expect(
      document.querySelector('[data-infinite-sentinel="pinned chats"]')
    ).not.toHaveAttribute("data-auto-exhausted")
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older pinned chats" })
    )
    flush()
    expect(mocks.fetchNextPinnedPage).toHaveBeenCalledOnce()
    expect(mocks.fetchNextPage).not.toHaveBeenCalled()
  })

  it("gives a chat app its own server-scoped screen, not a filtered view", async () => {
    render(() => <ChatContactsSidebar />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()

    // The lane is asked for THIS provider. A screen that filtered the rows the
    // directory happens to hold could never reach a contact that was not in a
    // loaded page, which is the whole reason the scope goes to the server.
    expect(mocks.scopedProvider).toBe("telegram")
    expect(mocks.scopedRouter).toBe("")

    const search = screen.getByRole("searchbox", { name: "Search Telegram" })
    await fireEvent.input(search, { target: { value: "ancient" } })
    flush()
    expect(mocks.scopedSearch()).toBe("ancient")
  })

  it("offers one scoped chat creation action in the contact profile", async () => {
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()
    expect(
      screen.queryByRole("button", { name: /New Ditto chat with/ })
    ).toBeNull()
    expect(screen.getAllByRole("button", { name: "New chat" })).toHaveLength(1)
    await fireEvent.click(screen.getByRole("button", { name: "New chat" }))
    flush()
    expect(mocks.openNewChat).toHaveBeenCalledWith({
      agentId: "telegram-agent",
      agentName: "Telegram",
    })
  })

  it("lists the app screen's own rows behind a bounded sentinel", async () => {
    mocks.scopedSessions = [
      {
        id: "telegram-ancient",
        type: "external",
        title: "Ancient Ada",
        status: "active",
        pinned: false,
        metadata: { provider: "telegram" },
        createdAt: "2025-09-01T12:00:00.000Z",
        updatedAt: "2025-09-01T12:00:00.000Z",
      },
    ]
    mocks.scopedHasNextPage = true

    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()

    expect(
      screen.getByRole("button", { name: /^Ancient Ada/ })
    ).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older Telegram chats" })
    )
    flush()
    expect(mocks.fetchNextScopedPage).toHaveBeenCalledOnce()
  })

  it("never blanks an app screen while its own lane has not answered", async () => {
    mocks.scopedSessions = []
    mocks.scopedIsPending = true

    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()

    // The directory already knows about this chat, so a late — or failed —
    // scoped lane must not replace it with an empty screen.
    expect(screen.getByRole("button", { name: /^Mom/ })).toBeInTheDocument()
  })

  it("loads archived chats on demand and separates archived MCP sessions", async () => {
    mocks.scopedArchivedSessions = [
      {
        id: "telegram-old-sms",
        type: "external",
        title: "Old Dentist Reminder",
        status: "archived",
        pinned: false,
        metadata: { provider: "telegram" },
        createdAt: "2025-09-01T12:00:00.000Z",
        updatedAt: "2025-09-01T12:00:00.000Z",
      },
      {
        id: "telegram-archived-mcp",
        type: "chat",
        title: "MCP Sync Feed",
        status: "archived",
        pinned: false,
        threadKind: "mcp_session",
        metadata: { provider: "telegram" },
        createdAt: "2025-07-01T12:00:00.000Z",
        updatedAt: "2025-07-01T12:00:00.000Z",
      },
    ]

    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    flush()

    // Archived chats stay unloaded until the user opens the disclosure.
    expect(mocks.scopedArchivedProvider).toBe("")
    expect(screen.queryByText("Old Dentist Reminder")).toBeNull()

    const details = document.querySelector(
      "details.chat-contact-archived"
    ) as HTMLDetailsElement
    expect(details).not.toBeNull()
    details.open = true
    fireEvent(details, new Event("toggle"))
    flush()

    expect(mocks.scopedArchivedProvider).toBe("telegram")
    expect(
      screen.getByRole("button", { name: /^Old Dentist Reminder/ })
    ).toBeInTheDocument()
    const mcpSection = screen.getByRole("region", {
      name: "Archived MCP sessions",
    })
    expect(
      within(mcpSection).getByRole("button", {
        name: /MCP Sync Feed.*MCP session/,
      })
    ).toBeInTheDocument()
  })

  // Ops' main thread plus the newest `loaded` of its incidents; `threadCount`
  // is what the backend reports for the agent, main thread included.
  const withOpsAgent = (
    loaded: number,
    threadCount: number,
    run: () => void
  ): void => {
    const added: Session[] = [
      {
        id: "ops-main",
        type: "chat",
        title: "Ops agent",
        status: "active",
        pinned: true,
        metadata: null,
        agentId: "ops",
        threadKind: "main",
        createdAt: "2026-08-28T12:00:00.000Z",
        updatedAt: "2026-08-28T17:00:00.000Z",
      },
      ...Array.from({ length: 11 }, (_, index): Session => {
        const n = index + 1
        return {
          id: `ops-t${n}`,
          type: "chat",
          title: `Incident ${String(n).padStart(2, "0")}`,
          status: "active",
          pinned: false,
          metadata: null,
          agentId: "ops",
          threadKind: "normal",
          createdAt: "2026-08-28T12:00:00.000Z",
          updatedAt: `2026-08-28T${String(n).padStart(2, "0")}:00:00.000Z`,
        }
      }).slice(11 - loaded),
    ]
    sessions.push(...added)
    mocks.agents = [
      {
        id: "ops",
        kind: "chat",
        name: "Ops agent",
        mainThreadId: "ops-main",
        kgId: "",
        status: "active",
        pinned: true,
        threadCount,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      },
    ]
    try {
      run()
    } finally {
      sessions.splice(sessions.length - added.length, added.length)
    }
  }

  it("keeps an 11-thread agent collapsed by default", () => {
    withOpsAgent(11, 12, () => {
      render(() => <ChatContactsSidebar />)

      const ops = screen.getByRole("button", { name: "Ops agent chats" })
      expect(ops).toHaveAttribute("aria-expanded", "false")
      expect(ops).toHaveTextContent("12")
      expect(screen.queryByText("Incident 01")).not.toBeInTheDocument()
    })
  })

  it("collapses an 11-thread agent when only its first page of threads is loaded", async () => {
    // The first bounded recent page carries 3 of Ops' 11 threads. Judged on
    // loaded rows alone that group would open; threadCount says it is busy.
    withOpsAgent(3, 12, () => {
      render(() => <ChatContactsSidebar />)

      const ops = screen.getByRole("button", { name: "Ops agent chats" })
      expect(ops).toHaveAttribute("aria-expanded", "false")
      expect(ops).toHaveTextContent("4")
      expect(screen.queryByText("Incident 11")).not.toBeInTheDocument()

      // Toggling is judged on the same authoritative size, so one click opens.
      fireEvent.click(ops)
      flush()
      expect(ops).toHaveAttribute("aria-expanded", "true")
      expect(screen.getByText("Incident 11")).toBeInTheDocument()
    })
  })

  it("keeps inactive agents collapsed even with only a few chats", () => {
    withOpsAgent(3, 5, () => {
      render(() => <ChatContactsSidebar />)

      expect(
        screen.getByRole("button", { name: "Ops agent chats" })
      ).toHaveAttribute("aria-expanded", "false")
      expect(screen.queryByText("Incident 11")).not.toBeInTheDocument()
    })
  })

  it("does not synthesize connector or inference agents as one-list rows", async () => {
    mocks.organize = "one-list"
    const agent = (id: string, kind: string, name: string): ChatAgent => ({
      id,
      kind,
      name,
      mainThreadId: `${id}-main`,
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 3,
      lastActivityAt: new Date("2026-08-29T12:00:00.000Z"),
      metadata: {},
      connections: [],
    })
    mocks.agents = [
      agent("phantom-connector", "connector", "Phantom connector"),
      agent("phantom-endpoint", "inference_endpoint", "Phantom endpoint"),
      agent("chat-helper", "chat", "Chat helper"),
    ]

    render(() => <ChatContactsSidebar />)

    expect(screen.queryByText(/Phantom/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open External agents details" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /^Chat helper/ })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Phantom/)).not.toBeInTheDocument()
  })

  it("searches older chats through explicit Recents and registers before opening", async () => {
    mocks.organize = "one-list"
    const oldContact: Session = {
      id: "telegram-old-friend",
      type: "external",
      title: "Old friend",
      status: "active",
      pinned: false,
      metadata: {
        provider: "telegram",
        connector: "Telegram",
        logoKey: "telegram",
        contactName: "Old friend",
      },
      createdAt: "2026-06-01T12:00:00.000Z",
      updatedAt: "2026-06-02T12:00:00.000Z",
    }
    mocks.searchSessions = [oldContact]
    mocks.scopedSessions = [oldContact]
    mocks.hasSearchNextPage = true

    render(() => <ChatContactsSidebar />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
      target: { value: "old friend" },
    })
    flush()

    expect(
      screen.getByRole("button", { name: /^Old friend/ })
    ).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older search results" })
    )
    flush()
    expect(mocks.fetchNextSearchPage).toHaveBeenCalledOnce()

    await fireEvent.click(screen.getByRole("button", { name: /^Old friend/ }))
    flush()

    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(oldContact, [])
    expect(mocks.openThread).toHaveBeenCalledWith("telegram-old-friend")
  })

  it("finds standalone older agents through directory search", async () => {
    mocks.organize = "by-agent"
    mocks.scopedIsPending = true
    mocks.searchAgents = [
      {
        id: "old-agent",
        kind: "chat",
        name: "Archived historian",
        mainThreadId: "old-agent-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 0,
        lastActivityAt: new Date("2025-01-01"),
        metadata: {},
        connections: [],
      },
    ]
    render(() => <ChatContactsSidebar />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search Dittos" }), {
      target: { value: "historian" },
    })
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Archived historian details" })
    )
    flush()
    await fireEvent.click(screen.getByRole("button", { name: /^Main chat/ }))
    flush()
    expect(mocks.openThread).toHaveBeenCalledWith("old-agent-main")
    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ id: "old-agent-main" }),
      mocks.searchAgents
    )
  })

  it("exposes standalone agent metadata in one-list mode", async () => {
    mocks.organize = "one-list"
    mocks.agents = [
      {
        id: "old-agent",
        kind: "chat",
        name: "Standalone historian",
        mainThreadId: "old-agent-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 0,
        lastActivityAt: new Date("2025-01-01"),
        metadata: {},
        connections: [],
      },
    ]
    render(() => <ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: /^Standalone historian/ })
    )
    flush()
    expect(mocks.openThread).toHaveBeenCalledWith("old-agent-main")
  })

  it("renders standalone agents from sidebar metadata without their threads loaded", () => {
    mocks.agents = [
      {
        id: "agent-standalone",
        kind: "chat",
        name: "Standalone analyst",
        mainThreadId: "agent-standalone-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 0,
        lastActivityAt: new Date("2026-08-20T12:00:00.000Z"),
        metadata: {},
        connections: [],
      },
    ]

    render(() => <ChatContactsSidebar />)

    expect(
      screen.getByRole("button", { name: "Open Standalone analyst details" })
    ).toBeInTheDocument()
  })

  it("folds inference endpoints into one contact with a sectioned detail", async () => {
    const inference = (slug: string, session_ = "", harness?: string) => ({
      kind: "inference_endpoint",
      source: `inference:${slug}`,
      inference: { endpointId: `ep-${slug}`, slug, session: session_, harness },
    })
    const added: Session[] = [
      {
        id: "external:inference-work",
        type: "external",
        title: "inference:work",
        status: "active",
        pinned: false,
        metadata: inference("work"),
        createdAt: "2026-08-28T12:00:00.000Z",
        updatedAt: "2026-08-28T14:00:00.000Z",
      },
      {
        id: "external:inference-work-s1",
        type: "external",
        title: "Fix the login redirect",
        status: "active",
        pinned: false,
        metadata: inference("work", "9e9a93c3-1", "claude-code"),
        createdAt: "2026-08-28T12:00:00.000Z",
        updatedAt: "2026-08-28T15:00:00.000Z",
      },
      {
        id: "external:inference-lab",
        type: "external",
        title: "inference:lab",
        status: "active",
        pinned: false,
        metadata: inference("lab"),
        createdAt: "2026-08-28T12:00:00.000Z",
        updatedAt: "2026-08-28T13:00:00.000Z",
      },
      {
        id: "external:grok",
        type: "external",
        title: "grok",
        status: "active",
        pinned: false,
        metadata: { source: "grok" },
        createdAt: "2026-08-28T12:00:00.000Z",
        updatedAt: "2026-08-28T12:30:00.000Z",
      },
    ]
    sessions.push(...added)
    try {
      render(() => <ChatContactsSidebar />)

      // Each Router is its own row: two endpoints spend two rows. Neither is a
      // raw "inference:…" title, and there is no folded "Inference endpoints".
      expect(
        screen.queryByRole("button", { name: /inference:/ })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: /Inference endpoints/ })
      ).not.toBeInTheDocument()
      const work = screen.getByRole("button", { name: "Open work details" })
      expect(work).not.toHaveTextContent("Active")
      expect(work).not.toHaveTextContent(/\d+ sessions?/)
      expect(
        screen.getByRole("button", { name: "Open lab details" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Open grok details" })
      ).toHaveTextContent("grok")

      mocks.scopedIsPending = true
      await fireEvent.click(work)
      flush()
      // The Router detail holds that endpoint's own thread and its sessions,
      // and nothing belonging to the other Router.
      expect(
        screen.getByRole("region", { name: "work details" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("region", { name: "lab details" })
      ).not.toBeInTheDocument()

      await fireEvent.click(
        screen.getByRole("button", { name: /^Fix the login redirect/ })
      )
      flush()
      expect(mocks.openThread).toHaveBeenCalledWith(
        "external:inference-work-s1"
      )

      mocks.fetchSession.mockResolvedValue({ ok: added[0] })
      await fireEvent.click(screen.getByRole("button", { name: "Configure" }))
      flush()
      await waitFor(() =>
        expect(mocks.setEditingSession).toHaveBeenCalledWith(added[0])
      )
      expect(mocks.fetchSession.mock.calls[0]?.[0]).toBe(
        "/api/v3/users/user/sessions/external%3Ainference-work"
      )
      expect(mocks.openModal).toHaveBeenCalledWith("new-thread", "agent")
      expect(mocks.openSettings).not.toHaveBeenCalled()
    } finally {
      sessions.splice(sessions.length - added.length, added.length)
    }
  })

  it("hides Workflows in the agent details panel when agent_panel_workflows is off by default", async () => {
    mocks.agents = [
      {
        id: "agent-research",
        name: "Research Agent",
        kind: "chat",
        kgId: "",
        status: "active",
        pinned: false,
        mainThreadId: "agent-research-main",
        threadCount: 1,
        lastActivityAt: null,
        connections: [],
        metadata: {},
        createdAt: new Date("2026-12-01T10:00:00Z"),
        updatedAt: new Date("2026-12-07T10:00:00Z"),
      },
    ]

    render(() => (
      <ChatContactsSidebar
        detailContactId="agent:agent-research"
        embeddedDetails
      />
    ))

    await screen.findByText("Assistant files", { selector: "summary" })
    expect(
      screen.queryByText("Workflows", { selector: "summary" })
    ).not.toBeInTheDocument()
  })

  it("shows read-only owned workflows in the embedded agent details panel when agent_panel_workflows is enabled", async () => {
    mocks.agents = [
      {
        id: "agent-research",
        name: "Research Agent",
        kind: "chat",
        kgId: "",
        status: "active",
        pinned: false,
        mainThreadId: "agent-research-main",
        threadCount: 1,
        lastActivityAt: null,
        connections: [],
        metadata: {},
        createdAt: new Date("2026-12-01T10:00:00Z"),
        updatedAt: new Date("2026-12-07T10:00:00Z"),
      },
    ]
    mocks.recipes = [
      {
        id: "rec-owned",
        userId: "user",
        name: "Daily digest",
        description: "",
        enabled: true,
        status: "active",
        createdAt: "2026-12-01T10:00:00Z",
        updatedAt: "2026-12-07T10:00:00Z",
        steps: [],
        edges: [],
        inputSchema: [],
        lastRunAt: "2026-12-07T09:00:00Z",
        lastRunStatus: "completed",
        lastRunOutcome: "ok",
        pendingActionsCount: 0,
        issues: [],
        owner: { agentUserId: "user", agentId: "agent-research" },
      },
      {
        id: "rec-other",
        userId: "user",
        name: "Main agent routine",
        description: "",
        enabled: true,
        status: "active",
        createdAt: "2026-12-01T10:00:00Z",
        updatedAt: "2026-12-07T10:00:00Z",
        steps: [],
        edges: [],
        inputSchema: [],
        lastRunAt: null,
        lastRunStatus: null,
        lastRunOutcome: null,
        pendingActionsCount: 0,
        issues: [],
        owner: { agentUserId: "user", agentId: "main" },
      },
    ]
    mocks.automations = [
      {
        id: "auto-owned",
        userId: "user",
        kgId: "",
        name: "Daily digest",
        description: "",
        enabled: true,
        status: "active",
        triggerType: "cron",
        cronExpr: "0 9 * * *",
        timezone: "UTC",
        runAt: null,
        nextRunAt: "2026-12-08T09:00:00Z",
        lastRunAt: "2026-12-07T09:00:00Z",
        lastRunStatus: "completed",
        attention: "",
        attentionDetail: "",
        failingSince: null,
        executionMode: "recipe",
        goal: "",
        script: "",
        model: "",
        recipeId: "rec-owned",
        allowedTools: [],
        autoApproveTools: [],
        maxCostMillicents: 0,
        timeoutSeconds: 180,
        maxToolCalls: 64,
        maxTurns: 8,
        budgetMillicents: 0,
        spentMillicents: 0,
        maxRuns: 0,
        runCount: 2,
        consecutiveFailures: 0,
        disableOnFailureCount: 0,
        startAt: null,
        expiresAt: null,
        concurrencyPolicy: "skip",
        createdAt: "2026-12-01T10:00:00Z",
        updatedAt: "2026-12-07T10:00:00Z",
      },
    ]

    render(
      () => (
        <ChatContactsSidebar
          detailContactId="agent:agent-research"
          embeddedDetails
          onNavigate={mocks.onNavigate}
        />
      ),
      { features: { [FLAG_AGENT_PANEL_WORKFLOWS]: true } }
    )

    const summary = await screen.findByText("Workflows", {
      selector: "summary",
    })
    const files = screen.getByText("Assistant files", { selector: "summary" })
    const images = screen.getByText("Images", { selector: "summary" })
    expect(
      summary.compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      files.compareDocumentPosition(images) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    await fireEvent.click(summary)
    flush()

    const link = await screen.findByTestId("agent-panel-workflow-rec-owned")
    expect(link).toHaveTextContent("Daily digest")
    expect(link).toHaveTextContent("Active")
    expect(link).toHaveTextContent("Daily at 9:00 AM (UTC)")
    expect(link).toHaveTextContent("Completed")
    expect(screen.queryByText("Main agent routine")).not.toBeInTheDocument()

    await fireEvent.click(link)
    expect(mocks.openWorkflowTarget).toHaveBeenCalledWith({
      automationId: "auto-owned",
    })
    expect(mocks.onNavigate).toHaveBeenCalledTimes(1)
  })

  it.each(["account", "browser"])(
    "opens the %s-labelled Telegram DM when two contacts share a title",
    async (source) => {
      const dm = (peer: string): Session => ({
        ...sessions[1],
        id: "dm-" + peer,
        title: "Helper",
        metadata: {
          provider: "telegram",
          threadId: "user:" + peer,
          threadKind: "dm",
        },
      })
      mocks.scopedSessions = [dm("456"), dm("123")]
      const contact = telegramContact("user", dm("123"), [
        ConnectionSchema.parse({
          id: "telegram-connection",
          accountBinding: "binding",
          provider: "telegram",
          status: "active",
          capabilities: { canSend: true, sendMode: "user" },
        }),
      ])!
      const client = new QueryClient()
      if (source === "account") {
        client.setQueryData(["user", "user"], {
          preferences: { telegramAgentLabels: [contact.digest] },
        })
      } else {
        localStorage.setItem(contact.legacyKey, "1")
      }
      render(() => <ChatContactsSidebar />, { client })
      await fireEvent.click(
        screen.getByRole("button", { name: "Open Telegram details" })
      )
      flush()
      const target = await screen.findByRole("button", {
        name: /Helper.*AI agent.*123/,
      })
      expect(mocks.openThread).not.toHaveBeenCalled()
      fireEvent.click(target)
      flush()
      expect(mocks.openThread).toHaveBeenCalledWith("dm-123")
      contact.forgetLocal()
    }
  )

  it("does not show Workflows disclosure on non-agent contacts even when agent_panel_workflows is enabled", async () => {
    render(
      () => (
        <ChatContactsSidebar detailContactId="app:telegram" embeddedDetails />
      ),
      { features: { [FLAG_AGENT_PANEL_WORKFLOWS]: true } }
    )

    await screen.findByText("Connection files", { selector: "summary" })
    expect(
      screen.queryByText("Workflows", { selector: "summary" })
    ).not.toBeInTheDocument()
  })

  it("shows the Workflows tab in non-embedded agent details only when agent_panel_workflows is enabled", async () => {
    mocks.agents = [
      {
        id: "agent-research",
        name: "Research Agent",
        kind: "chat",
        kgId: "",
        status: "active",
        pinned: false,
        mainThreadId: "agent-research-main",
        threadCount: 1,
        lastActivityAt: null,
        connections: [],
        metadata: {},
        createdAt: new Date("2026-12-01T10:00:00Z"),
        updatedAt: new Date("2026-12-07T10:00:00Z"),
      },
    ]
    mocks.recipes = [
      {
        id: "rec-tab",
        userId: "user",
        name: "Weekly brief",
        description: "",
        enabled: true,
        status: "active",
        createdAt: "2026-12-01T10:00:00Z",
        updatedAt: "2026-12-07T10:00:00Z",
        steps: [],
        edges: [],
        inputSchema: [],
        lastRunAt: null,
        lastRunStatus: null,
        lastRunOutcome: null,
        pendingActionsCount: 0,
        issues: [],
        owner: { agentUserId: "user", agentId: "agent-research" },
      },
    ]

    render(
      () => <ChatContactsSidebar detailContactId="agent:agent-research" />,
      { features: { [FLAG_AGENT_PANEL_WORKFLOWS]: true } }
    )

    const tab = await screen.findByRole("tab", { name: "Workflows" })
    await fireEvent.click(tab)
    flush()

    const link = await screen.findByTestId("agent-panel-workflow-rec-tab")
    expect(link).toHaveTextContent("Weekly brief")
    expect(link).toHaveTextContent("Runs on demand")
    expect(link).toHaveTextContent("Not run yet")
  })

  it("preserves a restored workflows tab while feature flags and contact lookup are still pending, and resets once resolved ineligible", async () => {
    const [agentRows, setAgentRows] = createSignal<ChatAgent[]>([])
    mocks.agentRows = agentRows
    mocks.recipes = [
      {
        id: "rec-restored",
        userId: "user",
        name: "Restored brief",
        description: "",
        enabled: true,
        status: "active",
        createdAt: "2026-12-01T10:00:00Z",
        updatedAt: "2026-12-07T10:00:00Z",
        steps: [],
        edges: [],
        inputSchema: [],
        lastRunAt: null,
        lastRunStatus: null,
        lastRunOutcome: null,
        pendingActionsCount: 0,
        issues: [],
        owner: { agentUserId: "user", agentId: "agent-research" },
      },
    ]
    saveContactNavigation(
      mobileChatNavigationScope("user", ""),
      "agent:agent-research",
      "workflows"
    )

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(() => <ChatContactsSidebar />, { client })
    flush()

    // Contact resolves first while features are still pending: tablist stays valid
    // and fail-closed (Chats selected and focusable, Workflows hidden).
    setAgentRows([
      {
        id: "agent-research",
        name: "Research Agent",
        kind: "chat",
        kgId: "",
        status: "active",
        pinned: false,
        mainThreadId: "agent-research-main",
        threadCount: 1,
        lastActivityAt: null,
        connections: [],
        metadata: {},
        createdAt: new Date("2026-12-01T10:00:00Z"),
        updatedAt: new Date("2026-12-07T10:00:00Z"),
      },
    ])
    flush()

    const chatsWhileWaiting = await screen.findByRole("tab", { name: "Chats" })
    expect(chatsWhileWaiting).toHaveAttribute("aria-selected", "true")
    expect(chatsWhileWaiting).toHaveAttribute("tabindex", "0")
    expect(
      screen.queryByRole("tab", { name: "Workflows" })
    ).not.toBeInTheDocument()
    const waitingPanel = screen.getByRole("tabpanel")
    expect(waitingPanel).toHaveAttribute(
      "aria-labelledby",
      chatsWhileWaiting.id
    )

    // Once features resolve with the flag enabled, the restored Workflows tab activates.
    client.setQueryData(featuresQueryKey("user"), {
      features: { [FLAG_AGENT_PANEL_WORKFLOWS]: true },
    })
    flush()

    const workflowsTab = await screen.findByRole("tab", { name: "Workflows" })
    expect(workflowsTab).toHaveAttribute("aria-selected", "true")
    expect(workflowsTab).toHaveAttribute("tabindex", "0")
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      workflowsTab.id
    )
    expect(
      await screen.findByTestId("agent-panel-workflow-rec-restored")
    ).toHaveTextContent("Restored brief")

    // Once resolved with the flag disabled, the tab falls back to Chats.
    client.setQueryData(featuresQueryKey("user"), {
      features: { example_flag: true },
    })
    flush()
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Chats" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
    )
    expect(
      screen.queryByRole("tab", { name: "Workflows" })
    ).not.toBeInTheDocument()
  })

  it("resets a restored workflows tab immediately for a non-agent contact while feature flags are still pending", async () => {
    saveContactNavigation(
      mobileChatNavigationScope("user", ""),
      "app:telegram",
      "workflows"
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(() => <ChatContactsSidebar />, { client })
    flush()

    const chatsTab = await screen.findByRole("tab", { name: "Chats" })
    expect(chatsTab).toHaveAttribute("aria-selected", "true")
    expect(chatsTab).toHaveAttribute("tabindex", "0")
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      chatsTab.id
    )
    expect(screen.getByRole("button", { name: /^Mom/ })).toBeInTheDocument()

    // Even after features resolve with the flag enabled, non-agent contacts keep Chats.
    client.setQueryData(featuresQueryKey("user"), {
      features: { [FLAG_AGENT_PANEL_WORKFLOWS]: true },
    })
    flush()
    expect(screen.getByRole("tab", { name: "Chats" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(
      screen.queryByRole("tab", { name: "Workflows" })
    ).not.toBeInTheDocument()
  })

  it("resets the workflows tab when the selected contact is explicitly cleared", async () => {
    mocks.agents = [
      {
        id: "agent-research",
        name: "Research Agent",
        kind: "chat",
        kgId: "",
        status: "active",
        pinned: false,
        mainThreadId: "agent-research-main",
        threadCount: 1,
        lastActivityAt: null,
        connections: [],
        metadata: {},
        createdAt: new Date("2026-12-01T10:00:00Z"),
        updatedAt: new Date("2026-12-07T10:00:00Z"),
      },
    ]
    const [detailContactId, setDetailContactId] = createSignal<
      string | undefined
    >("agent:agent-research")

    render(() => <ChatContactsSidebar detailContactId={detailContactId()} />, {
      features: { [FLAG_AGENT_PANEL_WORKFLOWS]: true },
    })

    const workflowsTab = await screen.findByRole("tab", { name: "Workflows" })
    await fireEvent.click(workflowsTab)
    flush()
    expect(workflowsTab).toHaveAttribute("aria-selected", "true")

    // Explicitly clearing selection (Back button) resets selectedTab to Chats.
    await fireEvent.click(
      screen.getByRole("button", { name: "Back to chat contacts" })
    )
    flush()

    // Opening another eligible agent via detailContactId starts on Chats, not stale Workflows.
    setDetailContactId("ditto:main")
    flush()
    const chatsTab = await screen.findByRole("tab", { name: "Chats" })
    expect(chatsTab).toHaveAttribute("aria-selected", "true")
    expect(screen.getByRole("tab", { name: "Workflows" })).toHaveAttribute(
      "aria-selected",
      "false"
    )
  })
})
