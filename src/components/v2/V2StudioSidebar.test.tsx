vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({ isThreadStreaming: () => false }),
}))
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import V2StudioSidebar from "./V2StudioSidebar"
import {
  clearThreadTitlePending,
  markThreadTitlePending,
} from "@/hooks/useThreadTitlePending"
import {
  activeTemporaryChatID,
  createTemporaryChat,
  resetTemporaryChatsForTests,
  setActiveTemporaryChatID,
  temporaryChats,
} from "@/lib/temporaryChats"

vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({
    appearance: () => ({ theme: "tide-dark" }),
    effectiveTheme: () => "dark",
    setAppearance: vi.fn(),
  }),
}))
vi.mock("./usePinnedFolders", () => ({
  usePinnedFolders: () => ({
    items: () => [],
    isPinned: () => false,
    toggle: vi.fn(),
  }),
}))
vi.mock("./V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({ selectCategory: vi.fn() }),
}))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => <span aria-hidden="true">Connector</span>,
}))
const mocks = vi.hoisted(() => ({
  openPrimary: vi.fn(),
  openThread: vi.fn(),
  openSettings: vi.fn(),
  openNewChat: vi.fn(),
  openChatDirectory: vi.fn(),
  openArchive: vi.fn(),
  returnFromSettings: vi.fn(),
  openTemporaryChats: vi.fn(),
  search: vi.fn(),
  refetchThreads: vi.fn(),
  refetchUnreadThreads: vi.fn(),
  rows: (() => []) as () => Session[],
  surface: "chat",
  pending: false,
  error: false,
  unreadError: false,
  chatSort: (() => "updated") as () => "updated" | "priority" | "manual",
  setChatSort: (() => {}) as (value: "updated" | "priority" | "manual") => void,
  manualOrder: [] as string[],
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.surface,
  returnFromSettings: mocks.returnFromSettings,
}))
vi.mock("@/hooks/activeGraphParam", () => ({ activeGraphAlias: () => "main" }))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => mocks,
}))
vi.mock("./V2ShellNavigationContext", () => ({
  useV2ShellNavigation: () => ({ openQuickSearch: mocks.search }),
}))
vi.mock("./V2ProfileMenu", () => ({
  useV2ProfileIdentity: () => ({
    name: () => "Rowan Ellis",
    detail: () => "@rowan",
    initials: () => "RE",
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => mocks.rows(),
    activeThreadId: () => "pinned",
    isThreadUnread: (row: Session) => row.id === "connected",
    isPending: () => mocks.pending,
    isError: () => mocks.error,
    refetchThreads: mocks.refetchThreads,
    hasNextPage: () => false,
    hasPinnedNextPage: () => false,
    hasUnreadNextPage: () => mocks.unreadError,
    isUnreadError: () => mocks.unreadError,
    isFetchingUnread: () => false,
    isFetchingNextPage: () => false,
    isFetchingPinnedNextPage: () => false,
    isFetchingUnreadNextPage: () => false,
    fetchNextUnreadPage: vi.fn(),
    refetchUnreadThreads: mocks.refetchUnreadThreads,
    unreadSessions: () => mocks.rows().filter((row) => row.id === "connected"),
    threadActivityAt: (row: Session) => row.lastActivityAt,
  }),
}))
vi.mock("@/hooks/useV2ChatsSidebarPrefs", () => ({
  useV2ChatsSidebarPrefs: () => ({
    sort: mocks.chatSort,
    setSort: mocks.setChatSort,
    manualOrder: () => mocks.manualOrder,
  }),
}))
vi.mock("@/hooks/useTemporaryChatsStore", () => ({
  useTemporaryChatsStore: () => {},
}))
vi.mock("./V2ThreadRowMenu", () => ({
  default: (props: { session: Session }) => (
    <button aria-label={`Chat actions for ${props.session.title}`}>
      Actions
    </button>
  ),
}))

const session = (id: string, extra: Partial<Session> = {}): Session => ({
  id,
  type: "chat",
  title: id,
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-09-21T12:00:00Z",
  updatedAt: "2026-09-21T12:00:00Z",
  ...extra,
})
beforeEach(() => {
  vi.clearAllMocks()
  clearThreadTitlePending()
  mocks.surface = "chat"
  resetTemporaryChatsForTests()
  mocks.pending = false
  mocks.error = false
  mocks.unreadError = false
  const [chatSort, setChatSort] = createSignal<
    "updated" | "priority" | "manual"
  >("updated")
  mocks.chatSort = chatSort
  mocks.setChatSort = setChatSort
  mocks.manualOrder = []
  mocks.rows = () => [
    session("pinned", { pinned: true, lastActivityAt: "2026-09-21T12:00:00Z" }),
    session("recent", { lastActivityAt: "2026-09-21T11:00:00Z" }),
    session("connected", {
      type: "external",
      metadata: { provider: "slack" },
      lastActivityAt: "2026-09-21T10:00:00Z",
    }),
    session("archived", { status: "archived" }),
  ]
})
afterEach(() => {
  cleanup()
  resetTemporaryChatsForTests()
})

describe("Studio sidebar live navigation", () => {
  it("keeps pins separate, shows connected chats in activity history, and routes to their actual IDs", async () => {
    const navigate = vi.fn()
    render(() => <V2StudioSidebar onNavigate={navigate} />)
    expect(
      within(screen.getByRole("region", { name: "Pinned" })).getByRole(
        "button",
        { name: "pinned" }
      )
    ).toHaveAttribute("aria-current", "page")
    expect(
      within(screen.getByRole("region", { name: "Latest activity" })).getByRole(
        "button",
        { name: "recent" }
      )
    ).toBeVisible()
    const connected = within(
      screen.getByRole("region", { name: "Latest activity" })
    ).getByRole("button", { name: /connected on slack, unread$/ })
    expect(connected).toHaveTextContent("Unread")
    expect(
      screen.queryByRole("region", { name: "Connected conversations" })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "archived" })).toBeNull()
    await fireEvent.click(connected)
    expect(mocks.openThread).toHaveBeenCalledWith("connected")
    expect(navigate).toHaveBeenCalledOnce()
  })
  it("sorts chat history by activity and lets unread-first reorder it", async () => {
    const now = Date.now()
    const [rows, setRows] = createSignal([
      session("read-new", {
        updatedAt: new Date(now).toISOString(),
        lastActivityAt: new Date(now - 60_000).toISOString(),
      }),
      session("connected", {
        type: "external",
        metadata: { provider: "slack" },
        updatedAt: new Date(now - 60_000).toISOString(),
        lastActivityAt: new Date(now - 120_000).toISOString(),
      }),
      session("read-old", {
        updatedAt: new Date(now - 120_000).toISOString(),
        lastActivityAt: new Date(now - 180_000).toISOString(),
      }),
    ])
    mocks.rows = rows
    render(() => <V2StudioSidebar />)

    const activity = screen.getByRole("region", { name: "Latest activity" })
    const ids = () =>
      within(activity)
        .getAllByRole("button")
        .filter((button) => button.hasAttribute("data-chat-thread-id"))
        .map((button) => button.getAttribute("data-chat-thread-id"))
    expect(ids()).toEqual(["read-new", "connected", "read-old"])

    await fireEvent.pointerDown(
      screen.getByRole("button", { name: "Chat navigation options" }),
      { pointerType: "mouse", button: 0 }
    )
    await fireEvent.keyDown(
      await screen.findByRole("menuitemradio", { name: "Unread first" }),
      { key: "Enter" }
    )
    expect(mocks.chatSort()).toBe("priority")
    const unreadFirst = await screen.findByRole("region", {
      name: "Unread first",
    })
    expect(
      within(unreadFirst)
        .getAllByRole("button")
        .filter((button) => button.hasAttribute("data-chat-thread-id"))
        .map((button) => button.getAttribute("data-chat-thread-id"))
    ).toEqual(["connected", "read-new", "read-old"])

    setRows(rows().map((row) => ({ ...row })))
    expect(
      within(screen.getByRole("region", { name: "Unread first" })).getByRole(
        "button",
        { name: /connected on slack, unread/ }
      )
    ).toBeVisible()
    expect(
      screen.queryByRole("region", { name: "Connected conversations" })
    ).toBeNull()
  })
  it("keeps all primary destinations plus working create, search and account controls", async () => {
    render(() => <V2StudioSidebar />)
    const nav = screen.getByRole("navigation", { name: "Primary navigation" })
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"))
    ).toEqual([
      "/",
      "/files/recents",
      "/ai/agents",
      "/connections/apps",
      "/friends",
    ])
    await fireEvent.click(within(nav).getByRole("link", { name: /Folders/ }))
    expect(mocks.openPrimary).toHaveBeenCalledWith("files")
    await fireEvent.click(screen.getByRole("button", { name: "New chat" }))
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    await fireEvent.click(screen.getByRole("button", { name: "Search" }))
    expect(mocks.search).toHaveBeenCalledOnce()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Rowan Ellis account settings" })
    )
    expect(mocks.openSettings).toHaveBeenCalledWith("general")
  })
  it("keeps Settings on other surfaces and turns it into Back on Settings", async () => {
    render(() => <V2StudioSidebar />)
    const settings = screen.getByRole("button", { name: "Settings" })
    expect(settings).toHaveAttribute("title", "Settings")
    await fireEvent.click(settings)
    expect(mocks.openSettings).toHaveBeenCalledOnce()
    expect(mocks.returnFromSettings).not.toHaveBeenCalled()

    cleanup()
    mocks.surface = "settings"
    render(() => <V2StudioSidebar />)
    const back = screen.getByRole("button", { name: /Back/ })
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull()
    await fireEvent.click(back)
    expect(mocks.returnFromSettings).toHaveBeenCalledOnce()
    expect(mocks.openSettings).toHaveBeenCalledOnce()
  })
  it.each(["files", "ai", "connections", "friends", "settings"])(
    "keeps primary navigation available without unrelated chat history on %s",
    (surface) => {
      mocks.surface = surface
      render(() => <V2StudioSidebar />)
      expect(
        screen.getByRole("navigation", { name: "Primary navigation" })
      ).toBeVisible()
      expect(
        screen.queryByRole("region", { name: "Latest activity" })
      ).toBeNull()
      expect(screen.queryByRole("region", { name: "Unread first" })).toBeNull()
      expect(screen.getByRole("link", { name: "Chats" })).toBeVisible()
    }
  )
  it("retains row nodes and focused actions when a background refresh replaces session objects", () => {
    const [rows, setRows] = createSignal(mocks.rows())
    mocks.rows = rows
    render(() => <V2StudioSidebar />)
    const row = screen.getByRole("button", { name: "recent" })
    row.focus()
    setRows(
      rows().map((value) =>
        value.id === "recent"
          ? { ...value, lastActivityAt: "2026-09-21T11:01:00Z" }
          : { ...value }
      )
    )
    expect(screen.getByRole("button", { name: "recent" })).toBe(row)
    expect(row).toHaveFocus()
  })
  it("shows pending titles and resolves them without replacing the focused row", () => {
    const [rows, setRows] = createSignal([
      session("naming", { title: "New Thread" }),
    ])
    mocks.rows = rows
    markThreadTitlePending("naming", "Help plan the launch")
    render(() => <V2StudioSidebar />)
    const row = screen.getByRole("button", { name: "New Thread" })
    row.focus()
    expect(within(row).getByLabelText("Naming this chat…")).toHaveAttribute(
      "aria-busy",
      "true"
    )
    expect(within(row).queryByText("New Thread")).toBeNull()
    setRows([session("naming", { title: "Launch plan" })])
    expect(screen.getByRole("button", { name: "Launch plan" })).toBe(row)
    expect(within(row).getByText("Launch plan")).toBeVisible()
    expect(within(row).queryByLabelText("Naming this chat…")).toBeNull()
    expect(row).toHaveFocus()
  })
  it("shows failed fetching distinctly from an empty collection and retries through the real hook", async () => {
    mocks.rows = () => []
    mocks.error = true
    render(() => <V2StudioSidebar />)
    expect(screen.getByText("Couldn’t load chats.")).toHaveAttribute(
      "role",
      "status"
    )
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.refetchThreads).toHaveBeenCalledOnce()
  })
  it("retries a failed unread page through its own unread query", async () => {
    mocks.unreadError = true
    mocks.setChatSort("priority")
    render(() => <V2StudioSidebar />)
    const retry = await screen.findByRole("button", {
      name: "Retry loading unread chats",
    })
    await fireEvent.click(retry)
    expect(mocks.refetchUnreadThreads).toHaveBeenCalledOnce()
    expect(mocks.refetchThreads).not.toHaveBeenCalled()
  })
  it("keeps temporary history, starting a new draft, reopening and deleting connected to the real local store", async () => {
    mocks.surface = "temporary"
    const chat = createTemporaryChat()
    setActiveTemporaryChatID(null)
    render(() => <V2StudioSidebar mobile />)
    const history = screen.getByRole("region", { name: "Temporary chats" })
    await fireEvent.click(
      within(history).getByRole("button", { name: /Temporary chat.*left/ })
    )
    expect(activeTemporaryChatID()).toBe(chat.id)
    expect(mocks.openTemporaryChats).toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "New temporary chat" })
    )
    expect(activeTemporaryChatID()).toBeNull()
    expect(mocks.openTemporaryChats).toHaveBeenLastCalledWith({ focus: true })
    await fireEvent.click(
      within(history).getByRole("button", { name: /Delete temporary chat/ })
    )
    expect(temporaryChats()).toHaveLength(0)
    await fireEvent.click(screen.getByRole("button", { name: "Back to chats" }))
    expect(mocks.openChatDirectory).toHaveBeenCalledOnce()
  })
  it("keeps all primary destinations named when the sidebar collapses", () => {
    render(() => <V2StudioSidebar collapsed />)
    const nav = screen.getByRole("navigation", { name: "Primary navigation" })
    for (const label of [
      "Chats",
      "Folders",
      "Agents & AI",
      "Connections",
      "Friends",
    ]) {
      expect(within(nav).getByRole("link", { name: label })).toHaveAttribute(
        "aria-label",
        label
      )
    }
  })
})
