import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import V2ThreadList from "./V2ThreadList"
import {
  keyboardShortcut,
  shortcutAriaKeyShortcuts,
} from "@/lib/keyboardShortcuts"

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
  organize: "by-agent" as "by-agent" | "one-list",
  agents: [] as unknown[],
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
  unreadSessionIDs: [] as string[],
  streamingSessionIDs: [] as string[],
}))
mocks.sessions = BASE_SESSIONS

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sidebarCounts: () => mocks.counts,
    sidebarAgents: () => mocks.agents,
    threadActivityAt: () => undefined,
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
    agents: () => [],
    isFetching: () => false,
    hasNextPage: () => false,
    fetchNextPage: vi.fn(),
  }),
}))

// V2ThreadRowMenu (rendered per row) opens the rename editor through the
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

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "new-chat",
}))

vi.mock("@/components/v2/V2CreateSheet", () => ({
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
  mocks.organize = "by-agent"
  mocks.agents = []
  localStorage.removeItem("ditto:sidebar:connector-folder-prefs")
  mocks.counts = null
  mocks.totalUnread = null
  mocks.overflow = false
  mocks.sessions = BASE_SESSIONS
  mocks.unreadSessionIDs = []
  mocks.streamingSessionIDs = []
  mocks.registerThreadMetadata.mockReset()
  mocks.openMainAgent.mockReset()
  mocks.openThread.mockReset()
})

vi.mock("@/components/v2/V2ChatsSidebarMenu", () => ({
  V2ChatsSidebarMenu: () => <button aria-label="Chats sidebar options" />,
}))
vi.mock("@/hooks/useV2ChatsSidebarPrefs", () => ({
  useV2ChatsSidebarPrefs: () => ({
    organize: () => mocks.organize,
    sort: () => "updated",
    manualOrder: () => [],
    seedManualOrder: vi.fn(),
    moveInManualOrder: vi.fn(),
  }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ isPending: false, data: { connections: [] } }),
}))

const agent = (id: string, name: string, kind = "chat") => ({
  id,
  name,
  kind,
  mainThreadId: id,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: new Date("2026-07-20"),
  metadata: {},
  connections: [],
})
const connector = (id: string, title: string) => ({
  id,
  title,
  type: "external",
  status: "active",
  updatedAt: "2026-07-20T12:00:00Z",
  metadata: { provider: "telegram", connector: "Telegram" },
})

describe("V2ThreadList", () => {
  it("keeps Create and sidebar organization reachable on the mobile Chats surface", () => {
    render(() => <V2ThreadList showCreate />)
    expect(screen.getByRole("button", { name: "Create" })).toHaveAttribute(
      "data-variant",
      "compact"
    )
    expect(
      screen.getByRole("button", { name: "Chats sidebar options" })
    ).toBeInTheDocument()
    expect(
      screen.getAllByRole("searchbox", { name: "Search chats" })
    ).toHaveLength(1)
  })
  it("does not add a second Create when the caller owns it", () => {
    render(() => <V2ThreadList />)
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
  })
  it("preserves the customizable search shortcut", () => {
    render(() => <V2ThreadList />)
    expect(
      screen.getByRole("searchbox", { name: "Search chats" })
    ).toHaveAttribute(
      "aria-keyshortcuts",
      shortcutAriaKeyShortcuts(keyboardShortcut("search-chats"))
    )
  })
  it("shows Main, normal agents, and provider connections in the same hierarchy as desktop", () => {
    mocks.agents = [agent("claude", "Claude", "agent_account")]
    mocks.sessions = [...BASE_SESSIONS, connector("tg-mom", "Mom")]
    const { container } = render(() => <V2ThreadList />)
    const names = [...container.querySelectorAll("[data-chat-row-id]")].map(
      (row) => row.getAttribute("aria-label")
    )
    expect(names).toEqual(["Open Main Ditto", "Open Claude", "Open Telegram"])
    expect(screen.getByRole("heading", { name: "Agents" })).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Connections" })
    ).toBeInTheDocument()
    expect(screen.queryByText("External agents")).toBeNull()
    expect(screen.queryByText(/\d+ chats/)).toBeNull()
  })
  it("opens a named agent's real main thread directly on mobile", async () => {
    mocks.agents = [agent("claude-main", "Claude", "mcp")]
    render(() => <V2ThreadList />)
    await fireEvent.click(screen.getByRole("button", { name: "Open Claude" }))
    expect(mocks.openThread).toHaveBeenCalledWith("claude-main")
    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ id: "claude-main" }),
      mocks.agents
    )
    expect(screen.queryByRole("region", { name: "Claude details" })).toBeNull()
  })
  it("keeps Main's actual thread first and opens the Main stream", async () => {
    mocks.sessions = [
      ...BASE_SESSIONS,
      { ...BASE_SESSIONS[0], id: "main", title: "A real main title" },
    ]
    render(() => <V2ThreadList />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Main Ditto" })
    )
    expect(mocks.openMainAgent).toHaveBeenCalledOnce()
    expect(
      screen.getByRole("button", { name: /^A real main title/ })
    ).toBeInTheDocument()
    expect(screen.queryByText("Start a new chat")).toBeNull()
  })
  it("keeps provider folders collapsible with existing preference keys and real DM titles", async () => {
    mocks.sessions = Array.from({ length: 12 }, (_, i) =>
      connector(`tg-${i}`, `Friend ${i}`)
    )
    render(() => <V2ThreadList />)
    const folder = screen.getByRole("button", { name: "Telegram threads" })
    expect(folder).toHaveAttribute("aria-expanded", "false")
    await fireEvent.click(folder)
    expect(folder).toHaveAttribute("aria-expanded", "true")
    expect(
      JSON.parse(
        localStorage.getItem("ditto:sidebar:connector-folder-prefs") || "{}"
      )
    ).toMatchObject({ telegram: true })
    await fireEvent.click(screen.getByRole("button", { name: /^Friend 3\b/ }))
    expect(mocks.openThread).toHaveBeenCalledWith("tg-3")
  })
  it("renders Recents with sources as actual deduplicated thread rows", async () => {
    mocks.organize = "one-list"
    mocks.agents = [agent("helper", "Research")]
    mocks.sessions = [
      {
        ...BASE_SESSIONS[0],
        id: "helper",
        agentId: "helper",
        title: "Launch plan",
      },
    ]
    render(() => <V2ThreadList />)
    const row = screen.getByRole("button", {
      name: /Launch plan.*Research · Main thread/,
    })
    expect(screen.getAllByText("Launch plan")).toHaveLength(1)
    expect(
      screen.queryByRole("button", { name: "Research threads" })
    ).toBeNull()
    await fireEvent.click(row)
    expect(mocks.openThread).toHaveBeenCalledWith("helper")
  })
  it("searches provider metadata across collapsed folders", async () => {
    mocks.sessions = [
      connector("tg-1", "Design group"),
      {
        ...connector("dc-1", "Launch room"),
        metadata: { provider: "discord", connector: "Discord" },
      },
    ]
    localStorage.setItem(
      "ditto:sidebar:connector-folder-prefs",
      JSON.stringify({ telegram: false, discord: false })
    )
    render(() => <V2ThreadList />)
    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Search chats" }),
      { target: { value: "telegram" } }
    )
    expect(
      screen.getByRole("button", { name: /Design group.*Telegram/ })
    ).toBeInTheDocument()
    expect(screen.queryByText("Launch room")).toBeNull()
  })
  it("keeps Search-card rows out of both directory and server results", async () => {
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        ...BASE_SESSIONS[0],
        id: "search-card",
        title: "Search",
        metadata: { searchCard: true },
      },
    ]
    render(() => <V2ThreadList />)
    expect(screen.queryByRole("button", { name: /^Search / })).toBeNull()
    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Search chats" }),
      { target: { value: "Search" } }
    )
    expect(screen.queryByRole("button", { name: /^Search / })).toBeNull()
  })
  it("preserves authoritative unread totals and the unread-only lane", async () => {
    mocks.totalUnread = 234
    mocks.overflow = true
    mocks.unreadSessionIDs = ["chat-1"]
    render(() => <V2ThreadList />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Unread chats, 234 unread" })
    )
    expect(
      screen.getByRole("button", { name: /Roadmap.*Unread/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Telegram/ })).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load more unread" })
    )
    expect(mocks.fetchNextUnreadPage).toHaveBeenCalled()
  })
  it("retains recent and pinned pagination without visible count chips", async () => {
    mocks.overflow = true
    const { container } = render(() => <V2ThreadList />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older chats" })
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older pinned chats" })
    )
    expect(mocks.fetchNextPage).toHaveBeenCalled()
    expect(mocks.fetchNextPinnedPage).toHaveBeenCalled()
    expect(container.querySelector(".v2-connector-folder-count")).toBeNull()
  })
  it("marks streaming and unread contacts even while their folder is collapsed", () => {
    mocks.sessions = [connector("tg-1", "Mom")]
    mocks.streamingSessionIDs = ["tg-1"]
    mocks.unreadSessionIDs = ["tg-1"]
    localStorage.setItem(
      "ditto:sidebar:connector-folder-prefs",
      JSON.stringify({ telegram: false })
    )
    render(() => <V2ThreadList />)
    const row = screen.getByRole("button", { name: "Open Telegram" })
    expect(row).toHaveClass("is-streaming")
    expect(row.querySelector(".v2-chat-contact-row__unread")).not.toBeNull()
    expect(screen.queryByRole("button", { name: /^Mom/ })).toBeNull()
  })
})
