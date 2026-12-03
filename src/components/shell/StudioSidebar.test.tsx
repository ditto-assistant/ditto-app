import { flush } from "solid-js"
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    isThreadStreaming: () => false,
    streamingThreadIds: () => [],
  }),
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
import {
  setComputerLiveAvailable,
  setDesktopComputerEnabled,
} from "@/desktop/liveLauncherState"
import { setConversationalOnboarding } from "@/components/onboarding/conversationalOnboardingState"
import { toast } from "@/lib/toast"
import StudioSidebar from "./StudioSidebar"
import { setSidebarDrill, sidebarDrill } from "./agentPane"
vi.mock("./BotSidebar", () => ({
  default: () => (
    <nav aria-label="Bots">
      <button>Main Ditto</button>
    </nav>
  ),
}))
// The switcher's own directory states are covered in WorkspaceStrip.test.
vi.mock("./WorkspaceStrip", () => ({
  SidebarSpaceSwitcher: () => (
    <button type="button" class="workspace-trigger">
      Personal Space
    </button>
  ),
}))
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"
import { clearThreadTitlePending } from "@/hooks/useThreadTitlePending"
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
vi.mock("../files/FilesDirectory", () => ({
  useFilesDirectory: () => ({ selectCategory: vi.fn() }),
}))
vi.mock("./ChatContactsSidebar", () => ({
  default: () => (
    <nav aria-label="Dittos and chats">
      <button>Main Ditto</button>
      <button>Research agent</button>
    </nav>
  ),
}))
vi.mock("./AgentRowMenu", () => ({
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
vi.mock("../files/FilesSurface", () => ({
  FilesSidebarDirectory: () => <nav aria-label="File folders" />,
}))
const codeView = vi.hoisted(() => ({ value: "tasks" as "tasks" | "code" }))
vi.mock("@/components/code/CodeSidebarPanel", () => ({
  CodeSidebarPanel: () => <nav aria-label="Code tasks">code tasks</nav>,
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
  startFeedbackReport: vi.fn(),
  switchAccount: vi.fn(async () => {}),
  signOut: vi.fn(async () => {}),
  signOutAll: vi.fn(async () => {}),
  accountSessions: [
    {
      id: "rowan-session",
      uid: "sidebar-user",
      email: "rowan@example.com",
      displayName: "Rowan Ellis",
      photoURL: null,
      lastActiveAt: 2,
    },
    {
      id: "work-session",
      uid: "work-user",
      email: "rowan@work.example",
      displayName: null,
      photoURL: null,
      lastActiveAt: 1,
      profile: { name: "Rowan at Work", handle: "rowan-work", avatarURL: null },
    },
  ],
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
  connectedApps: undefined as boolean | undefined,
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
  settingsReturnSurface: () => "chat",
  returnFromSettings: mocks.returnFromSettings,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "sidebar-user" }),
    accountSessions: () => mocks.accountSessions,
    activeAccountID: () => "rowan-session",
    switchAccount: mocks.switchAccount,
    addAccount: vi.fn(),
    signOut: mocks.signOut,
    signOutAll: mocks.signOutAll,
  }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ isPending: true, isError: false, data: undefined }),
}))
vi.mock("@/hooks/useHasConnectedApps", () => ({
  useHasConnectedApps: () => () => mocks.connectedApps,
}))
vi.mock("@/hooks/useStartFeedbackReport", () => ({
  useStartFeedbackReport: () => mocks.startFeedbackReport,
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
vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => "main",
  registerGraphScopedStateReset: () => () => {},
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => undefined,
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    status: "main" as const,
    label: "Personal Space",
    canWrite: true,
    canAdminister: true,
    owned: true,
    mode: "personal" as const,
    ready: true,
  }),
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
vi.mock("@/hooks/useChatsSidebarPrefs", () => ({
  showAllChats: mocks.showAllChats,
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
vi.mock("./ShellNavigationContext", () => ({
  useShellNavigation: () => ({ openQuickSearch: mocks.search }),
}))
vi.mock("./ProfileMenu", () => ({
  useProfileIdentity: () => ({
    name: () => "Rowan Ellis",
    detail: () => "@rowan",
    initials: () => "RE",
    avatarURL: () => undefined,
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
vi.mock("./ThreadRowMenu", () => ({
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
  mocks.connectedApps = undefined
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

/** Kobalte menus select on pointer up, not on click. */
const choose = async (item: HTMLElement) => {
  await fireEvent.pointerDown(item, { pointerType: "mouse", button: 0 })
  flush()
  await fireEvent.pointerUp(item, { pointerType: "mouse", button: 0 })
  flush()
  await fireEvent.click(item)
  flush()
}
const openMenu = async (trigger: HTMLElement) => {
  await fireEvent.pointerDown(trigger, { pointerType: "mouse", button: 0 })
  flush()
}

describe("Studio sidebar: the agents pane", () => {
  it("shows agents with Search and the launcher in the header and the account at the bottom", async () => {
    render(() => <StudioSidebar />)
    const pane = document.getElementById("desktop-context-pane")!
    expect(pane).toHaveAccessibleName("Agents")
    // No icon rail: Code and Library are not in the pane, and Customize is
    // gone entirely (DITTO-2472).
    expect(
      screen.queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
    for (const label of ["Code", "Library", "Customize", "More"])
      expect(within(pane).queryByRole("link", { name: label })).toBeNull()
    expect(within(pane).getByRole("navigation", { name: "Bots" })).toBeVisible()

    expect(within(pane).queryByRole("button", { name: "New chat" })).toBeNull()

    const head = pane.querySelector(".studio-panel-head")!
    // The space heads its agents; the pane keeps its name for assistive tech.
    expect(
      within(head as HTMLElement).getByRole("button", {
        name: "Personal Space",
      })
    ).toBeVisible()
    expect(
      within(head as HTMLElement).getByRole("heading", { name: "Agents" })
    ).toHaveClass("sr-only")
    await fireEvent.click(
      within(head as HTMLElement).getByRole("button", { name: "Search" })
    )
    flush()
    expect(mocks.search).toHaveBeenCalledOnce()
    expect(
      within(head as HTMLElement).getByRole("button", {
        name: "Apps, code and tools",
      })
    ).toBeVisible()

    const foot = pane.querySelector(".studio-pane-foot") as HTMLElement
    expect(
      within(foot).queryByRole("button", { name: /^Connect apps/ })
    ).toBeNull()
    await openMenu(
      within(foot).getByRole("button", { name: "Account menu for Rowan Ellis" })
    )
    await choose(await screen.findByRole("menuitem", { name: "Settings" }))
    expect(mocks.openSettings).toHaveBeenLastCalledWith("general")
  })
  it.each([false, true])(
    "shows the connect prompt only when no apps are connected on mobile=%s",
    async (mobile) => {
      mocks.connectedApps = false
      render(() => <StudioSidebar mobile={mobile} />)
      const prompt = screen.getByRole("button", { name: /^Connect apps/ })
      expect(prompt).toBeVisible()
      await fireEvent.click(prompt)
      expect(mocks.openSettings).toHaveBeenCalledWith("apps")
    }
  )
  it.each([false, true, undefined])(
    "hides the connect prompt while connected or loading on mobile=%s",
    (mobile) => {
      mocks.connectedApps = mobile === undefined ? undefined : true
      render(() => <StudioSidebar mobile={mobile ?? false} />)
      expect(screen.queryByRole("button", { name: /^Connect apps/ })).toBeNull()
    }
  )
  it.each([false, true])(
    "lists the signed-in accounts in the account menu and switches from it on mobile=%s (DITTO-2482)",
    async (mobile) => {
      const onNavigate = vi.fn()
      render(() => <StudioSidebar mobile={mobile} onNavigate={onNavigate} />)
      await openMenu(
        screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
      )
      const current = await screen.findByRole("menuitemradio", {
        name: "Rowan Ellis, current account",
      })
      expect(current).toHaveAttribute("aria-checked", "true")
      expect(current).toHaveTextContent("@rowan")
      // The rest of the menu is unchanged around it.
      for (const name of [
        "Add another account",
        "Settings",
        "Send feedback",
        "Log out",
        "Sign out of all accounts",
      ])
        expect(screen.getByRole("menuitem", { name })).toBeVisible()

      await choose(
        screen.getByRole("menuitemradio", {
          name: "Switch to Rowan at Work, @rowan-work",
        })
      )
      expect(mocks.switchAccount).toHaveBeenCalledExactlyOnceWith(
        "work-session"
      )
      await waitFor(() => expect(onNavigate).toHaveBeenCalledOnce())
      expect(mocks.signOut).not.toHaveBeenCalled()
      expect(mocks.signOutAll).not.toHaveBeenCalled()
    }
  )
  it("offers Send feedback in the account menu, starting the chat-drafted report", async () => {
    render(() => <StudioSidebar />)
    const foot = document.querySelector(".studio-pane-foot") as HTMLElement
    await openMenu(
      within(foot).getByRole("button", { name: "Account menu for Rowan Ellis" })
    )
    expect(mocks.startFeedbackReport).not.toHaveBeenCalled()
    await choose(await screen.findByRole("menuitem", { name: "Send feedback" }))
    expect(mocks.startFeedbackReport).toHaveBeenCalledOnce()
    expect(mocks.openSettings).not.toHaveBeenCalled()
  })
  it("offers Send feedback from the phone drawer's account menu and closes the drawer", async () => {
    const onNavigate = vi.fn()
    render(() => <StudioSidebar mobile onNavigate={onNavigate} />)
    await openMenu(
      screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
    )
    await choose(await screen.findByRole("menuitem", { name: "Send feedback" }))
    expect(mocks.startFeedbackReport).toHaveBeenCalledOnce()
    expect(onNavigate).toHaveBeenCalledOnce()
  })
  it("launches apps, coding clients and tools from the header, none of them listed as agents", async () => {
    mocks.agents = [
      {
        id: "claude",
        kind: "mcp",
        name: "Claude Code",
        mainThreadId: "",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 2,
        lastActivityAt: null,
        metadata: { mcpHarness: { id: "claude-code" } },
        connections: [],
      } as ChatAgent,
    ]
    mocks.counts = () => ({
      total: 1,
      pinnedTotal: 0,
      unreadTotal: 3,
      unreadMessages: 3,
      agentsTotal: 1,
      providers: [{ provider: "slack", total: 4, unread: 3 } as never],
    })
    render(() => <StudioSidebar />)
    const launcher = screen.getByRole("button", {
      name: "Apps, code and tools, 3 unread",
    })
    await openMenu(launcher)
    const menu = await screen.findByRole("menu")
    for (const name of [
      /^Slack/,
      "Connect apps",
      "Ditto Code",
      "Claude Code",
      "Library",
      "Temporary chat",
      "Memory",
      "Archive",
      "Settings",
    ])
      expect(within(menu).getByRole("menuitem", { name })).toBeVisible()
    // Customize's pages are Settings tabs; the launcher has no entry for it.
    expect(
      within(menu).queryByRole("menuitem", { name: "Customize" })
    ).toBeNull()
    await choose(within(menu).getByRole("menuitem", { name: "Connect apps" }))
    expect(mocks.openSettings).toHaveBeenCalledWith("apps")
    await openMenu(launcher)
    await choose(await screen.findByRole("menuitem", { name: "Library" }))
    expect(mocks.openPrimary).toHaveBeenCalledWith("files")
  })
  // DITTO-2192: saves from clients Ditto cannot name live in one "Other
  // apps" container beside the coding clients; an inbox made earlier keeps
  // its "MCP Inbox" title but is labelled the same way.
  it("files unrecognized MCP clients under Other apps in the launcher", async () => {
    mocks.agents = [
      {
        id: "inbox",
        kind: "chat",
        name: "MCP Inbox",
        mainThreadId: "inbox",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 2,
        lastActivityAt: null,
        metadata: { mcpAutoCreated: true, mcpInbox: true },
        connections: [],
      } as ChatAgent,
    ]
    render(() => <StudioSidebar />)
    await openMenu(
      screen.getByRole("button", { name: /^Apps, code and tools/ })
    )
    const menu = await screen.findByRole("menu")
    expect(
      within(menu).getByRole("menuitem", { name: "Other apps" })
    ).toBeVisible()
    expect(
      within(menu).queryByRole("menuitem", { name: "MCP Inbox" })
    ).toBeNull()
  })
  it("heads the agents with the space, but keeps the Friends title on Friends", () => {
    render(() => <StudioSidebar />)
    let head = document.querySelector<HTMLElement>(".studio-panel-head")!
    expect(
      within(head).getByRole("button", { name: "Personal Space" })
    ).toBeVisible()
    cleanup()

    mocks.surface = "friends"
    render(() => <StudioSidebar />)
    head = document.querySelector<HTMLElement>(".studio-panel-head")!
    expect(within(head).getByRole("heading", { name: "Friends" })).toBeVisible()
    expect(
      within(head).queryByRole("button", { name: "Personal Space" })
    ).toBeNull()
  })
  it("gives Library, Code and Settings the panel, with a way back to the agents or chat", async () => {
    mocks.surface = "files"
    render(() => <StudioSidebar />)
    const pane = document.getElementById("desktop-context-pane")!
    expect(pane).toHaveAccessibleName("Library")
    // The Files directory loads when its panel opens (DITTO-2802).
    expect(
      await within(pane).findByRole("navigation", { name: "File folders" })
    ).toBeVisible()
    expect(within(pane).queryByRole("button", { name: "New chat" })).toBeNull()
    expect(
      within(pane).queryByRole("group", { name: "Workspace mode" })
    ).toBeNull()
    await fireEvent.click(
      within(pane).getByRole("button", { name: "Back to agents" })
    )
    flush()
    expect(mocks.openPrimary).toHaveBeenCalledWith("chats")
    cleanup()

    mocks.surface = "agent-tasks"
    codeView.value = "code"
    render(() => <StudioSidebar />)
    const code = document.getElementById("desktop-context-pane")!
    expect(code).toHaveAccessibleName("Code")
    // The Code panel loads on demand (DITTO-2802).
    expect(
      await within(code).findByRole("navigation", { name: "Code tasks" })
    ).toBeVisible()
    // Top-level Chat | Code mode toggle switches directly between modes without
    // a redundant "Back to agents" bar on Code, using native button activation.
    const modeGroup = within(code).getByRole("group", {
      name: "Workspace mode",
    })
    const codeBtn = within(modeGroup).getByRole("button", { name: "Code" })
    const chatBtn = within(modeGroup).getByRole("button", { name: "Chat" })
    expect(codeBtn).toHaveAttribute("aria-pressed", "true")
    expect(chatBtn).toHaveAttribute("aria-pressed", "false")
    expect(
      within(code).queryByRole("button", { name: "Back to agents" })
    ).toBeNull()
    mocks.openPrimary.mockClear()
    await fireEvent.keyDown(modeGroup, { key: "ArrowLeft" })
    flush()
    expect(mocks.openPrimary).not.toHaveBeenCalled()
    await fireEvent.click(chatBtn)
    flush()
    expect(mocks.openPrimary).toHaveBeenLastCalledWith("chats")
    cleanup()

    // Mobile home exposes the same Chat | Code toggle, invokes onNavigate, and renders Code tasks inline.
    const mobileNavigate = vi.fn()
    mocks.surface = "chat"
    render(() => <StudioSidebar mobile onNavigate={mobileNavigate} />)
    const mobileModes = screen.getByRole("group", { name: "Workspace mode" })
    expect(
      within(mobileModes).getByRole("button", { name: "Chat" })
    ).toHaveAttribute("aria-pressed", "true")
    await fireEvent.click(
      within(mobileModes).getByRole("button", { name: "Code" })
    )
    flush()
    expect(mocks.openPrimary).toHaveBeenLastCalledWith("code")
    expect(mobileNavigate).toHaveBeenCalledOnce()
    cleanup()

    mocks.surface = "agent-tasks"
    codeView.value = "code"
    render(() => <StudioSidebar mobile />)
    expect(
      await screen.findByRole("navigation", { name: "Code tasks" })
    ).toBeVisible()
    cleanup()

    // A former Customize page is a Settings page: same panel, same way out.
    mocks.surface = "settings"
    mocks.readTab = () => "models"
    render(() => <StudioSidebar />)
    expect(
      document.getElementById("desktop-context-pane")
    ).toHaveAccessibleName("Settings")
    expect(screen.getByRole("tab", { name: "Models" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.queryByRole("button", { name: "Back to agents" })).toBeNull()
    expect(screen.queryByRole("button", { name: /Customize/ })).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Back to Chats" }))
    flush()
    expect(mocks.returnFromSettings).toHaveBeenCalled()
  })
  it("keeps Settings on other surfaces and turns it into Exit settings on Settings", async () => {
    render(() => <StudioSidebar />)
    const settings = screen.getByRole("button", { name: "Settings" })
    expect(settings).toHaveAttribute("title", "Settings")
    await fireEvent.click(settings)
    flush()
    expect(mocks.openSettings).toHaveBeenCalledOnce()
    expect(mocks.returnFromSettings).not.toHaveBeenCalled()

    cleanup()
    mocks.surface = "settings"
    render(() => <StudioSidebar />)
    const back = screen.getByRole("button", { name: "Exit settings" })
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull()
    await fireEvent.click(back)
    flush()
    expect(mocks.returnFromSettings).toHaveBeenCalledOnce()
    expect(mocks.openSettings).toHaveBeenCalledOnce()
  })
  it("turns the Settings gear into a back arrow in place while Settings is open", () => {
    const [surface, setSurface] = createSignal("chat")
    mocks.readSurface = surface
    render(() => <StudioSidebar />)
    const icon = () =>
      document.querySelector(
        ".studio-pane-account .studio-footer-settings-icon svg"
      )
    expect(icon()).toHaveAttribute("data-v2-utility-icon", "sliders")
    expect(icon()).toHaveAttribute("data-v2-icon-source", "hugeicons")
    setSurface("settings")
    flush()
    expect(
      screen.getByRole("button", { name: "Exit settings" })
    ).toContainElement(icon() as HTMLElement)
    expect(icon()).toHaveAttribute("data-v2-provided-icon", "back-return-arrow")
    setSurface("chat")
    flush()
    expect(icon()).toHaveAttribute("data-v2-icon-source", "hugeicons")
  })
  it("names the rail's Settings sections and its back arrow with tooltips", async () => {
    mocks.surface = "settings"
    render(() => <StudioSidebar collapsed rail />)
    const rail = screen.getByRole("navigation", { name: "Collapsed sidebar" })
    const back = within(rail).getByRole("button", { name: "Exit settings" })
    expect(back.querySelector("svg")).toHaveAttribute(
      "data-v2-provided-icon",
      "back-return-arrow"
    )
    expect(back).not.toHaveAttribute("title")
    await fireEvent.pointerEnter(back, { pointerType: "mouse" })
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Exit settings"
    )
    await fireEvent.pointerLeave(back, { pointerType: "mouse" })
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull())

    const account = within(rail).getByRole("tab", { name: "Account" })
    expect(account).not.toHaveAttribute("title")
    await fireEvent.pointerEnter(account, { pointerType: "mouse" })
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Account")
  })
  it("shows the gated Settings sections in the desktop panel and routes tabs", async () => {
    mocks.surface = "settings"
    const navigate = vi.fn()
    render(() => <StudioSidebar onNavigate={navigate} />)
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    const account = within(navigation).getByRole("tab", { name: "Account" })
    expect(account).toHaveAttribute("id", "studio-settings-tab-general")
    expect(account).toHaveAttribute("aria-selected", "true")
    expect(account).toHaveAttribute("aria-controls", "studio-settings-content")
    expect(account).toHaveAttribute("tabindex", "0")
    const pane = document.getElementById("desktop-context-pane")!
    expect(pane).toHaveAccessibleName("Settings")
    expect(pane).toContainElement(navigation)
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
    // The panel lists pages. Gated tabs stay hidden: with Apps off, the
    // Connectors page opens on Use Ditto in other apps and no entry leads to Apps.
    expect(
      within(navigation).getByRole("tab", { name: "Connectors" })
    ).toHaveAttribute("id", "studio-settings-tab-ditto-mcp")
    expect(document.getElementById("studio-settings-tab-apps")).toBeNull()
    // Grouped tabs are not entries of their own.
    for (const name of [
      "Notifications",
      "Dev",
      "Keyboard",
      "Ditto Code",
      "Teleport",
      "Agents",
    ]) {
      expect(within(navigation).queryByRole("tab", { name })).toBeNull()
    }
    // The former Customize pages are listed.
    for (const name of [
      "Workflows",
      "Models",
      "Instructions & style",
      "Spaces & sharing",
    ]) {
      expect(within(navigation).getByRole("tab", { name })).toBeVisible()
    }
    expect(mocks.cachedFeatures).toHaveBeenCalledWith([
      "features",
      "sidebar-user",
    ])
    await fireEvent.click(
      within(navigation).getByRole("tab", { name: "General" })
    )
    flush()
    expect(mocks.openSettings).toHaveBeenCalledWith("preferences")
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
    render(() => <StudioSidebar />)
    const appearance = screen.getByRole("tab", { name: "General" })
    appearance.focus()
    expect(screen.getByRole("tab", { name: "Connectors" })).toHaveAttribute(
      "id",
      "studio-settings-tab-ditto-mcp"
    )
    mocks.featureFlags = {
      [FLAG_APPS]: true,
      [FLAG_NOTIFICATIONS]: true,
    }
    mocks.devVisible = true
    setVersion(1)
    flush()
    // Notifications and Dev are tabs inside General and Developer,
    // so the panel shows the flag change through Connectors, which now opens
    // on Apps.
    expect(screen.getByRole("tab", { name: "Connectors" })).toHaveAttribute(
      "id",
      "studio-settings-tab-apps"
    )
    expect(document.getElementById("studio-settings-tab-ditto-mcp")).toBeNull()
    expect(screen.getByRole("tab", { name: "General" })).toBe(appearance)
    expect(appearance).toHaveFocus()
  })
  it("keeps the agents and the account mounted when entering and leaving Settings", () => {
    const [surface, setSurface] = createSignal("chat")
    mocks.readSurface = surface
    render(() => <StudioSidebar />)
    const agents = screen.getByRole("navigation", { name: "Bots" })
    const profile = screen.getByRole("button", {
      name: "Account menu for Rowan Ellis",
    })
    setSurface("settings")
    flush()
    expect(agents).not.toBeVisible()
    expect(
      screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
    ).toBe(profile)
    setSurface("chat")
    flush()
    expect(screen.getByRole("navigation", { name: "Bots" })).toBe(agents)
    expect(
      screen.queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
  })
  it("keeps Settings tabs keyboard navigable in the desktop panel", async () => {
    mocks.surface = "settings"
    const [tab, setTab] = createSignal<SettingsSurfaceTab>("general")
    mocks.readTab = tab
    mocks.openSettings.mockImplementation(setTab)
    render(() => <StudioSidebar />)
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
  it("folds the whole panel when collapsed and restores it", () => {
    mocks.surface = "settings"
    const [collapsed, setCollapsed] = createSignal(true)
    render(() => <StudioSidebar collapsed={collapsed()} />)
    const pane = document.getElementById("desktop-context-pane")!
    expect(pane).not.toBeVisible()
    const isInert = (element: HTMLElement) =>
      element.hasAttribute("inert") || element.inert === true
    expect(isInert(pane)).toBe(true)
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
  })
  it("gives the phone home the same agents, launcher and Settings trigger, with search docked and no New chat", async () => {
    mocks.surface = "settings"
    const onNavigate = vi.fn()
    render(() => <StudioSidebar mobile onNavigate={onNavigate} />)
    expect(
      screen.queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
    // Option A home: one list, no separate New chat command.
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Search agents and chats" })
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Apps, code and tools" })
    ).toBeVisible()
    const settingsBtn = screen.getByRole("button", { name: "Settings" })
    expect(settingsBtn).toBeVisible()
    expect(settingsBtn.closest(".mobile-home__bar")).not.toBeNull()
    await fireEvent.click(settingsBtn)
    flush()
    expect(mocks.openSettings).toHaveBeenCalledOnce()
    expect(onNavigate).toHaveBeenCalledOnce()
    expect(screen.queryByRole("button", { name: /^Connect apps/ })).toBeNull()
    await openMenu(screen.getByRole("button", { name: "Apps, code and tools" }))
    await choose(await screen.findByRole("menuitem", { name: "Connect apps" }))
    expect(mocks.openSettings).toHaveBeenCalledWith("apps")
    // Settings itself leaves from its own header, never an Exit settings button on home.
    expect(screen.queryByRole("button", { name: "Exit settings" })).toBeNull()
    expect(
      screen.queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
    expect(mocks.cachedFeatures).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "Back to agents" })
    )
    flush()
    expect(mocks.openPrimary).toHaveBeenCalledWith("chats")
  })
  it("keeps the phone drawer open when the launcher drills into an app, and closes it for a full-view tool", async () => {
    mocks.counts = () => ({
      total: 1,
      pinnedTotal: 0,
      unreadTotal: 0,
      unreadMessages: 0,
      agentsTotal: 1,
      providers: [{ provider: "telegram", total: 4, unread: 0 } as never],
    })
    const onNavigate = vi.fn()
    render(() => <StudioSidebar mobile onNavigate={onNavigate} />)
    try {
      await openMenu(
        screen.getByRole("button", { name: "Apps, code and tools" })
      )
      let menu = await screen.findByRole("menu")
      await choose(within(menu).getByRole("menuitem", { name: /^Telegram/ }))
      // The drawer is the pane: the app's chats show in it, so it stays open.
      expect(sidebarDrill()).toEqual({ kind: "app", provider: "telegram" })
      expect(onNavigate).not.toHaveBeenCalled()

      await openMenu(
        screen.getByRole("button", { name: "Apps, code and tools" })
      )
      menu = await screen.findByRole("menu")
      await choose(within(menu).getByRole("menuitem", { name: "Library" }))
      expect(mocks.openPrimary).toHaveBeenCalledWith("files")
      expect(onNavigate).toHaveBeenCalledTimes(1)
    } finally {
      setSidebarDrill(null)
      flush()
    }
  })
  it("keeps temporary history, starting a new draft, reopening and deleting connected to the real local store", async () => {
    mocks.surface = "temporary"
    const chat = createTemporaryChat()
    setActiveTemporaryChatID(null)
    flush()
    render(() => <StudioSidebar mobile />)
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
    await fireEvent.click(
      screen.getByRole("button", { name: "Back to agents" })
    )
    flush()
    expect(mocks.openPrimary).toHaveBeenCalledWith("chats")
  })
})

describe("mobile pane omits deprecated Home row", () => {
  it("does not render a standalone Home button in the mobile or desktop pane", () => {
    mocks.surface = "chat"
    const { unmount } = render(() => <StudioSidebar mobile />)
    expect(screen.queryByRole("button", { name: "Home" })).toBeNull()
    unmount()
    render(() => <StudioSidebar />)
    expect(screen.queryByRole("button", { name: "Home" })).toBeNull()
  })

  it("heads the phone home with the space and an Agents title, and opens search from the bottom dock", async () => {
    mocks.surface = "chat"
    render(() => <StudioSidebar mobile />)
    expect(
      screen.getByRole("heading", { name: "Agents", level: 1 })
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Personal Space" })).toBeVisible()
    const dock = screen.getByRole("button", { name: "Search agents and chats" })
    expect(dock).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(dock)
    flush()
    const sheet = await screen.findByRole("dialog", {
      name: "Search agents and chats",
    })
    for (const chip of ["All", "Unread", "Agents", "Apps"])
      expect(within(sheet).getByRole("button", { name: chip })).toBeVisible()
    expect(within(sheet).getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }))
    flush()
    expect(
      screen.queryByRole("dialog", { name: "Search agents and chats" })
    ).toBeNull()
  })

  it("shows the space switcher in the desktop Settings sidebar and collapsed rail", () => {
    mocks.surface = "settings"
    const { unmount } = render(() => <StudioSidebar />)
    const pane = document.getElementById("desktop-context-pane")!
    expect(
      within(pane).getByRole("heading", { name: "Settings" })
    ).toBeVisible()
    expect(
      within(pane).getByRole("button", { name: "Personal Space" })
    ).toBeVisible()
    unmount()

    render(() => <StudioSidebar collapsed rail />)
    const rail = screen.getByRole("navigation", { name: "Collapsed sidebar" })
    expect(
      within(rail).getByRole("button", { name: "Personal Space" })
    ).toBeVisible()
  })

  it("surfaces Computer Use bridge refusal and rejection from the account menu", async () => {
    const prevDesktop = window.dittoDesktop
    const toastError = vi.spyOn(toast, "error").mockImplementation(() => "")
    const openSetup = vi.fn(async () => ({
      ok: false as const,
      code: "unavailable" as const,
    }))
    const revoke = vi.fn(async () => {
      throw new Error("bridge closed")
    })
    window.dittoDesktop = {
      platform: "electron",
      computerLive: {
        openSetup,
        revoke,
      } as never,
      clearAuthSession: async () => ({ ok: true }),
      openExternal: async () => ({ ok: true }),
      persistWindowStateForSmoke: async () => ({ ok: true }),
      onCommand: () => () => {},
    }
    try {
      setComputerLiveAvailable(true)
      setDesktopComputerEnabled(false)
      flush()

      render(() => <StudioSidebar />)
      await openMenu(
        screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
      )
      await choose(
        await screen.findByRole("menuitem", { name: "Computer Use" })
      )
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
      expect(openSetup).toHaveBeenCalledTimes(1)

      setDesktopComputerEnabled(true)
      flush()
      await openMenu(
        screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
      )
      await choose(
        await screen.findByRole("menuitem", { name: "Disable Computer Use" })
      )
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2))
      expect(revoke).toHaveBeenCalledTimes(1)
    } finally {
      setComputerLiveAvailable(false)
      setDesktopComputerEnabled(false)
      flush()
      toastError.mockRestore()
      window.dittoDesktop = prevDesktop
    }
  })

  it("hides every Settings entry point across mobile, desktop, rail, account menu, and launcher while onboarding holds Settings", async () => {
    setConversationalOnboarding({ uid: "sidebar-user", stage: "connect" })
    flush()
    try {
      const { unmount: unmountMobile } = render(() => <StudioSidebar mobile />)
      expect(screen.queryByRole("button", { name: "Settings" })).toBeNull()
      await openMenu(
        screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
      )
      expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull()
      await openMenu(
        screen.getByRole("button", { name: "Apps, code and tools" })
      )
      expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull()
      unmountMobile()

      const { unmount: unmountDesktop } = render(() => <StudioSidebar />)
      expect(screen.queryByRole("button", { name: "Settings" })).toBeNull()
      unmountDesktop()

      render(() => <StudioSidebar collapsed rail />)
      expect(screen.queryByRole("button", { name: "Settings" })).toBeNull()
    } finally {
      setConversationalOnboarding(null)
      flush()
    }
  })
})
