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
  openMainAgent: vi.fn(),
  openThread: vi.fn(),
  openSettings: vi.fn(),
  onNavigate: vi.fn(),
  viewArtifact: vi.fn(),
  fetchNextPage: vi.fn(),
  hasNextPage: false,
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
    isError: () => false,
    isPending: () => false,
    isThreadUnread: (session: Session) =>
      mocks.unreadSessionIDs.includes(session.id),
    sessions: () => sessions,
  }),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    isSuccess: mocks.agents !== undefined,
    data: mocks.agents ? { agents: mocks.agents } : undefined,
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
    hasNextPage: mocks.hasNextPage,
    isFetchingNextPage: false,
    fetchNextPage: mocks.fetchNextPage,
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
    mocks.openMainAgent.mockReset()
    mocks.openThread.mockReset()
    mocks.openSettings.mockReset()
    mocks.onNavigate.mockReset()
    mocks.viewArtifact.mockReset()
    mocks.fetchNextPage.mockReset()
    mocks.hasNextPage = false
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
    mocks.hasNextPage = true
    render(() => <V2ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    await fireEvent.click(screen.getByRole("tab", { name: "Images" }))
    expect(screen.queryByText("No images yet")).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load more resources" })
    )
    expect(mocks.fetchNextPage).toHaveBeenCalledOnce()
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
