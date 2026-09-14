import { fireEvent, render, screen } from "@solidjs/testing-library"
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
  onNavigate: vi.fn(),
  viewArtifact: vi.fn(),
  streamingSessionIDs: [] as string[],
  unreadSessionIDs: [] as string[],
  agents: undefined as ChatAgent[] | undefined,
  organize: "by-agent" as "by-agent" | "one-list",
  sort: "updated" as "priority" | "updated" | "manual",
  manualOrders: {} as Record<string, string[]>,
  moveInManualOrder: vi.fn(),
  folderPrefs: {} as Record<string, boolean>,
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

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openMainAgent: mocks.openMainAgent,
    openThread: mocks.openThread,
    openSettings: mocks.openSettings,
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
          ],
        },
      ],
    },
  }),
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: mocks.viewArtifact }),
}))

describe("V2ChatContactsSidebar", () => {
  beforeEach(() => {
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
    mocks.openMainAgent.mockReset()
    mocks.openThread.mockReset()
    mocks.openSettings.mockReset()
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
  })

  it("marks the contact and the chat whose reply is streaming", async () => {
    mocks.streamingSessionIDs = ["telegram-mom"]

    render(() => <V2ChatContactsSidebar />)

    const telegram = screen.getByRole("button", {
      name: "Open Telegram details",
    })
    expect(telegram).toHaveClass("is-streaming")
    expect(telegram).toHaveTextContent("Streaming")
    expect(telegram.querySelector(".v2-streaming-dot")).not.toBeNull()
    expect(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    ).not.toHaveClass("is-streaming")

    await fireEvent.click(telegram)

    const mom = screen.getByRole("button", { name: /Mom/ })
    expect(mom).toHaveClass("is-streaming")
    expect(mom).toHaveTextContent("Streaming")
  })

  it("lights up Main Ditto while its own thread is streaming", () => {
    mocks.streamingSessionIDs = ["main"]

    render(() => <V2ChatContactsSidebar />)

    expect(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    ).toHaveClass("is-streaming")
  })

  it("shows identities at the root and their own threads one level down", () => {
    render(() => <V2ChatContactsSidebar />)

    expect(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Telegram details" })
    ).toBeInTheDocument()
    // Main Ditto's own thread nests under it; a connector's chats stay folded
    // in that contact's detail.
    const threads = screen.getByRole("button", { name: "Main Ditto threads" })
    expect(threads).toHaveAttribute("aria-expanded", "true")
    const list = document.getElementById(threads.getAttribute("aria-controls")!)
    expect(list).toContainElement(screen.getByText("Roadmap"))
    expect(screen.queryByText("Mom")).not.toBeInTheDocument()
  })

  it("collapses a group and remembers the choice", async () => {
    render(() => <V2ChatContactsSidebar />)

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

    render(() => <V2ChatContactsSidebar />)

    expect(
      screen.getByRole("button", { name: "Open subnet details" })
    ).toBeInTheDocument()
    const list = document.getElementById(
      screen
        .getByRole("button", { name: "subnet threads" })
        .getAttribute("aria-controls")!
    )
    expect(list).toContainElement(screen.getByText("Second pass"))
    // The agent's main thread IS the row, so it is not repeated underneath.
    expect(list).not.toContainElement(screen.getByText("subnet"))

    sessions.splice(-2, 2)
  })

  it("drops every expander in one-list mode", () => {
    mocks.organize = "one-list"

    render(() => <V2ChatContactsSidebar />)

    expect(
      screen.queryByRole("button", { name: "Main Ditto threads" })
    ).toBeNull()
    expect(screen.queryByText("Roadmap")).not.toBeInTheDocument()
  })

  it("keeps API-known agents inside Main Ditto in one-list mode", async () => {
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
      render(() => <V2ChatContactsSidebar />)

      expect(
        screen.queryByRole("button", { name: "Open Fitness details" })
      ).not.toBeInTheDocument()

      await fireEvent.click(
        screen.getByRole("button", { name: "Open Main Ditto details" })
      )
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
      render(() => <V2ChatContactsSidebar />)

      const slackRows = screen.getAllByRole("button", {
        name: "Open Slack details",
      })
      expect(slackRows).toHaveLength(1)
      expect(slackRows[0]).toHaveTextContent("2 chats")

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

  it("opens contact detail without navigating, then opens a real child chat", async () => {
    render(() => <V2ChatContactsSidebar onNavigate={mocks.onNavigate} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )

    expect(
      screen.getByRole("region", { name: "Telegram details" })
    ).toBeInTheDocument()
    expect(mocks.openThread).not.toHaveBeenCalled()
    expect(mocks.onNavigate).not.toHaveBeenCalled()

    await fireEvent.click(screen.getByRole("button", { name: /Mom/ }))

    expect(mocks.openThread).toHaveBeenCalledWith("telegram-mom")
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
  })

  it("offers later artifact pages instead of claiming a filtered tab is empty", async () => {
    mocks.hasArtifactNextPage = true
    render(() => <V2ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    await fireEvent.click(screen.getByRole("tab", { name: "Images" }))
    expect(screen.queryByText("No images yet")).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load more resources" })
    )
    expect(mocks.fetchNextArtifactPage).toHaveBeenCalledOnce()
  })

  it("moves focus and selection through resource tabs with the keyboard", async () => {
    render(() => <V2ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    await fireEvent.keyDown(screen.getByRole("tab", { name: "Chats" }), {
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
    render(() => <V2ChatContactsSidebar onNavigate={mocks.onNavigate} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )

    await fireEvent.click(screen.getByRole("button", { name: "Settings" }))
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

  it("shows authoritative counts and exposes bounded overflow controls", async () => {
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

    render(() => <V2ChatContactsSidebar />)

    expect(screen.getByText("437 chats")).toBeInTheDocument()
    expect(screen.getByText("1 unread")).toBeInTheDocument()
    expect(screen.getByText("12 pinned")).toBeInTheDocument()
    expect(screen.getByText("1 agent")).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Load more pinned" })
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Load more recent" })
    )

    expect(mocks.fetchNextPinnedPage).toHaveBeenCalledOnce()
    expect(mocks.fetchNextPage).toHaveBeenCalledOnce()
    // The backend pages standalone agents for search only; the default rail
    // must not promise an agent lane it cannot serve.
    expect(
      screen.queryByRole("button", { name: /Load more agents/ })
    ).not.toBeInTheDocument()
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
      render(() => <V2ChatContactsSidebar />)

      const ops = screen.getByRole("button", { name: "Ops agent threads" })
      expect(ops).toHaveAttribute("aria-expanded", "false")
      expect(ops).toHaveTextContent("11")
      expect(screen.queryByText("Incident 01")).not.toBeInTheDocument()
    })
  })

  it("collapses an 11-thread agent when only its first page of threads is loaded", async () => {
    // The first bounded recent page carries 3 of Ops' 11 threads. Judged on
    // loaded rows alone that group would open; threadCount says it is busy.
    withOpsAgent(3, 12, () => {
      render(() => <V2ChatContactsSidebar />)

      const ops = screen.getByRole("button", { name: "Ops agent threads" })
      expect(ops).toHaveAttribute("aria-expanded", "false")
      expect(ops).toHaveTextContent("3")
      expect(screen.queryByText("Incident 11")).not.toBeInTheDocument()

      // Toggling is judged on the same authoritative size, so one click opens.
      fireEvent.click(ops)
      expect(ops).toHaveAttribute("aria-expanded", "true")
      expect(screen.getByText("Incident 11")).toBeInTheDocument()
    })
  })

  it("keeps a small agent with a partial page expanded", () => {
    withOpsAgent(3, 5, () => {
      render(() => <V2ChatContactsSidebar />)

      expect(
        screen.getByRole("button", { name: "Ops agent threads" })
      ).toHaveAttribute("aria-expanded", "true")
      expect(screen.getByText("Incident 11")).toBeInTheDocument()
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

    render(() => <V2ChatContactsSidebar />)

    expect(screen.queryByText(/Phantom/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open External agents details" })
    ).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    )
    expect(
      screen.getByRole("button", { name: /^Chat helper/ })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Phantom/)).not.toBeInTheDocument()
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

    render(() => <V2ChatContactsSidebar />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
      target: { value: "old friend" },
    })

    expect(
      screen.getByRole("button", { name: "Open Telegram details" })
    ).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load more matches" })
    )
    expect(mocks.fetchNextSearchPage).toHaveBeenCalledOnce()

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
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
    render(() => <V2ChatContactsSidebar />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
      target: { value: "historian" },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Archived historian details" })
    )
    await fireEvent.click(
      screen.getByRole("button", { name: /^Archived historian/ })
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
    render(() => <V2ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    )
    await fireEvent.click(
      screen.getByRole("button", { name: /^Standalone historian/ })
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

    render(() => <V2ChatContactsSidebar />)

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
      render(() => <V2ChatContactsSidebar />)

      // Two endpoints and one MCP agent spend two rows, not three — and none
      // of them is a raw "inference:…" title.
      expect(
        screen.queryByRole("button", { name: /inference:/ })
      ).not.toBeInTheDocument()
      const endpoints = screen.getByRole("button", {
        name: "Open Inference endpoints details",
      })
      expect(endpoints).toHaveTextContent("2 endpoints · 1 session")
      expect(
        screen.getByRole("button", { name: "Open External agents details" })
      ).toHaveTextContent("1 agent")

      await fireEvent.click(endpoints)
      const detail = screen.getByRole("region", {
        name: "Inference endpoints details",
      })
      expect(detail).toBeInTheDocument()
      // One section per endpoint, newest first; the endpoint's own thread
      // leads its section and sessions name their harness.
      expect(screen.getByRole("region", { name: "work" })).toHaveTextContent(
        "workEndpoint · Active Aug 28Fix the login redirectClaude Code · Active Aug 28"
      )
      expect(screen.getByRole("region", { name: "lab" })).toBeInTheDocument()

      await fireEvent.click(
        screen.getByRole("button", { name: /^Fix the login redirect/ })
      )
      expect(mocks.openThread).toHaveBeenCalledWith(
        "external:inference-work-s1"
      )

      await fireEvent.click(screen.getByRole("button", { name: "Settings" }))
      expect(mocks.openSettings).toHaveBeenCalledWith("agents")
    } finally {
      sessions.splice(sessions.length - added.length, added.length)
    }
  })
})
