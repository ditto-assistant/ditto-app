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
  rows: (() => []) as () => Session[],
  surface: "chat",
  pending: false,
  error: false,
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
    isFetchingNextPage: () => false,
    isFetchingPinnedNextPage: () => false,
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
  mocks.rows = () => [
    session("pinned", { pinned: true }),
    session("recent"),
    session("connected", { type: "external", metadata: { provider: "slack" } }),
    session("archived", { status: "archived" }),
  ]
})
afterEach(() => {
  cleanup()
  resetTemporaryChatsForTests()
})

describe("Studio sidebar live navigation", () => {
  it("groups real sessions and routes every chat to its actual ID", async () => {
    const navigate = vi.fn()
    render(() => <V2StudioSidebar onNavigate={navigate} />)
    expect(
      within(screen.getByRole("region", { name: "Pinned" })).getByRole(
        "button",
        { name: "pinned" }
      )
    ).toHaveAttribute("aria-current", "page")
    expect(
      within(screen.getByRole("region", { name: "Recent chats" })).getByRole(
        "button",
        { name: "recent" }
      )
    ).toBeVisible()
    const connected = within(
      screen.getByRole("region", { name: "Connected conversations" })
    ).getByRole("button", { name: /connected on slack, unread$/ })
    expect(connected).toHaveTextContent("Unread")
    expect(screen.queryByRole("button", { name: "archived" })).toBeNull()
    await fireEvent.click(connected)
    expect(mocks.openThread).toHaveBeenCalledWith("connected")
    expect(navigate).toHaveBeenCalledOnce()
  })
  it("switches from recency to app-grouped chat navigation", async () => {
    mocks.rows = () => [
      session("pinned", { pinned: true }),
      session("recent"),
      session("slack-one", {
        type: "external",
        metadata: { provider: "slack" },
      }),
      session("slack-two", {
        type: "external",
        metadata: { provider: "slack" },
      }),
      session("telegram", {
        type: "external",
        metadata: { provider: "telegram" },
      }),
    ]
    render(() => <V2StudioSidebar />)

    expect(screen.getByRole("button", { name: "Recent" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await fireEvent.click(screen.getByRole("button", { name: "Apps" }))

    expect(screen.queryByRole("region", { name: "Recent chats" })).toBeNull()
    expect(
      screen.queryByRole("region", { name: "Connected conversations" })
    ).toBeNull()
    expect(
      within(screen.getByRole("region", { name: "Ditto" })).getByRole(
        "button",
        { name: "recent" }
      )
    ).toBeVisible()
    const slack = screen.getByRole("region", { name: "Slack" })
    expect(
      within(slack).getByRole("button", { name: "slack-one on slack" })
    ).toBeVisible()
    expect(
      within(screen.getByRole("region", { name: "Telegram" })).getByRole(
        "button",
        { name: /telegram on telegram/ }
      )
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Apps" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByRole("region", { name: "Pinned" })).toBeVisible()

    const collapseSlack = within(slack).getByRole("button", {
      name: "Collapse Slack chats",
    })
    expect(collapseSlack).toHaveAttribute("aria-expanded", "true")
    await fireEvent.click(collapseSlack)
    expect(collapseSlack).toHaveAttribute("aria-expanded", "false")
    expect(
      within(slack).queryByRole("button", { name: "slack-one on slack" })
    ).toBeNull()
    expect(
      within(screen.getByRole("region", { name: "Telegram" })).getByRole(
        "button",
        { name: /telegram on telegram/ }
      )
    ).toBeVisible()
    await fireEvent.click(
      within(slack).getByRole("button", { name: "Expand Slack chats" })
    )
    expect(
      within(slack).getByRole("button", { name: "slack-one on slack" })
    ).toBeVisible()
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
      expect(screen.queryByRole("region", { name: "Recent chats" })).toBeNull()
      expect(
        screen.queryByRole("region", { name: "Connected conversations" })
      ).toBeNull()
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
      rows().map((value) => ({ ...value, updatedAt: "2026-09-21T12:01:00Z" }))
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
