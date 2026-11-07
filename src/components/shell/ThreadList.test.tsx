import { flush } from "solid-js"
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ThreadList from "./ThreadList"
import {
  keyboardShortcut,
  shortcutAriaKeyShortcuts,
} from "@/lib/keyboardShortcuts"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "thread-list-test-user" }) }),
}))

const BASE_SESSIONS = [
  {
    id: "chat-1",
    type: "chat",
    title: "Roadmap",
    status: "active",
    updatedAt: "2026-07-20T12:00:00Z",
  },
  {
    id: "source-1",
    type: "external",
    title: "Telegram",
    status: "connected",
    updatedAt: "2026-07-20T12:00:00Z",
  },
]

const mocks = vi.hoisted(() => ({
  counts: null as null | {
    total: number
    pinnedTotal: number
    unreadTotal: number
    unreadMessages: number
    providers: Array<{
      provider: string
      total: number
      pinned: number
      unread?: number
    }>
  },
  totalUnread: null as number | null,
  overflow: false,
  fetchNextPage: vi.fn(),
  fetchNextPinnedPage: vi.fn(),
  fetchNextUnreadPage: vi.fn(),
  registerThreadMetadata: vi.fn(),
  openMainAgent: vi.fn(),
  openThread: vi.fn(),
  sessions: [] as unknown[],
  searchAgents: [] as unknown[],
  unreadSessionIDs: [] as string[],
  streamingSessionIDs: [] as string[],
  agents: [] as unknown[],
}))
mocks.sessions = BASE_SESSIONS

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sidebarCounts: () => mocks.counts,
    hasNextPage: () => mocks.overflow,
    hasPinnedNextPage: () => mocks.overflow,
    hasUnreadNextPage: () => mocks.overflow,
    isFetchingNextPage: () => false,
    isFetchingPinnedNextPage: () => false,
    isFetchingUnreadNextPage: () => false,
    fetchNextPage: mocks.fetchNextPage,
    fetchNextPinnedPage: mocks.fetchNextPinnedPage,
    fetchNextUnreadPage: mocks.fetchNextUnreadPage,
    activeThreadId: () => null,
    isError: () => false,
    isPending: () => false,
    isThreadUnread: (session: { id: string }) =>
      mocks.unreadSessionIDs.includes(session.id),
    registerThreadMetadata: mocks.registerThreadMetadata,
    sessions: () => mocks.sessions,
    sidebarAgents: () => mocks.agents,
    unreadSessions: () =>
      mocks.sessions.filter((session) =>
        mocks.unreadSessionIDs.includes((session as { id: string }).id)
      ),
    unreadCount: () => mocks.totalUnread ?? mocks.unreadSessionIDs.length,
  }),
  useThreadSearch: (query: () => string) => ({
    sessions: () => {
      const term = query().trim().toLowerCase()
      if (!term) return []
      return mocks.sessions.filter((session) =>
        [
          (session as { title?: string }).title,
          (session as { metadata?: Record<string, unknown> }).metadata
            ?.provider,
          (session as { metadata?: Record<string, unknown> }).metadata
            ?.connector,
          (session as { metadata?: Record<string, unknown> }).metadata?.chat,
          (session as { metadata?: Record<string, unknown> }).metadata?.source,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      )
    },
    agents: () => mocks.searchAgents,
    isFetching: () => false,
    hasNextPage: () => false,
    fetchNextPage: vi.fn(),
  }),
}))

// ThreadRowMenu (rendered per row) opens the rename editor through the
// modal registry; these tests mount it without a ModalProvider.
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: "newThread" },
  useModal: () => ({ createOpenHandler: () => () => {} }),
}))
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    isThreadStreaming: (id: string) => mocks.streamingSessionIDs.includes(id),
  }),
}))

vi.mock("@/hooks/useActiveGraph", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useActiveGraph")>()),
  useActiveGraphKgID: () => () => undefined,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "new-chat",
}))

vi.mock("@/components/shell/CreateSheet", () => ({
  default: (props: { variant?: string }) => (
    <button type="button" aria-label="Create" data-variant={props.variant} />
  ),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openMainAgent: mocks.openMainAgent,
    openThread: mocks.openThread,
  }),
}))

beforeEach(() => {
  mocks.counts = null
  mocks.totalUnread = null
  mocks.overflow = false
  mocks.sessions = BASE_SESSIONS
  mocks.searchAgents = []
  mocks.unreadSessionIDs = []
  mocks.streamingSessionIDs = []
  mocks.agents = []
  mocks.registerThreadMetadata.mockReset()
  mocks.openMainAgent.mockReset()
  mocks.openThread.mockReset()
})

describe("ThreadList", () => {
  it("owns chats without a second creation entry point", () => {
    render(() => <ThreadList />)

    expect(screen.getByText("Chats")).toBeInTheDocument()
    expect(screen.queryByLabelText("New Ditto")).not.toBeInTheDocument()
    expect(screen.queryByText("Dittos")).not.toBeInTheDocument()
    // The desktop sidebar owns New chat; generic creation stays out of its
    // directory and with the surface that owns the object being created.
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
  })

  it("carries its own Create when it is the whole Chats surface", () => {
    // On mobile this directory *is* the Chats surface — no sidebar in sight —
    // so Create has to be reachable right here rather than behind the drawer.
    render(() => <ThreadList showCreate />)

    const create = screen.getByRole("button", { name: "Create" })
    expect(create).toHaveAttribute("data-variant", "compact")
    expect(create.closest("header")).toBeTruthy()
  })

  it("advertises the customizable chat-search shortcut", () => {
    render(() => <ThreadList />)

    const search = screen.getByRole("searchbox", { name: "Search chats" })
    expect(search).toHaveAttribute(
      "aria-keyshortcuts",
      shortcutAriaKeyShortcuts(keyboardShortcut("search-chats"))
    )
    expect(
      search.closest(".chat-search")?.querySelector("kbd")
    ).toHaveTextContent(/F$/)
  })

  it("folds external agents into a collapsed section that reports the latest", () => {
    // A long-lived account collects a row per MCP client; expanded they would
    // bury Main Ditto, so the section starts folded and the header carries the
    // news — which source synced last, and when.
    localStorage.removeItem("ditto:sidebar:external-agents-open")
    const { container } = render(() => <ThreadList />)

    const header = screen.getByRole("button", { name: /Connected agents/ })
    expect(header).toHaveAttribute("aria-expanded", "false")
    expect(header.textContent).toContain("Telegram")
    // Compact recency, not the rows' full "Synced <date>, <time>": the header
    // shares one line with the count and chevron in a ~180px sidebar.
    expect(header.textContent).toMatch(
      /Telegram · (Jul 20|today|just now|\d+ min ago)/
    )
    expect(header.textContent).not.toContain("Synced")
    expect(container.querySelector(".external-agents-list")).toBeNull()
    expect(container.querySelector(".v2-source-filters")).toBeNull()

    // Expanding lists them as ordinary chat rows, marked by source.
    fireEvent.click(header)
    flush()
    expect(header).toHaveAttribute("aria-expanded", "true")
    expect(localStorage.getItem("ditto:sidebar:external-agents-open")).toBe("1")
    // The summary belongs to the collapsed state; every row says it expanded.
    expect(header.textContent).not.toContain("Jul 20")

    const telegram = screen.getByRole("button", { name: /Telegram.*Synced/ })
    expect(telegram).toHaveClass("thread-row")
    expect(
      screen
        .getByRole("region", { name: "Connected agents" })
        .contains(telegram)
    ).toBe(true)
    expect(
      telegram.querySelector(
        '.thread-mark.is-source[data-source-kind="telegram"]'
      )
    ).toBeInTheDocument()
    fireEvent.click(telegram)
    flush()
    expect(mocks.openThread).toHaveBeenCalledWith("source-1")

    localStorage.removeItem("ditto:sidebar:external-agents-open")
  })

  it("keeps connector folders out of the external agents section", () => {
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        id: "tg-1",
        type: "external",
        title: "Mom",
        status: "connected",
        updatedAt: "2026-07-21T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
    ]
    try {
      render(() => <ThreadList />)

      const connections = screen.getByRole("region", { name: "Chat apps" })
      const external = screen.getByRole("region", { name: "Connected agents" })
      expect(
        connections.contains(screen.getByRole("button", { name: /Mom/ }))
      ).toBe(true)

      fireEvent.click(screen.getByRole("button", { name: /Connected agents/ }))
      flush()
      expect(
        external.contains(
          screen.getByRole("button", { name: /Telegram.*Synced/ })
        )
      ).toBe(true)
    } finally {
      mocks.sessions = BASE_SESSIONS
    }
  })

  it("keeps Search-card sessions out of the ordinary Chats directory", () => {
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        id: "search-card-1",
        type: "chat",
        title: "Search",
        status: "active",
        updatedAt: "2026-08-21T12:00:00Z",
        metadata: { searchCard: { version: 1, state: "active" } },
      },
    ]
    try {
      render(() => <ThreadList />)

      expect(screen.queryByRole("button", { name: /Search/ })).toBeNull()
      expect(
        screen.getByRole("button", { name: /Roadmap.*Updated/ })
      ).toBeInTheDocument()
    } finally {
      mocks.sessions = BASE_SESSIONS
      localStorage.removeItem("ditto:sidebar:external-agents-open")
    }
  })

  it("keeps Search-card sessions out of server chat search results", () => {
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        id: "search-card-roadmap",
        type: "chat",
        title: "Roadmap search",
        status: "active",
        updatedAt: "2026-08-21T12:00:00Z",
        metadata: { searchCard: { version: 1, state: "active" } },
      },
    ]
    try {
      render(() => <ThreadList />)
      fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
        target: { value: "roadmap" },
      })
      flush()

      const results = screen.getByRole("region", {
        name: "Chat search results",
      })
      expect(results).toHaveTextContent("1 chat")
      expect(
        within(results).getByRole("button", { name: /^Roadmap/ })
      ).toBeInTheDocument()
      expect(within(results).queryByText("Roadmap search")).toBeNull()
    } finally {
      mocks.sessions = BASE_SESSIONS
    }
  })

  it("excludes a matching Code agent before synthesizing Chats search rows", () => {
    mocks.searchAgents = [
      {
        id: "code-agent-only",
        kind: "inference_endpoint",
        name: "Roadmap Code",
        mainThreadId: "code-main",
        status: "active",
        pinned: false,
        threadCount: 0,
        lastActivityAt: new Date("2026-08-21T12:00:00Z"),
        metadata: { inference: { systemKind: "ditto-code" } },
        connections: [],
      },
    ]
    render(() => <ThreadList />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
      target: { value: "roadmap" },
    })
    flush()
    const results = screen.getByRole("region", { name: "Chat search results" })
    expect(results).toHaveTextContent("1 chat")
    expect(within(results).queryByText("Roadmap Code")).toBeNull()
  })

  it.each(["all", "unread"])(
    "excludes registered Code tasks from non-search %s Chats lists",
    (mode) => {
      mocks.sessions = [
        ...BASE_SESSIONS,
        {
          id: "registered-code-chat",
          type: "chat",
          title: "Local Code Task",
          agentId: "registered-code-agent",
          status: "active",
          updatedAt: "2026-10-02T12:00:00Z",
          metadata: { codeTask: { jobId: "registered-job" } },
        },
        {
          id: "registered-code-external",
          type: "external",
          title: "External Code Task",
          agentId: "external-code-agent",
          status: "active",
          updatedAt: "2026-10-02T12:00:00Z",
          metadata: { inference: { systemKind: "ditto-code" } },
        },
        {
          id: "registered-code-child",
          type: "external",
          title: "Legacy Code Child",
          agentId: "registered-code-agent",
          status: "active",
          updatedAt: "2026-10-02T12:00:00Z",
        },
        {
          id: "ordinary-router",
          type: "external",
          title: "Ordinary Router Chat",
          agentId: "ordinary-agent",
          status: "active",
          updatedAt: "2026-10-02T12:00:00Z",
          metadata: {
            inference: { session: "ordinary-session", slug: "ditto-code" },
          },
        },
      ]
      mocks.unreadSessionIDs = [
        "chat-1",
        "registered-code-chat",
        "registered-code-external",
        "registered-code-child",
        "ordinary-router",
      ]
      localStorage.setItem("ditto:sidebar:external-agents-open", "1")
      render(() => <ThreadList />)
      if (mode === "unread")
        fireEvent.click(screen.getByRole("button", { name: /Unread chats/ }))
      flush()
      expect(screen.queryByText("Local Code Task")).toBeNull()
      expect(screen.queryByText("External Code Task")).toBeNull()
      expect(screen.queryByText("Legacy Code Child")).toBeNull()
      expect(screen.getByText("Roadmap")).toBeInTheDocument()
      expect(screen.getByText("Ordinary Router Chat")).toBeInTheDocument()
    }
  )

  it("uses loaded Code identity when only an unmarked child and agent match search", () => {
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        id: "known-task",
        type: "external",
        title: "Unmatched saved task",
        agentId: "known-code-agent",
        status: "active",
        updatedAt: "2026-10-02T12:00:00Z",
        metadata: {
          codeTask: { jobId: "known-task-job" },
          inference: { systemKind: "ditto-code" },
        },
      },
      {
        id: "legacy-code-child",
        type: "external",
        title: "Roadmap Code child",
        agentId: "known-code-agent",
        status: "active",
        updatedAt: "2026-10-02T12:00:00Z",
      },
    ]
    mocks.searchAgents = [
      {
        id: "known-code-agent",
        kind: "inference_endpoint",
        name: "Roadmap Code agent",
        mainThreadId: "legacy-main",
        status: "active",
        pinned: false,
        threadCount: 0,
        lastActivityAt: new Date(),
        metadata: {},
        connections: [],
      },
    ]
    render(() => <ThreadList />)
    fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
      target: { value: "roadmap" },
    })
    flush()
    const results = screen.getByRole("region", { name: "Chat search results" })
    expect(results).toHaveTextContent("1 chat")
    expect(within(results).queryByText("Roadmap Code child")).toBeNull()
    expect(within(results).queryByText("Roadmap Code agent")).toBeNull()
  })

  it("counts only connector providers in the Chat apps header", () => {
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        id: "tg-1",
        type: "external",
        title: "Mom",
        status: "connected",
        updatedAt: "2026-07-21T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
    ]
    mocks.counts = {
      total: 69,
      pinnedTotal: 0,
      unreadTotal: 9,
      unreadMessages: 9,
      providers: [
        { provider: "ditto", total: 50, pinned: 0, unread: 4 },
        { provider: "inference", total: 7, pinned: 0, unread: 3 },
        { provider: "telegram", total: 12, pinned: 0, unread: 2 },
      ],
    }
    try {
      render(() => <ThreadList />)
      const header = within(
        screen.getByRole("region", { name: "Chat apps" })
      ).getByRole("button", { name: /^Chat apps/ })
      expect(header.querySelector(".connector-folder-count")).toHaveTextContent(
        /^12$/
      )
      expect(header).toHaveTextContent("2 unread")
    } finally {
      mocks.sessions = BASE_SESSIONS
    }
  })

  it("searches chat names and connector providers across collapsed folders", () => {
    mocks.sessions = [
      {
        id: "chat-1",
        type: "chat",
        title: "Roadmap",
        status: "active",
        updatedAt: "2026-07-20T12:00:00Z",
      },
      {
        id: "tg-1",
        type: "external",
        title: "Design group",
        status: "connected",
        updatedAt: "2026-07-22T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
      {
        id: "discord-1",
        type: "external",
        title: "Launch room",
        status: "connected",
        updatedAt: "2026-07-21T12:00:00Z",
        metadata: { provider: "discord", connector: "Discord" },
      },
    ]
    try {
      localStorage.setItem(
        "ditto:sidebar:connector-folder-prefs",
        JSON.stringify({ telegram: false, discord: false })
      )
      render(() => <ThreadList />)

      expect(screen.queryByRole("button", { name: /Design group/ })).toBeNull()
      fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
        target: { value: "telegram" },
      })
      flush()

      expect(
        screen.getByRole("button", { name: /Design group.*Telegram/ })
      ).toBeInTheDocument()
      expect(screen.queryByRole("button", { name: /Launch room/ })).toBeNull()
      expect(screen.queryByRole("button", { name: /Roadmap/ })).toBeNull()

      fireEvent.input(screen.getByRole("searchbox", { name: "Search chats" }), {
        target: { value: "launch" },
      })
      flush()
      expect(
        screen.getByRole("button", { name: /Launch room.*Discord/ })
      ).toBeInTheDocument()
      expect(screen.queryByRole("button", { name: /Design group/ })).toBeNull()
    } finally {
      mocks.sessions = BASE_SESSIONS
      localStorage.removeItem("ditto:sidebar:connector-folder-prefs")
    }
  })

  it("orders connector folders and their chats by most recent activity", () => {
    mocks.sessions = [
      {
        id: "tg-old",
        type: "external",
        title: "Older Telegram chat",
        status: "connected",
        updatedAt: "2026-07-18T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
      {
        id: "discord-new",
        type: "external",
        title: "Newest Discord chat",
        status: "connected",
        updatedAt: "2026-07-23T12:00:00Z",
        metadata: { provider: "discord", connector: "Discord" },
      },
      {
        id: "tg-new",
        type: "external",
        title: "Newest Telegram chat",
        status: "connected",
        updatedAt: "2026-07-22T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
    ]
    try {
      render(() => <ThreadList />)

      const connections = screen.getByRole("region", { name: "Chat apps" })
      const folders = within(connections).getAllByRole("button", {
        name: /Telegram|Discord/,
      })
      expect(folders[0]).toHaveTextContent("Discord")

      const telegramFolder = within(connections).getByRole("button", {
        name: (accessibleName) => accessibleName.includes("Telegram2"),
      })
      expect(telegramFolder).toHaveAttribute("aria-expanded", "true")
      const telegramRows = within(connections)
        .getAllByRole("button", { name: /Telegram chat/ })
        .map((button) => button.textContent)
      expect(telegramRows).toEqual([
        expect.stringContaining("Newest Telegram chat"),
        expect.stringContaining("Older Telegram chat"),
      ])
    } finally {
      mocks.sessions = BASE_SESSIONS
      localStorage.removeItem("ditto:sidebar:connector-folder-prefs")
    }
  })

  it("orders ordinary chats by most recent activity", () => {
    mocks.sessions = [
      {
        id: "old",
        type: "chat",
        title: "Older chat",
        status: "active",
        updatedAt: "2026-07-18T12:00:00Z",
      },
      {
        id: "new",
        type: "chat",
        title: "Newest chat",
        status: "active",
        updatedAt: "2026-07-23T12:00:00Z",
      },
    ]
    try {
      const { container } = render(() => <ThreadList />)
      const titles = Array.from(
        container.querySelectorAll(".thread-row-wrap .thread-row strong")
      ).map((title) => title.textContent)
      expect(titles).toEqual(["Newest chat", "Older chat"])
    } finally {
      mocks.sessions = BASE_SESSIONS
    }
  })

  it("surfaces unread chats first and exposes an unread-only filter", () => {
    mocks.sessions = [
      {
        id: "read-newer",
        type: "chat",
        title: "Read newer",
        status: "active",
        updatedAt: "2026-07-23T12:00:00Z",
      },
      {
        id: "unread-older",
        type: "chat",
        title: "Unread older",
        status: "active",
        updatedAt: "2026-07-18T12:00:00Z",
      },
    ]
    mocks.unreadSessionIDs = ["unread-older"]

    const { container } = render(() => <ThreadList />)
    const titles = Array.from(
      container.querySelectorAll(".thread-row-wrap .thread-row strong")
    ).map((title) => title.textContent)
    expect(titles).toEqual(["Unread older", "Read newer"])
    expect(
      screen.getByRole("button", { name: /Unread older.*Unread/ })
    ).toHaveClass("is-unread")

    const unreadFilter = screen.getByRole("button", {
      name: "Unread chats, 1 unread",
    })
    fireEvent.click(unreadFilter)
    flush()
    expect(unreadFilter).toHaveAttribute("aria-pressed", "true")
    expect(
      screen.getByRole("region", { name: "Unread chats" })
    ).toHaveTextContent("Unread older")
    expect(screen.queryByText("Read newer")).toBeNull()

    fireEvent.click(
      screen.getByRole("button", { name: /Unread older.*Unread/ })
    )
    flush()
    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ id: "unread-older" }),
      []
    )
    expect(mocks.openThread).toHaveBeenCalledWith("unread-older")
  })

  it("names the agent thinking in the chat whose reply is streaming, including Main Ditto", () => {
    mocks.agents = [
      {
        id: "research-bot",
        kind: "chat",
        name: "Research Bot",
        mainThreadId: "research-main",
      },
    ]
    mocks.sessions = [
      {
        id: "main",
        type: "chat",
        title: "Main",
        status: "active",
        updatedAt: "2026-07-23T12:00:00Z",
      },
      {
        id: "streaming-chat",
        type: "chat",
        title: "Streaming chat",
        status: "active",
        updatedAt: "2026-07-22T12:00:00Z",
        agentId: "research-bot",
      },
      {
        id: "idle-chat",
        type: "chat",
        title: "Idle chat",
        status: "active",
        updatedAt: "2026-07-23T12:00:00Z",
      },
    ]
    // Unread too: the thinking line must win the one-line subtitle, not stack.
    mocks.unreadSessionIDs = ["streaming-chat"]
    mocks.streamingSessionIDs = ["streaming-chat", "main"]

    render(() => <ThreadList />)

    const streaming = screen.getByRole("button", {
      name: /^Streaming chat.*is thinking/,
    })
    expect(streaming).toHaveClass("is-streaming")
    // The chat's own bot, not "Streaming" (DITTO-1996).
    expect(streaming).toHaveTextContent(/Research Bot is thinking… · Updated/)
    expect(streaming).not.toHaveTextContent("Streaming ·")
    expect(streaming).not.toHaveTextContent("Unread ·")
    expect(streaming.querySelector(".streaming-dot")).not.toBeNull()

    const main = screen.getByRole("button", { name: /Main Ditto/ })
    expect(main).toHaveClass("is-streaming")
    expect(main).toHaveTextContent("Ditto is thinking… · All conversations")

    // Anchored: the row's menu sibling is "Chat actions for Idle chat".
    const idle = screen.getByRole("button", { name: /^Idle chat/ })
    expect(idle).not.toHaveClass("is-streaming")
    expect(idle).not.toHaveTextContent("is thinking")
  })

  it("shows a streaming dot on a collapsed connector folder", () => {
    mocks.sessions = [
      {
        id: "tg-1",
        type: "external",
        title: "Mom",
        status: "connected",
        updatedAt: "2026-07-23T12:00:00Z",
        metadata: { provider: "telegram" },
      },
    ]
    mocks.streamingSessionIDs = ["tg-1"]
    localStorage.setItem("ditto:sidebar:chat-apps-open", "0")
    try {
      render(() => <ThreadList />)

      const header = screen.getByRole("button", { name: /Chat apps/ })
      expect(header).toHaveAttribute("aria-expanded", "false")
      expect(
        within(header).getByRole("img", { name: "Streaming" })
      ).toBeTruthy()
    } finally {
      localStorage.removeItem("ditto:sidebar:chat-apps-open")
    }
  })

  it("reports unread chats hidden inside connector folders", () => {
    mocks.sessions = [
      {
        id: "tg-1",
        type: "external",
        title: "Design group",
        status: "connected",
        updatedAt: "2026-07-22T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
      {
        id: "tg-2",
        type: "external",
        title: "Family",
        status: "connected",
        updatedAt: "2026-07-21T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
    ]
    mocks.unreadSessionIDs = ["tg-2"]

    render(() => <ThreadList />)
    const chatApps = screen.getByRole("region", { name: "Chat apps" })
    expect(
      within(chatApps).getByRole("button", { name: /Chat apps.*1 unread/ })
    ).toBeInTheDocument()
    expect(
      within(chatApps).getByRole("button", { name: /Telegram.*1 unread/ })
    ).toBeInTheDocument()
  })

  it("folds connector-backed threads into one folder per service", () => {
    // Connector threads carry metadata.provider (from #2185/#2236); one
    // Telegram account can contribute dozens of chats, so they group under a
    // collapsible folder instead of flooding the pane. Sources with no
    // provider list under Connected agents.
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        id: "tg-1",
        type: "external",
        title: "Mom",
        status: "connected",
        updatedAt: "2026-07-21T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
      {
        id: "tg-2",
        type: "external",
        title: "Design group",
        status: "connected",
        updatedAt: "2026-07-20T09:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
    ]
    try {
      localStorage.removeItem("ditto:sidebar:collapsed-connector-folders")
      localStorage.removeItem("ditto:sidebar:connector-folder-prefs")
      render(() => <ThreadList />)

      // Scoped to Chat apps: the Connected agents section holds a loose
      // "Telegram" source row of its own.
      const connections = screen.getByRole("region", { name: "Chat apps" })
      const folder = within(connections).getByRole("button", {
        name: (accessibleName) =>
          accessibleName.includes("Telegram") && accessibleName.includes("2"),
      })
      expect(folder).toHaveAttribute("aria-expanded", "true")
      expect(screen.getByRole("button", { name: /Mom/ })).toBeInTheDocument()

      // Collapsing hides the folder's threads and persists across renders.
      fireEvent.click(folder)
      flush()
      expect(folder).toHaveAttribute("aria-expanded", "false")
      expect(screen.queryByRole("button", { name: /Mom/ })).toBeNull()

      // Opening a folder thread routes like any other conversation.
      fireEvent.click(folder)
      flush()
      fireEvent.click(screen.getByRole("button", { name: /Mom/ }))
      flush()
      expect(mocks.openThread).toHaveBeenCalledWith("tg-1")

      // The connector threads do NOT leak into the Connected agents section or
      // the regular conversation list.
      expect(screen.queryByRole("button", { name: "Mom" })).toBeNull()
    } finally {
      mocks.sessions = BASE_SESSIONS
      localStorage.removeItem("ditto:sidebar:collapsed-connector-folders")
      localStorage.removeItem("ditto:sidebar:connector-folder-prefs")
    }
  })

  it("collapses the whole chat-app directory and remembers the choice", () => {
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        id: "tg-chat",
        type: "external",
        title: "Design group",
        status: "connected",
        updatedAt: "2026-07-20T09:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
    ]
    try {
      localStorage.removeItem("ditto:sidebar:chat-apps-open")
      render(() => <ThreadList />)
      const chatApps = screen.getByRole("region", { name: "Chat apps" })
      const header = within(chatApps).getByRole("button", {
        name: /Chat apps.*1/,
      })
      expect(header).toHaveAttribute("aria-expanded", "true")

      fireEvent.click(header)
      flush()
      expect(header).toHaveAttribute("aria-expanded", "false")
      expect(
        within(chatApps).queryByRole("button", { name: /Telegram/ })
      ).toBeNull()
      expect(localStorage.getItem("ditto:sidebar:chat-apps-open")).toBe("0")
    } finally {
      mocks.sessions = BASE_SESSIONS
      localStorage.removeItem("ditto:sidebar:chat-apps-open")
    }
  })

  it("auto-collapses a large connector folder and a tap expands it (mobile regression)", () => {
    // Over the size threshold (8) a folder defaults to COLLAPSED — on mobile
    // this directory IS the Chats surface, and 12 expanded Telegram threads
    // buried Main Ditto and every conversation below the fold. The tap on the
    // collapsed header must expand it and its threads must open: this is the
    // regression test for the narrow-layout "folder unreachable" report.
    mocks.sessions = [
      ...BASE_SESSIONS,
      ...Array.from({ length: 12 }, (_, index) => ({
        id: `tg-${index + 1}`,
        type: "external",
        title: `Telegram chat ${index + 1}`,
        status: "connected",
        updatedAt: "2026-07-21T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      })),
    ]
    try {
      localStorage.removeItem("ditto:sidebar:collapsed-connector-folders")
      localStorage.removeItem("ditto:sidebar:connector-folder-prefs")
      render(() => <ThreadList showCreate />)

      const connections = screen.getByRole("region", { name: "Chat apps" })
      const folder = within(connections).getByRole("button", {
        name: (accessibleName) =>
          accessibleName.includes("Telegram") && accessibleName.includes("12"),
      })
      // Size-based default: collapsed, threads hidden.
      expect(folder).toHaveAttribute("aria-expanded", "false")
      expect(
        screen.queryByRole("button", { name: /Telegram chat 3/ })
      ).toBeNull()

      // Tapping the collapsed header expands the folder…
      fireEvent.click(folder)
      flush()
      expect(folder).toHaveAttribute("aria-expanded", "true")
      // …the explicit choice persists (survives the size-based default)…
      expect(
        JSON.parse(
          localStorage.getItem("ditto:sidebar:connector-folder-prefs") ?? "{}"
        )
      ).toMatchObject({ telegram: true })
      // …and its threads open like any conversation.
      fireEvent.click(screen.getByRole("button", { name: /Telegram chat 3/ }))
      flush()
      expect(mocks.openThread).toHaveBeenCalledWith("tg-3")
    } finally {
      mocks.sessions = BASE_SESSIONS
      localStorage.removeItem("ditto:sidebar:collapsed-connector-folders")
      localStorage.removeItem("ditto:sidebar:connector-folder-prefs")
    }
  })

  it("migrates the legacy V2 collapsed-keys array as explicit closed prefs", () => {
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        id: "tg-1",
        type: "external",
        title: "Mom",
        status: "connected",
        updatedAt: "2026-07-21T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
    ]
    try {
      localStorage.setItem(
        "ditto:sidebar:collapsed-connector-folders",
        JSON.stringify(["telegram"])
      )
      localStorage.removeItem("ditto:sidebar:connector-folder-prefs")
      render(() => <ThreadList />)

      const connections = screen.getByRole("region", { name: "Chat apps" })
      const folder = within(connections).getByRole("button", {
        name: (accessibleName) => accessibleName.includes("Telegram"),
      })
      // One thread would default open; the migrated collapse wins.
      expect(folder).toHaveAttribute("aria-expanded", "false")
      fireEvent.click(folder)
      flush()
      expect(folder).toHaveAttribute("aria-expanded", "true")
    } finally {
      mocks.sessions = BASE_SESSIONS
      localStorage.removeItem("ditto:sidebar:collapsed-connector-folders")
      localStorage.removeItem("ditto:sidebar:connector-folder-prefs")
    }
  })

  it("does not add a stray scrollbar marker below connected sources", () => {
    const { container } = render(() => <ThreadList />)
    expect(container.querySelector(".v2-source-scroll-indicator")).toBeNull()
  })
})

it("keeps authoritative unread and overflow beyond loaded rows", async () => {
  mocks.totalUnread = 234
  mocks.overflow = true
  render(() => <ThreadList />)
  expect(
    screen.getByRole("button", { name: "Unread chats, 234 unread" })
  ).toBeInTheDocument()
  const loadOlderChats = screen.getByRole("button", {
    name: "Load older chats",
  })
  // Paging reads as a broken chat row when it sits above the chats it
  // appends — bare text in a `.thread-row` wraps into the 36px mark
  // column — and a phone, whose only chats surface this is, then has no
  // sane way to reach anything past the first page.
  const rows = screen.getAllByRole("button", { name: /Updated/ })
  expect(
    rows[rows.length - 1].compareDocumentPosition(loadOlderChats) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()

  await fireEvent.click(loadOlderChats)
  flush()
  await fireEvent.click(
    screen.getByRole("button", { name: "Load older pinned chats" })
  )
  flush()
  await fireEvent.click(
    screen.getByRole("button", { name: "Unread chats, 234 unread" })
  )
  flush()
  await fireEvent.click(
    screen.getByRole("button", { name: "Load older unread chats" })
  )
  flush()
  expect(mocks.fetchNextPage).toHaveBeenCalledOnce()
  expect(mocks.fetchNextPinnedPage).toHaveBeenCalledOnce()
  expect(mocks.fetchNextUnreadPage).toHaveBeenCalledOnce()
})
