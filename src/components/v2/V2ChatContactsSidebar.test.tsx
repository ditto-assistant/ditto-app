import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import V2ChatContactsSidebar from "./V2ChatContactsSidebar"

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
  activeThreadId: null as string | null,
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
  openNewChat: vi.fn(),
  startNewAgentThread: vi.fn(),
  onNavigate: vi.fn(),
  openContactDetails: vi.fn(),
  setContactContext: vi.fn(),
  viewArtifact: vi.fn(),
  streamingSessionIDs: [] as string[],
  unreadSessionIDs: [] as string[],
  agents: undefined as ChatAgent[] | undefined,
  organize: "by-agent" as "by-agent" | "one-list",
  sort: "updated" as "priority" | "updated" | "manual",
  manualOrders: {} as Record<string, string[]>,
  moveInManualOrder: vi.fn(),
  folderPrefs: {} as Record<string, boolean>,
  // The per-app / per-Router scoped lane. Stubbed so a contact screen can be
  // driven without an AuthProvider or a live query client; the SCOPE the panel
  // asks for is recorded, because that is the contract under test.
  scopedSessions: [] as Session[],
  scopedRevision: (() => 0) as () => number,
  scopedHasNextPage: false,
  scopedIsPending: false,
  fetchNextScopedPage: vi.fn(),
  scopedProvider: "",
  scopedRouter: "",
  scopedSearch: (() => "") as () => string,
  // The per-agent thread lane (GET /api/v5/chat-agents/{id}/threads). The
  // AGENT it is asked for is recorded, because that is the contract under test.
  agentThreads: [] as Session[],
  agentThreadsAgentId: "",
  agentThreadsCapped: false,
}))

// The real hooks own merge/search behavior and have query-level coverage.
// These component stubs retain that contract without authentication setup.
function scopedRows(
  server: readonly Session[],
  fallback: readonly Session[],
  search: string
): Session[] {
  const rows = new Map(fallback.map((session) => [session.id, session]))
  for (const session of server) rows.set(session.id, session)
  return [...rows.values()].filter(
    (session) =>
      session.status === "active" &&
      session.title.toLowerCase().includes(search.trim().toLowerCase())
  )
}

vi.mock("@/components/v2/V2ShellNavigationContext", () => ({
  useV2ShellNavigation: () => ({
    openContactDetails: mocks.openContactDetails,
    setContactContext: mocks.setContactContext,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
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
    sidebarAgents: () => mocks.agents ?? [],
    sidebarCounts: () => ({
      total: 437,
      pinnedTotal: 12,
      unreadTotal: mocks.unreadSessionIDs.length,
      unreadMessages: mocks.unreadSessionIDs.length,
      agentsTotal: mocks.agents?.length ?? 0,
      providers: [],
    }),
    sessions: () => sessions,
  }),
  useThreadSearch: (query: () => string) => ({
    sessions: () => (query().trim() ? mocks.searchSessions : []),
    agents: () => (query().trim() ? mocks.searchAgents : []),
    isFetching: () => false,
    hasNextPage: () => mocks.hasSearchNextPage,
    fetchNextPage: mocks.fetchNextSearchPage,
  }),
}))

vi.mock("@/hooks/useV2ChatsSidebarPrefs", () => ({
  useV2ChatsSidebarPrefs: () => ({
    organize: () => mocks.organize,
    sort: () => mocks.sort,
    deviceOnly: () => false,
    setOrganize: vi.fn(),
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
  isConnectorFolderOpen: (
    prefs: Record<string, boolean>,
    key: string,
    size: number
  ) => prefs[key] ?? size <= 8,
}))

vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    isThreadStreaming: (id: string) => mocks.streamingSessionIDs.includes(id),
  }),
}))

vi.mock("@/hooks/useV2AgentScopedThreads", () => ({
  useV2AgentScopedThreads: (options: {
    agentId: () => string
    search: () => string
    fallbackSessions: () => readonly Session[]
  }) => {
    mocks.agentThreadsAgentId = options.agentId()
    return {
      sessions: () =>
        scopedRows(
          mocks.agentThreads,
          options.fallbackSessions(),
          options.search()
        ),
      isPending: () => false,
      isFetching: () => false,
      isError: () => false,
      isCapped: () => mocks.agentThreadsCapped,
    }
  },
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
    data: {
      connections: [
        {
          id: "telegram-connection",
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

vi.mock("@/hooks/useV2ProviderScopedThreads", () => ({
  useV2ProviderScopedThreads: (options: {
    provider: () => string
    router?: () => string
    search: () => string
    fallbackSessions: () => readonly Session[]
  }) => {
    mocks.scopedProvider = options.provider()
    mocks.scopedRouter = options.router?.() ?? ""
    // Keep the accessor, not a snapshot: the test types into the box after
    // render and then asserts what the lane would have been asked for.
    mocks.scopedSearch = options.search
    return {
      sessions: () => {
        mocks.scopedRevision()
        return scopedRows(
          mocks.scopedSessions,
          options.fallbackSessions(),
          options.search()
        )
      },
      isPending: () => mocks.scopedIsPending,
      isFetching: () => false,
      isError: () => false,
      hasNextPage: () => mocks.scopedHasNextPage,
      fetchNextPage: mocks.fetchNextScopedPage,
      isSearchPending: () => false,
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
    data: {
      pages: [
        {
          items: [
            {
              id: "telegram-file",
              agentId: "telegram-agent",
              title: "Shared brief",
              path: "brief.md",
              artifactType: "markdown",
              fileType: "markdown",
              contentType: "text/markdown",
            },
            {
              id: "telegram-bookmark",
              agentId: "telegram-agent",
              title: "Project reference",
              path: "reference.url",
              artifactType: "bookmark",
              fileType: "bookmark",
              contentType: "text/uri-list",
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

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: "newThread" },
  useModal: () => ({ createOpenHandler: () => () => {} }),
}))

vi.mock("@/hooks/usePendingAgentThread", () => ({
  startNewAgentThread: mocks.startNewAgentThread,
}))

describe("V2ChatContactsSidebar", () => {
  beforeEach(() => {
    sessions.splice(2)
    mocks.activeThreadId = null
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
    mocks.openContactDetails.mockReset()
    mocks.setContactContext.mockReset()
    mocks.openMainAgent.mockReset()
    mocks.openThread.mockReset()
    mocks.openSettings.mockReset()
    mocks.openNewChat.mockReset()
    mocks.startNewAgentThread.mockReset()
    mocks.onNavigate.mockReset()
    mocks.viewArtifact.mockReset()
    mocks.streamingSessionIDs = []
    mocks.unreadSessionIDs = []
    mocks.agents = undefined
    mocks.organize = "by-agent"
    mocks.sort = "updated"
    mocks.manualOrders = {}
    mocks.moveInManualOrder.mockReset()
    mocks.folderPrefs = {}
    mocks.scopedSessions = []
    mocks.scopedRevision = () => 0
    mocks.scopedHasNextPage = false
    mocks.scopedIsPending = false
    mocks.fetchNextScopedPage.mockReset()
    mocks.scopedProvider = ""
    mocks.scopedRouter = ""
    mocks.scopedSearch = () => ""
    mocks.agentThreads = []
    mocks.agentThreadsAgentId = ""
    mocks.agentThreadsCapped = false
  })

  it("opens a mobile contact as a full chat without a desktop detail panel", async () => {
    render(() => (
      <V2ChatContactsSidebar desktop={false} onNavigate={mocks.onNavigate} />
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))
    expect(mocks.openThread).toHaveBeenCalledWith("telegram-mom")
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
    expect(
      screen.queryByRole("region", { name: "Telegram details" })
    ).toBeNull()
  })

  it("lets the mobile contact sheet close and start a scoped new thread", async () => {
    const close = vi.fn()
    render(() => (
      <V2ChatContactsSidebar
        detailContactId="ditto:main"
        onCloseDetails={close}
        onNavigate={mocks.onNavigate}
      />
    ))
    expect(screen.getByRole("tab", { name: "Threads" })).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "New thread" }))
    expect(mocks.startNewAgentThread).toHaveBeenCalledWith({
      agentId: "main",
      agentName: "Main Ditto",
    })
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
    await fireEvent.click(
      screen.getByRole("button", { name: "Close contact details" })
    )
    expect(close).toHaveBeenCalledOnce()
  })

  it("marks the contact and the chat whose reply is streaming", async () => {
    mocks.streamingSessionIDs = ["telegram-mom"]

    render(() => <V2ChatContactsSidebar desktop />)

    const telegram = screen.getByRole("button", {
      name: "Open Telegram",
    })
    expect(telegram).toHaveClass("is-streaming")
    expect(telegram).toHaveTextContent("Streaming")
    expect(telegram.querySelector(".v2-streaming-dot")).not.toBeNull()
    expect(
      screen.getByRole("button", { name: "Open Main Ditto" })
    ).not.toHaveClass("is-streaming")

    await fireEvent.click(telegram)

    const mom = screen.getByRole("button", { name: /^Mom,/ })
    expect(mom).toHaveClass("is-streaming")
    expect(mom).toHaveTextContent("Streaming")
  })

  it("lights up Main Ditto while its own thread is streaming", () => {
    mocks.streamingSessionIDs = ["main"]

    render(() => <V2ChatContactsSidebar desktop />)

    expect(screen.getByRole("button", { name: "Open Main Ditto" })).toHaveClass(
      "is-streaming"
    )
  })

  it("shows identities at the root and their own threads one level down", () => {
    render(() => <V2ChatContactsSidebar desktop />)

    expect(
      screen.getByRole("button", { name: "Open Main Ditto" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Telegram" })
    ).toBeInTheDocument()
    // Main Ditto's own thread nests under it; a connector's chats stay folded
    // in that contact's detail.
    const threads = screen.getByRole("button", { name: "Main Ditto threads" })
    expect(threads).toHaveAttribute("aria-expanded", "true")
    const list = document.getElementById(threads.getAttribute("aria-controls")!)
    expect(list).toContainElement(screen.getByText("Roadmap"))
    expect(screen.getByText("Mom")).toBeInTheDocument()
  })

  it("collapses a group and remembers the choice", async () => {
    render(() => <V2ChatContactsSidebar desktop />)

    const toggle = screen.getByRole("button", { name: "Main Ditto threads" })
    await fireEvent.click(toggle)

    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("Roadmap")).not.toBeInTheDocument()
    expect(mocks.folderPrefs["agent:main"]).toBe(false)
  })

  it("gives an API-known agent its own root row holding its threads", () => {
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

    render(() => <V2ChatContactsSidebar desktop />)

    expect(
      screen.getByRole("button", { name: "Open subnet" })
    ).toBeInTheDocument()
    const list = document.getElementById(
      screen
        .getByRole("button", { name: "subnet threads" })
        .getAttribute("aria-controls")!
    )
    expect(list).toContainElement(screen.getByText("Second pass"))
    // The agent's main thread IS the row, so it is not repeated underneath.
    expect(within(list!).getByText("subnet")).toBeInTheDocument()

    sessions.splice(-2, 2)
  })

  it("drops every expander in one-list mode", () => {
    mocks.organize = "one-list"

    render(() => <V2ChatContactsSidebar desktop />)

    expect(
      screen.queryByRole("button", { name: "Main Ditto threads" })
    ).toBeNull()
    expect(screen.getByText("Roadmap")).toBeInTheDocument()
  })

  it("shows deduplicated agent threads with source labels in one-list mode", async () => {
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
      render(() => <V2ChatContactsSidebar desktop />)

      expect(
        screen.queryByRole("button", { name: "Open Fitness" })
      ).not.toBeInTheDocument()

      const thread = screen.getByRole("button", { name: /^Fitness/ })
      expect(thread).toHaveTextContent("Fitness · Main thread")
      await fireEvent.click(thread)
      expect(mocks.openThread).toHaveBeenCalledWith("fitness-main")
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
      render(() => <V2ChatContactsSidebar desktop />)

      const slackRows = screen.getAllByRole("button", {
        name: "Open Slack",
      })
      expect(slackRows).toHaveLength(1)
      // Counts are gone from the row: the second line is activity, and the
      // unread dot is the row's live signal.
      expect(slackRows[0]).not.toHaveTextContent("chats")

      await fireEvent.click(slackRows[0])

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

  it("opens the main conversation alongside desktop contact details", async () => {
    render(() => (
      <V2ChatContactsSidebar desktop onNavigate={mocks.onNavigate} />
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))

    expect(
      screen.getByRole("region", { name: "Telegram details" })
    ).toBeInTheDocument()
    expect(mocks.openThread).toHaveBeenCalledWith("telegram-mom")
    mocks.onNavigate.mockClear()

    await fireEvent.click(screen.getByRole("button", { name: /^Mom,/ }))

    expect(mocks.openThread).toHaveBeenCalledWith("telegram-mom")
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
  })

  it("offers later artifact pages instead of claiming a filtered tab is empty", async () => {
    mocks.hasArtifactNextPage = true
    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))
    await fireEvent.click(screen.getByRole("tab", { name: "Images" }))
    expect(screen.queryByText("No images yet")).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load more resources" })
    )
    expect(mocks.fetchNextArtifactPage).toHaveBeenCalledOnce()
  })

  it("moves focus and selection through resource tabs with the keyboard", async () => {
    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))
    await fireEvent.keyDown(screen.getByRole("tab", { name: "Threads" }), {
      key: "ArrowRight",
    })
    expect(screen.getByRole("tab", { name: "Files" })).toHaveFocus()
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await fireEvent.keyDown(screen.getByRole("tab", { name: "Files" }), {
      key: "End",
    })
    expect(screen.getByRole("tab", { name: "Images" })).toHaveFocus()
  })

  it("routes app settings and opens real scoped artifacts", async () => {
    render(() => (
      <V2ChatContactsSidebar desktop onNavigate={mocks.onNavigate} />
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))

    await fireEvent.click(screen.getByRole("button", { name: "Customize" }))
    expect(mocks.openSettings).toHaveBeenCalledWith("apps")

    await fireEvent.click(screen.getByRole("tab", { name: "Files" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Shared brief" })
    )
    expect(mocks.viewArtifact).toHaveBeenCalledWith(
      "telegram-file",
      "telegram-agent"
    )
  })

  it("opens an agent's real main thread from the drill-in", async () => {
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
    // The main thread is NOT in the loaded lanes: the feed fetches by id.
    sessions.push({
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
    })

    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.click(screen.getByRole("button", { name: "Open subnet" }))
    await fireEvent.click(screen.getByRole("button", { name: "Main Thread" }))

    expect(mocks.openThread).toHaveBeenCalledWith("subnet-main")
    expect(mocks.openMainAgent).not.toHaveBeenCalled()
  })

  it("opens Main Ditto's main stream from the drill-in", async () => {
    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Main Ditto" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Main Thread" }))

    // Main Ditto's main thread is the fixed "main" stream, not a row.
    expect(mocks.openMainAgent).toHaveBeenCalledTimes(2)
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it("lists an agent's server threads beyond the loaded page in the drill-in", async () => {
    mocks.agentThreadsCapped = true
    mocks.unreadSessionIDs = ["ops-ancient"]
    mocks.agents = [
      {
        id: "ops",
        kind: "chat",
        name: "Ops agent",
        mainThreadId: "ops-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 40,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      },
    ]
    // Threads the sidebar lanes never loaded (page 2+ of a busy agent).
    mocks.agentThreads = [
      {
        id: "ops-ancient",
        type: "chat",
        title: "Ancient ops thread",
        status: "active",
        pinned: false,
        metadata: null,
        agentId: "ops",
        createdAt: "2026-01-01T12:00:00.000Z",
        updatedAt: "2026-01-01T12:00:00.000Z",
      },
    ]

    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Ops agent" })
    )

    expect(mocks.agentThreadsAgentId).toBe("ops")
    const fetchedRow = screen.getByRole("button", {
      name: /^Ancient ops thread/,
    })
    expect(
      fetchedRow.querySelector(".v2-chat-contact-row__unread")
    ).not.toBeNull()
    expect(screen.getByText(/latest 200 threads/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /New Ditto chat/ })).toBeNull()
    expect(mocks.openThread).toHaveBeenCalledWith("ops-main")
    mocks.openThread.mockClear()
    mocks.registerThreadMetadata.mockClear()
    await fireEvent.click(fetchedRow)
    expect(mocks.registerThreadMetadata).toHaveBeenCalledExactlyOnceWith(
      mocks.agentThreads[0],
      mocks.agents
    )
    expect(mocks.openThread).toHaveBeenCalledWith("ops-ancient")
    expect(
      mocks.registerThreadMetadata.mock.invocationCallOrder[0]
    ).toBeLessThan(mocks.openThread.mock.invocationCallOrder[0])
  })

  it("includes the real Main thread in the Main Ditto unread indicator", async () => {
    sessions.push({
      ...sessions[0],
      id: "main",
      title: "Main thread",
      threadKind: "main",
      agentId: "main",
    })
    mocks.unreadSessionIDs = ["main"]
    try {
      render(() => <V2ChatContactsSidebar desktop />)
      const main = screen.getByRole("button", {
        name: "Open Main Ditto",
      })
      expect(main.querySelector(".v2-chat-contact-row__unread")).not.toBeNull()
      await fireEvent.click(main)
      expect(mocks.openMainAgent).toHaveBeenCalledOnce()
      mocks.openMainAgent.mockClear()
      expect(mocks.scopedProvider).toBe("ditto")
      const mainThread = screen.getByRole("button", {
        name: /^Main thread/,
      })
      expect(mainThread).toHaveClass("is-active")
      expect(
        mainThread.querySelector(".v2-chat-contact-row__unread")
      ).not.toBeNull()
      await fireEvent.click(mainThread)
      expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(
        sessions.at(-1),
        []
      )
      expect(mocks.openMainAgent).toHaveBeenCalledOnce()
      await fireEvent.click(screen.getByRole("button", { name: "Main Thread" }))
      expect(mocks.openMainAgent).toHaveBeenCalledTimes(2)
      expect(mocks.openThread).not.toHaveBeenCalled()
    } finally {
      sessions.pop()
    }
  })

  it("drops the count chips, marks unread rows, and keeps bounded overflow controls", async () => {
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

    render(() => <V2ChatContactsSidebar desktop />)

    // Chat counts read like a developer debugging the rail: gone. The unread
    // dot on the row carrying an unread chat is the signal that replaced them.
    expect(screen.queryByText("437 chats")).not.toBeInTheDocument()
    expect(screen.queryByText("1 unread")).not.toBeInTheDocument()
    expect(screen.queryByText("12 pinned")).not.toBeInTheDocument()
    expect(screen.queryByText("1 agent")).not.toBeInTheDocument()
    const telegram = screen.getByRole("button", {
      name: "Open Telegram",
    })
    expect(
      telegram.querySelector(".v2-chat-contact-row__unread")
    ).not.toBeNull()
    const roadmap = screen.getByRole("button", {
      name: "Open Main Ditto",
    })
    expect(roadmap.querySelector(".v2-chat-contact-row__unread")).toBeNull()

    await fireEvent.click(
      screen.getByRole("button", { name: "Load older chats" })
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older pinned chats" })
    )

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
      screen.queryByRole("button", { name: /Load more agents/ })
    ).not.toBeInTheDocument()
  })

  it("lets the pinned lane auto-load once recent is exhausted", async () => {
    mocks.hasPinnedNextPage = true
    mocks.hasNextPage = false

    render(() => <V2ChatContactsSidebar desktop />)

    expect(
      document.querySelector('[data-infinite-sentinel="pinned chats"]')
    ).not.toHaveAttribute("data-auto-exhausted")
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older pinned chats" })
    )
    expect(mocks.fetchNextPinnedPage).toHaveBeenCalledOnce()
    expect(mocks.fetchNextPage).not.toHaveBeenCalled()
  })

  it("gives a chat app its own server-scoped screen, not a filtered view", async () => {
    render(() => <V2ChatContactsSidebar desktop />)

    await fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))

    // The lane is asked for THIS provider. A screen that filtered the rows the
    // directory happens to hold could never reach a contact that was not in a
    // loaded page, which is the whole reason the scope goes to the server.
    expect(mocks.scopedProvider).toBe("telegram")
    expect(mocks.scopedRouter).toBe("")

    const search = screen.getByRole("searchbox", { name: "Search Telegram" })
    await fireEvent.input(search, { target: { value: "ancient" } })
    expect(mocks.scopedSearch()).toBe("ancient")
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

    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))

    expect(
      screen.getByRole("button", { name: /^Ancient Ada/ })
    ).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older Telegram chats" })
    )
    expect(mocks.fetchNextScopedPage).toHaveBeenCalledOnce()
  })

  it("never blanks an app screen while its own lane has not answered", async () => {
    mocks.scopedSessions = []
    mocks.scopedIsPending = true

    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))

    // The directory already knows about this chat, so a late — or failed —
    // scoped lane must not replace it with an empty screen.
    expect(screen.getByRole("button", { name: /^Mom/ })).toBeInTheDocument()
  })

  it("preserves a loaded pinned row and focus when fresh server metadata arrives", async () => {
    const [revision, setRevision] = createSignal(0)
    mocks.scopedRevision = revision
    const pinned: Session = {
      ...sessions[1],
      id: "telegram-old-pin",
      title: "Old pinned friend",
      pinned: true,
    }
    sessions.push(pinned)
    try {
      render(() => <V2ChatContactsSidebar desktop />)
      await fireEvent.click(
        screen.getByRole("button", { name: "Open Telegram" })
      )
      const mom = screen.getByRole("button", { name: /^Mom/ })
      mom.focus()
      const updated: Session = {
        ...sessions[1],
        title: "Mom updated",
        metadata: { ...sessions[1].metadata, contactName: "Updated contact" },
      }
      const fetched: Session = {
        ...sessions[1],
        id: "telegram-server-only",
        title: "Server only friend",
      }
      mocks.scopedSessions = [updated, fetched]
      setRevision(1)
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /^Mom updated/ })).toBe(mom)
      )
      expect(document.activeElement).toBe(mom)
      expect(
        screen.getByRole("button", { name: /^Old pinned friend/ })
      ).toBeInTheDocument()
      expect(screen.getAllByRole("button", { name: /^Mom/ })).toHaveLength(1)
      mocks.registerThreadMetadata.mockClear()
      mocks.openThread.mockClear()
      await fireEvent.click(mom)
      expect(mocks.registerThreadMetadata).toHaveBeenCalledExactlyOnceWith(
        updated,
        []
      )
      expect(
        mocks.registerThreadMetadata.mock.invocationCallOrder[0]
      ).toBeLessThan(mocks.openThread.mock.invocationCallOrder[0])
      mocks.registerThreadMetadata.mockClear()
      await fireEvent.click(
        screen.getByRole("button", { name: /^Server only friend/ })
      )
      expect(mocks.registerThreadMetadata).toHaveBeenCalledExactlyOnceWith(
        fetched,
        []
      )
      expect(mocks.openThread).toHaveBeenLastCalledWith("telegram-server-only")
    } finally {
      sessions.pop()
    }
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
      render(() => <V2ChatContactsSidebar desktop />)

      const ops = screen.getByRole("button", { name: "Ops agent threads" })
      expect(ops).toHaveAttribute("aria-expanded", "false")
      expect(ops).toHaveTextContent("")
      expect(screen.queryByText("Incident 01")).not.toBeInTheDocument()
    })
  })

  it("collapses an 11-thread agent when only its first page of threads is loaded", async () => {
    // The first bounded recent page carries 3 of Ops' 11 threads. Judged on
    // loaded rows alone that group would open; threadCount says it is busy.
    withOpsAgent(3, 12, () => {
      render(() => <V2ChatContactsSidebar desktop />)

      const ops = screen.getByRole("button", { name: "Ops agent threads" })
      expect(ops).toHaveAttribute("aria-expanded", "false")
      expect(ops).toHaveTextContent("")
      expect(screen.queryByText("Incident 11")).not.toBeInTheDocument()

      // Toggling is judged on the same authoritative size, so one click opens.
      fireEvent.click(ops)
      expect(ops).toHaveAttribute("aria-expanded", "true")
      expect(screen.getByText("Incident 11")).toBeInTheDocument()
    })
  })

  it("uses the authoritative Main count before the remaining threads load", () => {
    mocks.agents = [
      {
        id: "main",
        kind: "chat",
        name: "Main",
        mainThreadId: "main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 37,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      },
    ]
    render(() => <V2ChatContactsSidebar desktop />)
    const toggle = screen.getByRole("button", { name: "Main Ditto threads" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
  })

  it("keeps a small agent with a partial page expanded", () => {
    withOpsAgent(3, 5, () => {
      render(() => <V2ChatContactsSidebar desktop />)

      expect(
        screen.getByRole("button", { name: "Ops agent threads" })
      ).toHaveAttribute("aria-expanded", "true")
      expect(screen.getByText("Incident 11")).toBeInTheDocument()
    })
  })

  it("searches older contacts through server metadata and registers before opening", async () => {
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
    mocks.hasSearchNextPage = true

    render(() => <V2ChatContactsSidebar desktop />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
      target: { value: "old friend" },
    })

    expect(
      screen.getByRole("button", { name: "Open Telegram" })
    ).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older search results" })
    )
    expect(mocks.fetchNextSearchPage).toHaveBeenCalledOnce()

    await fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))
    await fireEvent.click(screen.getByRole("button", { name: /^Old friend/ }))

    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(oldContact, [])
    expect(mocks.openThread).toHaveBeenCalledWith("telegram-old-friend")
  })

  it("finds standalone agent search results even in one-list mode", async () => {
    mocks.organize = "one-list"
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
    render(() => <V2ChatContactsSidebar desktop />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
      target: { value: "historian" },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: /Main thread.*Archived historian/ })
    )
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
    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.click(
      screen.getByRole("button", { name: /Main thread.*Standalone historian/ })
    )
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

    render(() => <V2ChatContactsSidebar desktop />)

    expect(
      screen.getByRole("button", { name: "Open Standalone analyst" })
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
      render(() => <V2ChatContactsSidebar desktop />)

      // Each Router is its own row: two endpoints spend two rows. Neither is a
      // raw "inference:…" title, and there is no folded "Inference endpoints".

      expect(
        screen.queryByRole("button", { name: /Inference endpoints/ })
      ).not.toBeInTheDocument()
      const work = screen.getByRole("button", { name: "Open work" })
      expect(work).not.toHaveTextContent("session")
      expect(
        screen.getByRole("button", { name: "Open lab" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Open External agents" })
      ).not.toBeInTheDocument()

      await fireEvent.click(work)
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
      expect(mocks.openThread).toHaveBeenCalledWith(
        "external:inference-work-s1"
      )

      await fireEvent.click(screen.getByRole("button", { name: "Customize" }))
      expect(mocks.openSettings).toHaveBeenCalledWith("agents")
    } finally {
      sessions.splice(sessions.length - added.length, added.length)
    }
  })
  it("opens saved links in the verified agent scope", async () => {
    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))
    await fireEvent.click(screen.getByRole("tab", { name: "Links" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Project reference" })
    )
    expect(mocks.viewArtifact).toHaveBeenCalledWith(
      "telegram-bookmark",
      "telegram-agent"
    )
    expect(
      screen.queryByRole("button", { name: "Open Shared brief" })
    ).not.toBeInTheDocument()
  })

  it("sorts Recents by priority and retains its saved manual order", () => {
    mocks.organize = "one-list"
    mocks.sort = "priority"
    mocks.unreadSessionIDs = ["roadmap"]
    const view = render(() => <V2ChatContactsSidebar />)
    expect(
      view.container.querySelector(".v2-chat-conversation-button strong")
    ).toHaveTextContent("Roadmap")
    view.unmount()
    mocks.sort = "manual"
    mocks.manualOrders.recents = ["telegram-mom", "roadmap", "main"]
    const manual = render(() => <V2ChatContactsSidebar />)
    expect(
      manual.container.querySelector(".v2-chat-conversation-button strong")
    ).toHaveTextContent("Mom")
    fireEvent.click(screen.getByRole("button", { name: "Move Roadmap up" }))
    expect(mocks.moveInManualOrder).toHaveBeenCalledWith(
      "recents",
      ["roadmap", "telegram-mom", "main"],
      "roadmap",
      0
    )
  })

  it("preserves hidden Recents ranks when reordering search results", () => {
    mocks.organize = "one-list"
    mocks.sort = "manual"
    mocks.manualOrders.recents = [
      "telegram-mom",
      "hidden-thread",
      "roadmap",
      "main",
    ]
    mocks.searchSessions = [...sessions]
    render(() => <V2ChatContactsSidebar />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
      target: { value: "project" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Move Roadmap up" }))
    expect(mocks.moveInManualOrder).toHaveBeenCalledWith(
      "recents",
      ["roadmap", "hidden-thread", "telegram-mom", "main"],
      "roadmap",
      0
    )
  })

  it("does not navigate on the click that follows a manual pointer drag", () => {
    mocks.sort = "manual"
    render(() => <V2ChatContactsSidebar desktop />)
    const row = screen.getByRole("button", { name: "Open Telegram" })
    fireEvent.pointerDown(row, {
      pointerType: "mouse",
      pointerId: 1,
      clientX: 20,
      clientY: 20,
    })
    fireEvent.pointerMove(window, {
      pointerType: "mouse",
      pointerId: 1,
      clientX: 40,
      clientY: 40,
    })
    fireEvent.pointerUp(window, { pointerType: "mouse", pointerId: 1 })
    fireEvent.click(row)
    expect(mocks.openThread).not.toHaveBeenCalled()
    expect(mocks.openContactDetails).not.toHaveBeenCalled()
    // The following deliberate pointer gesture still opens the contact.
    fireEvent.pointerDown(row, {
      pointerType: "mouse",
      pointerId: 2,
      clientX: 20,
      clientY: 20,
    })
    fireEvent.pointerUp(window, { pointerType: "mouse", pointerId: 2 })
    fireEvent.click(row)
    expect(mocks.openThread).toHaveBeenCalledWith("telegram-mom")
  })

  function sharedAgents(writer = false): ChatAgent[] {
    return ["research", "writing"].map((id, index) => ({
      id,
      kind: "chat",
      name: id === "research" ? "Research" : "Writing",
      mainThreadId: `${id}-main`,
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 1,
      lastActivityAt: null,
      metadata: {},
      connections: [
        {
          id: `link-${id}`,
          agentId: id,
          kind: "mcp_oauth",
          refId: "shared-client",
          name: "Shared client",
          isWriteOwner: writer && index === 0,
          sessionCooldownSeconds: 600,
          createdAt: new Date(),
          lastUsedAt: null,
          revokedAt: null,
          expiresAt: null,
        },
      ],
    }))
  }

  it("opens an ambiguous shared connection in the mobile contact sheet", async () => {
    mocks.agents = sharedAgents()
    render(() => (
      <V2ChatContactsSidebar desktop={false} onNavigate={mocks.onNavigate} />
    ))
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Shared client" })
    )
    expect(mocks.openContactDetails).toHaveBeenCalledWith(
      "connection:mcp_oauth:shared-client"
    )
    expect(mocks.openMainAgent).not.toHaveBeenCalled()
    expect(mocks.openThread).not.toHaveBeenCalled()
    expect(
      screen.queryByRole("tab", { name: "Threads" })
    ).not.toBeInTheDocument()
  })

  it("preserves a shared connection as the mobile header context for its writer", async () => {
    mocks.agents = sharedAgents(true)
    render(() => <V2ChatContactsSidebar desktop={false} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Shared client" })
    )
    expect(mocks.openThread).toHaveBeenCalledWith("research-main")
    expect(mocks.setContactContext).toHaveBeenLastCalledWith({
      contactId: "connection:mcp_oauth:shared-client",
      threadId: "research-main",
    })
  })

  it("lists every linked agent without inventing a main destination", async () => {
    mocks.agents = sharedAgents()
    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Shared client" })
    )
    const linked = screen.getByRole("region", { name: "Linked agents" })
    expect(
      within(linked).getByRole("button", { name: "Research" })
    ).toBeInTheDocument()
    expect(
      within(linked).getByRole("button", { name: "Writing" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Main Thread" })
    ).not.toBeInTheDocument()
    await fireEvent.click(
      within(linked).getByRole("button", { name: "Writing" })
    )
    expect(mocks.openThread).toHaveBeenCalledWith("writing-main")
  })
  it("shows an empty server search without unrelated Main placeholders", async () => {
    mocks.searchSessions = []
    mocks.searchAgents = []
    render(() => <V2ChatContactsSidebar desktop />)
    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Search chats" }),
      { target: { value: "missing chat" } }
    )
    expect(
      screen.getByText('No chats found for "missing chat".')
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Main Ditto" })
    ).not.toBeInTheDocument()
  })
})
