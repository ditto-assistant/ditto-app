import { flush } from "solid-js"
const chatSectionsState = vi.hoisted(() => ({
  available: true,
  sections: [] as {
    id: string
    name: string
    position: number
    threadIds: string[]
  }[],
  created: 0,
}))
vi.mock("@/hooks/useChatSections", async () => {
  const { createSignal } = await import("solid-js")
  const [version, setVersion] = createSignal(0)
  const bump = () => setVersion((value) => value + 1)
  return {
    useChatSections: () => ({
      sections: () => (version(), [...chatSectionsState.sections]),
      available: () => chatSectionsState.available,
      sectionOf: (threadId: string) => (
        version(),
        chatSectionsState.sections.find((section) =>
          section.threadIds.includes(threadId)
        )
      ),
      create: async (name: string) => {
        const section = {
          id: `section-${++chatSectionsState.created}`,
          name,
          position: chatSectionsState.sections.length,
          threadIds: [],
        }
        chatSectionsState.sections.push(section)
        bump()
        return section
      },
      // Replace, never mutate: the real hook writes new objects through the
      // query cache, and the rail keys sections by identity.
      rename: async (id: string, name: string) => {
        chatSectionsState.sections = chatSectionsState.sections.map((section) =>
          section.id === id ? { ...section, name } : section
        )
        bump()
      },
      remove: async (id: string) => {
        chatSectionsState.sections = chatSectionsState.sections.filter(
          (section) => section.id !== id
        )
        bump()
      },
      file: async (id: string, threadId: string) => {
        for (const section of chatSectionsState.sections)
          section.threadIds = section.threadIds.filter((t) => t !== threadId)
        chatSectionsState.sections
          .find((section) => section.id === id)
          ?.threadIds.push(threadId)
        bump()
      },
      unfile: async (threadId: string) => {
        for (const section of chatSectionsState.sections)
          section.threadIds = section.threadIds.filter((t) => t !== threadId)
        bump()
      },
    }),
  }
})
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({ isThreadStreaming: () => false }),
}))
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import type { ChatAgent } from "@/api/chatAgents"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { FLAG_APPS, FLAG_NOTIFICATIONS } from "@/api/features"
import V2StudioSidebar from "./V2StudioSidebar"
vi.mock("./V2BotSidebar", () => ({
  default: () => (
    <nav aria-label="Bots">
      <button>Main Ditto</button>
    </nav>
  ),
}))
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"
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

// The Workflows item's suggestion count has its own tests; it reads the
// account's suggestions, which this suite does not set up.
vi.mock("@/components/workflows/WorkflowsNavCount", () => ({
  SettingsNavCount: () => null,
}))

vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({
    appearance: () => ({ theme: "tide-dark" }),
    effectiveTheme: () => "dark",
    setAppearance: vi.fn(),
  }),
}))
vi.mock("./V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({ selectCategory: vi.fn() }),
}))
vi.mock("./V2ChatContactsSidebar", () => ({
  default: () => (
    <nav aria-label="Dittos and chats">
      <button>Main Ditto</button>
      <button>Research agent</button>
    </nav>
  ),
}))
vi.mock("./V2AgentRowMenu", () => ({
  default: (props: { agentName: string }) => (
    <button aria-label={`Ditto actions for ${props.agentName}`}>Actions</button>
  ),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: 10 },
  useModal: () => ({
    createOpenHandler: mocks.createOpenHandler,
    getModalState: () => undefined,
  }),
}))
vi.mock("./V2FilesSurface", () => ({
  V2FilesSidebarDirectory: () => <nav aria-label="File folders" />,
}))
const codeView = vi.hoisted(() => ({ value: "tasks" as "tasks" | "code" }))
vi.mock("@/components/code/V2CodeSidebarPanel", () => ({
  V2CodeSidebarPanel: () => <nav aria-label="Code tasks">code tasks</nav>,
}))
const mocks = vi.hoisted(() => ({
  liveRemoteIds: [] as string[],
  openPrimary: vi.fn(),
  createOpenHandler: vi.fn(),
  openEditor: vi.fn(),
  setEditingSession: vi.fn(),
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
  openSettings: vi.fn(),
  openNewChat: vi.fn(),
  mainDraftWritesMain: (() => false) as () => boolean,
  openChatDirectory: vi.fn(),
  openArchive: vi.fn(),
  returnFromSettings: vi.fn(),
  openTemporaryChats: vi.fn(),
  showAllChats: vi.fn(),
  search: vi.fn(),
  refetchThreads: vi.fn(),
  scopedCalls: [] as string[],
  scopedRows: {} as Record<string, Session[]>,
  scopedHasMore: new Set<string>(),
  fetchScoped: vi.fn(),
  avatarPaths: [] as string[],
  avatarUrls: new WeakMap<Blob, string>(),
  agents: [] as ChatAgent[],
  rows: (() => []) as () => Session[],
  surface: "chat",
  readSurface: undefined as (() => string) | undefined,
  readTab: () => "general" as SettingsSurfaceTab,
  featureVersion: (): number => 0,
  featureFlags: {} as Record<string, boolean>,
  cachedFeatures: vi.fn(),
  devVisible: false,
  pending: false,
  error: false,
  counts: (() => null) as () => null | {
    total: number
    pinnedTotal: number
    unreadTotal: number
    unreadMessages: number
    agentsTotal: number
    providers: { provider: string; total: number }[]
  },
}))
vi.mock("@/api/connectors", () => ({
  fetchConnectorAvatar: (path: string | ((uid: string) => string)) => {
    const url = typeof path === "string" ? path : path("viewer")
    mocks.avatarPaths.push(url)
    const blob = new Blob(["photo"], { type: "image/png" })
    mocks.avatarUrls.set(
      blob,
      url.includes("user:42") ? "blob:telegram-dm" : "blob:telegram-group"
    )
    return Promise.resolve({ ok: blob })
  },
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  agentTasksView: () => codeView.value,
  mainSurface: () => mocks.readSurface?.() ?? mocks.surface,
  settingsSurfaceTab: () => mocks.readTab(),
  returnFromSettings: mocks.returnFromSettings,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "sidebar-user" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () => mocks.featureFlags[key] === true,
  useFeatures: () => ({
    get dataUpdatedAt() {
      return mocks.featureVersion()
    },
    get data() {
      throw new Error("Settings navigation must use the feature cache")
    },
  }),
}))
vi.mock("@tanstack/solid-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/solid-query")>()),
  useQueryClient: () => ({ getQueryData: mocks.cachedFeatures }),
}))
vi.mock("@/lib/apiBase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/apiBase")>()),
  isDevSettingsTabVisible: () => mocks.devVisible,
}))
vi.mock("@/hooks/activeGraphParam", () => ({ activeGraphAlias: () => "main" }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => undefined,
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  useChatAgentDirectory: () => ({
    agents: () => mocks.agents,
    isPending: () => false,
    isFetching: () => false,
    isError: () => false,
    hasNextPage: () => false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => mocks,
}))
vi.mock("@/hooks/useV2ChatsSidebarPrefs", () => ({
  showAllV2Chats: mocks.showAllChats,
}))
vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: (options: {
    provider: () => string
    agentId?: () => string
    enabled?: () => boolean
  }) => ({
    sessions: () => {
      if (!options.enabled?.()) return []
      const scope = options.agentId?.() || options.provider()
      mocks.scopedCalls.push(scope)
      return mocks.scopedRows[scope] ?? []
    },
    isPending: () => false,
    isFetching: () => false,
    isError: () => false,
    hasNextPage: () =>
      mocks.scopedHasMore.has(options.agentId?.() || options.provider()),
    fetchNextPage: () =>
      mocks.fetchScoped(options.agentId?.() || options.provider()),
    refetch: vi.fn(),
    isSearchPending: () => false,
  }),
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
    setEditingSession: mocks.setEditingSession,
    sidebarAgents: () => mocks.agents,
    sidebarCounts: () => mocks.counts(),
    activeThreadId: () => "pinned",
    isThreadUnread: (row: Session) => row.id === "connected" || !!row.unread,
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
  mocks.liveRemoteIds = []
  clearPendingAgentThread()
  flush()
  codeView.value = "tasks"
  localStorage.removeItem("ditto.v2.studioRail")
  chatSectionsState.available = true
  chatSectionsState.sections = []
  chatSectionsState.created = 0
  vi.clearAllMocks()
  mocks.createOpenHandler.mockReturnValue(mocks.openEditor)
  mocks.openSettings.mockReset()
  clearThreadTitlePending()
  flush()
  mocks.surface = "chat"
  mocks.mainDraftWritesMain = () => false
  mocks.readSurface = undefined
  mocks.readTab = () => "general"
  mocks.featureVersion = () => 0
  mocks.featureFlags = {}
  mocks.cachedFeatures.mockImplementation(() => ({
    features: mocks.featureFlags,
  }))
  mocks.devVisible = false
  resetTemporaryChatsForTests()
  flush()
  mocks.pending = false
  mocks.error = false
  mocks.counts = () => null
  mocks.scopedCalls = []
  mocks.scopedRows = {}
  mocks.scopedHasMore = new Set()
  mocks.fetchScoped.mockReset()
  mocks.avatarPaths = []
  mocks.agents = []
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
  flush()
})

describe("Studio sidebar live navigation", () => {
  it("keeps the organize menu beside New chat, whether or not chats are pinned", async () => {
    // Desktop panel: like Code's New task row, the menu is always visible in
    // the New chat row rather than on a hover-only section header.
    const toolbar = () =>
      document.querySelector<HTMLElement>(".v2-studio-panel-toolbar")!
    render(() => <V2StudioSidebar />)
    expect(
      within(toolbar()).getByRole("button", { name: "New chat" })
    ).toBeInTheDocument()
    expect(
      within(toolbar()).getByRole("button", {
        name: "Chat navigation options",
      })
    ).toBeInTheDocument()
    expect(
      screen.getAllByRole("button", { name: "Chat navigation options" })
    ).toHaveLength(1)
    const pinned = screen.getByRole("region", { name: "Pinned" })
    expect(
      within(pinned).queryByRole("button", { name: "Chat navigation options" })
    ).toBeNull()
    cleanup()

    mocks.rows = () => [session("recent")]
    render(() => <V2StudioSidebar />)
    expect(screen.queryByRole("region", { name: "Pinned" })).toBeNull()
    expect(
      within(toolbar()).getByRole("button", {
        name: "Chat navigation options",
      })
    ).toBeInTheDocument()
    expect(
      screen.getAllByRole("button", { name: "Chat navigation options" })
    ).toHaveLength(1)
  })
  it("keeps the organize menu on the chats section in the phone drawer", () => {
    render(() => <V2StudioSidebar mobile />)
    const chats = within(
      document.querySelector<HTMLElement>(".v2-studio-sidebar-scroll")!
    ).getByRole("region", { name: "Bots" })
    expect(
      within(chats).getByRole("button", { name: "Chat navigation options" })
    ).toBeInTheDocument()
  })
  it("folds a section and remembers it across a remount", async () => {
    render(() => <V2StudioSidebar />)
    const toggle = screen.getByRole("button", { name: "Collapse Pinned" })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    await fireEvent.click(toggle)
    flush()
    expect(
      screen.getByRole("button", { name: "Expand Pinned" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("button", { name: "pinned" })).toBeNull()
    cleanup()

    render(() => <V2StudioSidebar />)
    expect(
      screen.getByRole("button", { name: "Expand Pinned" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.getByRole("button", { name: "Collapse Bots" })
    ).toHaveAttribute("aria-expanded", "true")
  })
  it("creates a section from the organize menu and names it in place", async () => {
    const press = async (element: Element) => {
      await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.click(element)
      flush()
    }
    render(() => <V2StudioSidebar />)
    await press(screen.getByRole("button", { name: "Chat navigation options" }))
    await press(await screen.findByRole("menuitem", { name: "New section" }))
    const field = await screen.findByRole("textbox", { name: "Section name" })
    expect(field).toHaveValue("New section")
    await fireEvent.input(field, { target: { value: "Launch week" } })
    flush()
    await fireEvent.keyDown(field, { key: "Enter" })
    flush()
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Launch week" })).toBeVisible()
    )
    expect(chatSectionsState.sections[0]?.name).toBe("Launch week")
    // Sections sit between Pinned and the chats list.
    const order = Array.from(
      document.querySelectorAll("[data-section-id]")
    ).map((node) => node.getAttribute("data-section-id"))
    expect(order).toEqual(["pinned", "custom:section-1", "chats"])
  })
  it("shows a filed chat only in its section", async () => {
    chatSectionsState.sections = [
      { id: "work", name: "Work", position: 0, threadIds: ["recent"] },
    ]
    render(() => <V2StudioSidebar />)
    const work = screen.getByRole("region", { name: "Work" })
    expect(within(work).getByRole("button", { name: "recent" })).toBeVisible()
    expect(
      within(
        document.querySelector('[data-section-id="chats"]') as HTMLElement
      ).queryByRole("button", { name: "recent" })
    ).toBeNull()
  })
  it("offers no sections on a backend without them", async () => {
    chatSectionsState.available = false
    const press = async (element: Element) => {
      await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.click(element)
      flush()
    }
    render(() => <V2StudioSidebar />)
    await press(screen.getByRole("button", { name: "Chat navigation options" }))
    await screen.findByRole("menuitem", { name: /Sort chats by/ })
    expect(screen.queryByRole("menuitem", { name: "New section" })).toBeNull()
  })
  it("keeps all primary destinations plus working create, search and account controls", async () => {
    render(() => <V2StudioSidebar />)
    const nav = screen.getByRole("navigation", { name: "Primary navigation" })
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"))
    ).toEqual(["/", "/code", "/files/recents", "/ai/agents"])
    expect(within(nav).getByRole("button", { name: "More" })).toBeVisible()
    await fireEvent.click(within(nav).getByRole("link", { name: /Library/ }))
    flush()
    expect(mocks.openPrimary).toHaveBeenCalledWith("files")
    // New chat and Search belong to the context panel; the rail keeps only
    // destinations, Settings and the account.
    const pane = document.getElementById("v2-desktop-context-pane")!
    expect(nav).not.toContainElement(
      screen.getByRole("button", { name: "New chat" })
    )
    await fireEvent.click(
      within(pane).getByRole("button", { name: "New chat" })
    )
    flush()
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    const search = within(pane).getByRole("button", { name: "Search" })
    expect(search.closest(".v2-studio-panel-head")).not.toBeNull()
    await fireEvent.click(search)
    flush()
    expect(mocks.search).toHaveBeenCalledOnce()
    expect(nav).toContainElement(
      screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
    )
    await fireEvent.pointerDown(
      screen.getByRole("button", { name: "Account menu for Rowan Ellis" }),
      { pointerType: "mouse", button: 0 }
    )
    flush()
    {
      // Kobalte selects on pointer up, not on click.
      const item = await screen.findByRole("menuitem", { name: "Account" })
      await fireEvent.pointerDown(item, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.pointerUp(item, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.click(item)
      flush()
    }
    expect(mocks.openSettings).toHaveBeenCalledWith("general")
  })
  it("keeps Settings on other surfaces and turns it into Exit settings on Settings", async () => {
    render(() => <V2StudioSidebar />)
    const settings = screen.getByRole("button", { name: "Settings" })
    expect(settings).toHaveAttribute("title", "Settings")
    await fireEvent.click(settings)
    flush()
    expect(mocks.openSettings).toHaveBeenCalledOnce()
    expect(mocks.returnFromSettings).not.toHaveBeenCalled()

    cleanup()
    mocks.surface = "settings"
    render(() => <V2StudioSidebar />)
    const back = screen.getByRole("button", { name: "Exit settings" })
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull()
    await fireEvent.click(back)
    flush()
    expect(mocks.returnFromSettings).toHaveBeenCalledOnce()
    expect(mocks.openSettings).toHaveBeenCalledOnce()
  })
  it.each(["files", "ai", "connections"])(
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
      expect(screen.queryByRole("region", { name: "Ditto" })).toBeNull()
      expect(screen.queryByRole("region", { name: "Slack" })).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Chat navigation options" })
      ).toBeNull()
      expect(screen.getByRole("link", { name: "Chats" })).toBeVisible()
    }
  )
  it.each([
    ["friends", "Friends"],
    ["memories", "Library"],
    ["chat", "Chats"],
  ])(
    "titles the desktop context panel for %s and shows chats everywhere but the Library",
    (surface, title) => {
      mocks.surface = surface
      render(() => <V2StudioSidebar />)
      const pane = document.getElementById("v2-desktop-context-pane")!
      expect(pane).toHaveAccessibleName(title)
      expect(within(pane).getByRole("heading", { name: title })).toBeVisible()
      const history = within(pane).queryByRole("button", {
        name: "Chat navigation options",
      })
      if (title === "Library") expect(history).toBeNull()
      else expect(history).toBeVisible()
    }
  )
  it("shows the Code panel for Code mode and the Library for the Tasks folder", () => {
    mocks.surface = "agent-tasks"
    codeView.value = "code"
    const { unmount } = render(() => <V2StudioSidebar />)
    const pane = document.getElementById("v2-desktop-context-pane")!
    expect(pane).toHaveAccessibleName("Code")
    expect(
      within(pane).getByRole("navigation", { name: "Code tasks" })
    ).toBeVisible()
    expect(
      within(pane).queryByRole("button", { name: "Chat navigation options" })
    ).toBeNull()
    const nav = screen.getByRole("navigation", { name: "Primary navigation" })
    expect(within(nav).getByRole("link", { name: "Code" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    unmount()

    codeView.value = "tasks"
    render(() => <V2StudioSidebar />)
    expect(
      document.getElementById("v2-desktop-context-pane")
    ).toHaveAccessibleName("Library")
  })
  it("shows the folder directory only for desktop Files surfaces and preserves it while collapsed", () => {
    const [surface, setSurface] = createSignal("files")
    const [collapsed, setCollapsed] = createSignal(false)
    mocks.readSurface = surface
    render(() => <V2StudioSidebar collapsed={collapsed()} />)
    const folders = screen.getByRole("navigation", { name: "File folders" })
    for (const destination of ["files", "memories", "agent-tasks"]) {
      setSurface(destination)
      flush()
      expect(screen.getByRole("navigation", { name: "File folders" })).toBe(
        folders
      )
      expect(
        screen.getByRole("navigation", { name: "Primary navigation" })
      ).toBeVisible()
      expect(screen.getByRole("button", { name: "Settings" })).toBeVisible()
    }
    setCollapsed(true)
    flush()
    expect(folders).toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "File folders" })
    ).toBeNull()
    setCollapsed(false)
    flush()
    expect(screen.getByRole("navigation", { name: "File folders" })).toBe(
      folders
    )
    for (const destination of [
      "chat",
      "new-chat",
      "ai",
      "settings",
      "connections",
      "friends",
    ]) {
      setSurface(destination)
      flush()
      expect(
        screen.queryByRole("navigation", { name: "File folders" })
      ).toBeNull()
    }
    // The phone drawer is its own layout (desktop and mobile are separate
    // sidebar instances) and never shows the folder directory.
    cleanup()
    setSurface("files")
    flush()
    render(() => <V2StudioSidebar mobile />)
    expect(
      screen.getByRole("navigation", { name: "Primary navigation" })
    ).toBeVisible()
    expect(
      screen.queryByRole("navigation", { name: "File folders" })
    ).toBeNull()
  })
  it("shows the gated Settings sections in the desktop context panel beside the rail and routes tabs", async () => {
    mocks.surface = "settings"
    const navigate = vi.fn()
    render(() => <V2StudioSidebar onNavigate={navigate} />)
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    const account = within(navigation).getByRole("tab", { name: "Profile" })
    expect(account).toHaveAttribute("id", "studio-settings-tab-general")
    expect(account).toHaveAttribute("aria-selected", "true")
    expect(account).toHaveAttribute("aria-controls", "studio-settings-content")
    expect(account).toHaveAttribute("tabindex", "0")
    const pane = document.getElementById("v2-desktop-context-pane")!
    expect(pane).toHaveAccessibleName("Settings")
    expect(pane).toContainElement(navigation)
    const rail = screen.getByRole("navigation", { name: "Primary navigation" })
    expect(rail).toBeVisible()
    expect(rail).not.toContainElement(navigation)
    for (const link of within(rail).getAllByRole("link"))
      expect(link).not.toHaveAttribute("aria-current")
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
    expect(screen.queryByRole("region", { name: "Recent chats" })).toBeNull()
    for (const name of ["Notifications", "Dev", "Agents", "Connectors"]) {
      expect(within(navigation).queryByRole("tab", { name })).toBeNull()
    }
    expect(mocks.cachedFeatures).toHaveBeenCalledWith([
      "features",
      "sidebar-user",
    ])
    await fireEvent.click(
      within(navigation).getByRole("tab", { name: "Keyboard" })
    )
    flush()
    expect(mocks.openSettings).toHaveBeenCalledWith("keyboard")
    expect(navigate).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "Exit settings" })).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
    ).toBeVisible()
  })
  it("updates gated tabs from the feature cache without replacing focused Settings rows", () => {
    mocks.surface = "settings"
    const [version, setVersion] = createSignal(0)
    mocks.featureVersion = version
    render(() => <V2StudioSidebar />)
    const appearance = screen.getByRole("tab", { name: "Appearance" })
    appearance.focus()
    mocks.featureFlags = {
      [FLAG_APPS]: true,
      [FLAG_NOTIFICATIONS]: true,
    }
    mocks.devVisible = true
    setVersion(1)
    flush()
    expect(screen.getByRole("tab", { name: "Notifications" })).toBeVisible()
    expect(screen.getByRole("tab", { name: "Dev" })).toBeVisible()
    expect(screen.getByRole("tab", { name: "Appearance" })).toBe(appearance)
    expect(appearance).toHaveFocus()
  })
  it("retains the mounted primary navigation, history and account when entering and leaving Settings", async () => {
    const [surface, setSurface] = createSignal("chat")
    mocks.readSurface = surface
    mocks.rows = () => [session("recent", { pinned: true })]
    render(() => <V2StudioSidebar />)
    const primary = screen.getByRole("navigation", {
      name: "Primary navigation",
    })
    const recent = screen.getByRole("button", { name: "recent" })
    const profile = screen.getByRole("button", {
      name: "Account menu for Rowan Ellis",
    })
    const context = recent.closest(".v2-studio-sidebar-scroll") as HTMLElement
    context.scrollTop = 120
    setSurface("settings")
    flush()
    // The rail stays put; only the context panel switches to Settings.
    expect(primary).toBeVisible()
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBe(
      primary
    )
    expect(recent).not.toBeVisible()
    expect(
      screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
    ).toBe(profile)
    setSurface("chat")
    flush()
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBe(
      primary
    )
    expect(screen.getByRole("button", { name: "recent" })).toBe(recent)
    expect(context.scrollTop).toBe(120)
    expect(
      screen.queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
  })
  it("keeps Settings tabs keyboard navigable in the desktop panel", async () => {
    mocks.surface = "settings"
    const [tab, setTab] = createSignal<SettingsSurfaceTab>("general")
    mocks.readTab = tab
    mocks.openSettings.mockImplementation(setTab)
    render(() => <V2StudioSidebar />)
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    expect(navigation).toHaveAttribute("aria-orientation", "vertical")
    const tabs = within(navigation).getAllByRole("tab")
    for (const tab of tabs) expect(tab).toHaveAccessibleName(tab.textContent!)
    await fireEvent.keyDown(tabs[0], { key: "End" })
    flush()
    await waitFor(() => expect(tabs.at(-1)).toHaveFocus())
    expect(tabs.at(-1)).toHaveAttribute("aria-selected", "true")
    await fireEvent.keyDown(tabs.at(-1)!, { key: "ArrowDown" })
    flush()
    await waitFor(() => expect(tabs[0]).toHaveFocus())
    expect(tabs[0]).toHaveAttribute("aria-selected", "true")
  })
  it("folds only the context panel when collapsed, leaving the rail and its names", () => {
    mocks.surface = "settings"
    const [collapsed, setCollapsed] = createSignal(true)
    render(() => <V2StudioSidebar collapsed={collapsed()} />)
    const pane = document.getElementById("v2-desktop-context-pane")!
    expect(pane).not.toBeVisible()
    const isInert = (element: HTMLElement) =>
      element.hasAttribute("inert") || element.inert === true
    expect(isInert(pane)).toBe(true)
    expect(
      screen.queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
    const rail = screen.getByRole("navigation", { name: "Primary navigation" })
    expect(rail).toBeVisible()
    expect(
      within(rail).getByRole("button", { name: "Exit settings" })
    ).toBeVisible()
    expect(
      within(rail).getByRole("button", {
        name: "Account menu for Rowan Ellis",
      })
    ).toBeVisible()
    // The desktop toggle belongs to the shell's top bar, never the sidebar.
    expect(
      screen.queryByRole("button", { name: /(Expand|Collapse) sidebar/ })
    ).toBeNull()
    setCollapsed(false)
    flush()
    expect(pane).toBeVisible()
    expect(isInert(pane)).toBe(false)
    expect(
      screen.getByRole("tablist", { name: "Settings sections" })
    ).toBeVisible()
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBe(
      rail
    )
  })
  it("leaves the mobile app menu unchanged while Settings is open", () => {
    mocks.surface = "settings"
    render(() => <V2StudioSidebar mobile />)
    expect(
      screen.getByRole("navigation", { name: "Primary navigation" })
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "New chat" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Exit settings" })).toBeVisible()
    expect(
      screen.queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
    expect(mocks.cachedFeatures).not.toHaveBeenCalled()
  })
  it("retains row nodes and focused actions when a background refresh replaces session objects", async () => {
    const [rows, setRows] = createSignal(
      mocks.rows().map((row) => ({ ...row, pinned: true }))
    )
    mocks.rows = rows
    render(() => <V2StudioSidebar />)
    const row = screen.getByRole("button", { name: "recent" })
    row.focus()
    setRows(
      rows().map((value) => ({ ...value, updatedAt: "2026-09-21T12:01:00Z" }))
    )
    flush()
    expect(screen.getByRole("button", { name: "recent" })).toBe(row)
    expect(row).toHaveFocus()
  })
  it("shows pending titles and resolves them without replacing the focused row", async () => {
    const [rows, setRows] = createSignal([
      session("naming", { title: "New Thread", pinned: true }),
    ])
    mocks.rows = rows
    markThreadTitlePending("naming", "Help plan the launch")
    flush()
    render(() => <V2StudioSidebar />)
    const row = screen.getByRole("button", { name: "New Thread" })
    row.focus()
    expect(within(row).getByLabelText("Naming this chat…")).toHaveAttribute(
      "aria-busy",
      "true"
    )
    expect(within(row).queryByText("New Thread")).toBeNull()
    setRows([session("naming", { title: "Launch plan", pinned: true })])
    flush()
    expect(screen.getByRole("button", { name: "Launch plan" })).toBe(row)
    expect(within(row).getByText("Launch plan")).toBeVisible()
    expect(within(row).queryByLabelText("Naming this chat…")).toBeNull()
    expect(row).toHaveFocus()
  })
  it("keeps temporary history, starting a new draft, reopening and deleting connected to the real local store", async () => {
    mocks.surface = "temporary"
    const chat = createTemporaryChat()
    setActiveTemporaryChatID(null)
    flush()
    render(() => <V2StudioSidebar mobile />)
    const history = screen.getByRole("region", { name: "Temporary chats" })
    await fireEvent.click(
      within(history).getByRole("button", { name: /Temporary chat.*left/ })
    )
    flush()
    expect(activeTemporaryChatID()).toBe(chat.id)
    expect(mocks.openTemporaryChats).toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "New temporary chat" })
    )
    flush()
    expect(activeTemporaryChatID()).toBeNull()
    expect(mocks.openTemporaryChats).toHaveBeenLastCalledWith({ focus: true })
    await fireEvent.click(
      within(history).getByRole("button", { name: /Delete temporary chat/ })
    )
    flush()
    expect(temporaryChats()).toHaveLength(0)
    await fireEvent.click(screen.getByRole("button", { name: "Back to chats" }))
    flush()
    expect(mocks.openChatDirectory).toHaveBeenCalledOnce()
  })
  it("keeps all primary destinations named when the sidebar collapses", () => {
    render(() => <V2StudioSidebar collapsed />)
    const nav = screen.getByRole("navigation", { name: "Primary navigation" })
    for (const label of ["Chats", "Code", "Library", "Customize"]) {
      expect(within(nav).getByRole("link", { name: label })).toHaveAttribute(
        "aria-label",
        label
      )
    }
    // More is an icon in the rail, so it carries its name as a tooltip too.
    expect(within(nav).getByRole("button", { name: "More" })).toHaveAttribute(
      "title",
      "More"
    )
  })
})
