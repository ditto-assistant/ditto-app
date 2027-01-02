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
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { FLAG_REFERRALS } from "@/api/features"
import {
  setComputerLiveAvailable,
  setDesktopComputerEnabled,
} from "@/desktop/liveLauncherState"
import { setConversationalOnboarding } from "@/components/onboarding/conversationalOnboardingState"
import { toast } from "@/lib/toast"
import StudioSidebar from "./StudioSidebar"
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
    <button aria-label={`Agent actions for ${props.agentName}`}>Actions</button>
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
  openTodoBoard: vi.fn(),
  startFeedbackReport: vi.fn(),
  switchAccount: vi.fn(async () => {}),
  signOut: vi.fn(async () => {}),
  signOutAll: vi.fn(async () => {}),
  billingRefetchError: false,
  billingPlan: { planKey: "pro", planName: "Pro" },
  weeklyLimit: undefined as
    | { remaining: number; totalLimit: number; unlimitedActive: boolean }
    | undefined,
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
  directoryState: (): string => "ready",
  retryDirectory: vi.fn(),
  directoryMore: (): boolean => false,
  loadDirectory: vi.fn(),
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
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    query: {
      get isSuccess() {
        return !mocks.billingRefetchError
      },
      get isRefetchError() {
        return mocks.billingRefetchError
      },
      data: {
        payerScope: "personal",
        status: "active",
        get planKey() {
          return mocks.billingPlan.planKey
        },
        get planName() {
          return mocks.billingPlan.planName
        },
        periodEnd: "2099-01-01",
        flexibleAllowance: { remaining: 100 },
        get weeklyLimit() {
          return mocks.weeklyLimit
        },
      },
    },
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
  useCachedFeature: (key: string) => () => mocks.featureFlags[key] === true,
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
  useQuery: (options: () => { enabled: boolean }) => ({
    get isSuccess() {
      return options().enabled
    },
    data: {
      status: "estimate_ready",
      plan_fit: {
        plan: "Pro",
        reset_at: "2099-01-01",
        included_remaining_usd: 10,
        verdict: "fits",
      },
    },
  }),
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
    isPending: () => mocks.directoryState() === "pending",
    isFetching: () => mocks.directoryState() === "refresh",
    isError: () => mocks.directoryState() === "failed",
    retry: mocks.retryDirectory,
    hasNextPage: () => mocks.directoryMore(),
    fetchNextPage: mocks.loadDirectory,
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
    balance: () => 2_500_000_000,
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
  mocks.directoryState = () => "ready"
  mocks.retryDirectory.mockReset()
  mocks.directoryMore = () => false
  mocks.loadDirectory.mockReset()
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
  it("keeps Search closed when focus returns before Enter is released", async () => {
    render(() => <StudioSidebar />)
    const search = screen.getByRole("button", { name: "Search" })
    search.focus()
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(search, held)).toBe(false)
    expect(fireEvent.keyDown(search, { ...held, isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(search, { ...held, keyCode: 229 })).toBe(true)
    fireEvent.keyUp(search, { key: "Enter" })
    if (fireEvent.keyDown(search, { key: "Enter" }))
      await fireEvent.click(search, { detail: 0 })
    expect(mocks.search).toHaveBeenCalledOnce()
  })

  it.each(["Search agents and chats", "Notifications"])(
    "preserves composing Enter repeats on the phone %s button",
    (name) => {
      mocks.surface = "chat"
      render(() => <StudioSidebar mobile />)
      const trigger = screen.getByRole("button", { name })
      trigger.focus()
      const held = { key: "Enter", repeat: true }
      expect(fireEvent.keyDown(trigger, held)).toBe(false)
      expect(fireEvent.keyDown(trigger, { ...held, isComposing: true })).toBe(
        true
      )
      expect(fireEvent.keyDown(trigger, { ...held, keyCode: 229 })).toBe(true)
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    }
  )

  it("ignores Enter carried back to the phone apps launcher", async () => {
    render(() => <StudioSidebar mobile />)
    const launcher = screen.getByRole("button", { name: "Apps and tools" })
    launcher.focus()
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(launcher, held)).toBe(false)
    expect(fireEvent.keyDown(launcher, { ...held, keyCode: 229 })).toBe(true)
    expect(launcher).toHaveAttribute("aria-expanded", "false")
    fireEvent.keyUp(launcher, { key: "Enter" })
    if (fireEvent.keyDown(launcher, { key: "Enter" }))
      await fireEvent.click(launcher, { detail: 0 })
    flush()
    expect(launcher).toHaveAttribute("aria-expanded", "true")
  })

  it.each([false, true])(
    "keeps To-dos in Tools, not in a row of its own (mobile=%s)",
    async (mobile) => {
      mocks.featureFlags.todo_boards = true
      const onNavigate = vi.fn()
      render(() => <StudioSidebar mobile={mobile} onNavigate={onNavigate} />)
      expect(screen.queryByText("To-dos")).toBeNull()
      if (mobile)
        await fireEvent.click(
          screen.getByRole("button", { name: "Apps and tools" })
        )
      else await fireEvent.click(screen.getByRole("button", { name: "Tools" }))
      flush()
      const item = await screen.findByRole("button", { name: "To-dos" })
      await fireEvent.pointerDown(item, { pointerType: "mouse", button: 0 })
      await fireEvent.pointerUp(item, { pointerType: "mouse", button: 0 })
      await fireEvent.click(item)
      flush()
      expect(mocks.openTodoBoard).toHaveBeenCalledOnce()
      expect(onNavigate).toHaveBeenCalledOnce()
    }
  )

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
        name: "Tools",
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
      if (mobile)
        await fireEvent.click(
          screen.getByRole("button", { name: "Apps and tools" })
        )
      const prompt = await screen.findByRole("button", {
        name: /^Connect apps/,
      })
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
      const account = screen.getByRole("button", {
        name: "Account menu for Rowan Ellis",
      })
      if (!mobile) expect(account).toHaveTextContent("2.5B credits")
      await openMenu(account)
      const current = await screen.findByRole("menuitemradio", {
        name: "Rowan Ellis, current account",
      })
      expect(current).toHaveAttribute("aria-checked", "true")
      expect(current).toHaveTextContent("@rowan")
      // The rest of the menu is unchanged around it.
      for (const name of [
        "Add another account",
        "Settings",
        /Pro.*2.5B top-up.*100 plan credits remaining.*Plan credits should last until reset/,
        "Appearance",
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
  it.each([
    { planKey: "free", planName: "Free" },
    { planKey: "payg", planName: "Flex" },
  ])("names the $planKey plan Pay as you go", async (plan) => {
    const previous = mocks.billingPlan
    mocks.billingPlan = plan
    try {
      render(() => <StudioSidebar />)
      const account = screen.getByRole("button", {
        name: "Account menu for Rowan Ellis",
      })
      expect(account).toHaveTextContent("Pay as you go · 2.5B credits")
      await openMenu(account)
      expect(
        await screen.findByRole("menuitem", { name: /^Pay as you go/ })
      ).toBeVisible()
    } finally {
      mocks.billingPlan = previous
    }
  })
  it.each([
    {
      weeklyLimit: { remaining: 99, totalLimit: 100, unlimitedActive: false },
      shown: "99% of weekly usage left",
    },
    {
      weeklyLimit: { remaining: 99, totalLimit: 100, unlimitedActive: true },
      shown: "Weekly limit temporarily lifted",
    },
  ])("shows a weekly plan as usage: $shown", async ({ weeklyLimit, shown }) => {
    mocks.weeklyLimit = weeklyLimit
    mocks.featureFlags.weekly_subscription_limits = true
    try {
      render(() => <StudioSidebar />)
      await openMenu(
        screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
      )
      const plan = await screen.findByRole("menuitem", { name: /^Pro/ })
      expect(plan).toHaveTextContent(shown)
      expect(plan).toHaveTextContent("2.5B top-up")
      expect(plan).not.toHaveTextContent(/[Pp]lan credits/)
    } finally {
      mocks.weeklyLimit = undefined
      mocks.featureFlags.weekly_subscription_limits = false
    }
  })
  it("keeps the monthly plan text when weekly limits are off", async () => {
    mocks.weeklyLimit = {
      remaining: 99,
      totalLimit: 100,
      unlimitedActive: false,
    }
    try {
      render(() => <StudioSidebar />)
      await openMenu(
        screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
      )
      const plan = await screen.findByRole("menuitem", { name: /^Pro/ })
      expect(plan).toHaveTextContent(/plan credits/)
      expect(plan).not.toHaveTextContent("weekly")
    } finally {
      mocks.weeklyLimit = undefined
    }
  })
  it("keeps the scoped plan when a background refresh fails", () => {
    mocks.billingRefetchError = true
    try {
      render(() => <StudioSidebar />)
      expect(
        screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
      ).toHaveTextContent("Pro · 2.5B credits")
    } finally {
      mocks.billingRefetchError = false
    }
  })
  it("offers sign out everywhere before the active session reaches the registry", async () => {
    const active = mocks.accountSessions.shift()!
    try {
      render(() => <StudioSidebar />)
      await openMenu(
        screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
      )
      expect(screen.getAllByRole("menuitemradio")).toHaveLength(2)
      expect(
        screen.getByRole("menuitem", { name: "Sign out of all accounts" })
      ).toBeVisible()
    } finally {
      mocks.accountSessions.unshift(active)
    }
  })
  it("opens billing from the credit summary and hides redundant logout for one account", async () => {
    const work = mocks.accountSessions.pop()!
    try {
      render(() => <StudioSidebar />)
      await openMenu(
        screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
      )
      expect(screen.queryByText("Sign out of all accounts")).toBeNull()
      // Its own row is right below the menu, so the menu doesn't repeat it.
      expect(screen.queryByRole("menuitemradio")).toBeNull()
      await choose(await screen.findByRole("menuitem", { name: /2.5B top-up/ }))
      expect(mocks.openSettings).toHaveBeenCalledWith("usage")
    } finally {
      mocks.accountSessions.push(work)
    }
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
  it("keeps navigation tools separate from Chat, Code and the account", async () => {
    render(() => <StudioSidebar />)
    await fireEvent.click(screen.getByRole("button", { name: "Tools" }))
    flush()
    const tools = await screen.findByRole("group", { name: "Tools" })
    for (const name of ["Library", "Temporary chat", "Memories", "Archive"])
      expect(within(tools).getByRole("button", { name })).toBeVisible()
    for (const name of ["Ditto Code", "Settings", "Customize", "Connect apps"])
      expect(within(tools).queryByRole("button", { name })).toBeNull()
    await choose(within(tools).getByRole("button", { name: "Library" }))
    expect(mocks.openPrimary).toHaveBeenCalledWith("files")
    expect(screen.queryByRole("group", { name: "Tools" })).toBeNull()
  })
  it("opens Tools inside the pane, above the agents, and closes it from the button or Escape", async () => {
    render(() => <StudioSidebar />)
    const pane = document.getElementById("desktop-context-pane")!
    const trigger = within(pane).getByRole("button", { name: "Tools" })
    expect(trigger).toHaveAttribute("aria-expanded", "false")

    await fireEvent.click(trigger)
    flush()
    const tools = within(pane).getByRole("group", { name: "Tools" })
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(screen.queryByRole("menu")).toBeNull()
    expect(
      tools.compareDocumentPosition(
        within(pane).getByRole("navigation", { name: "Bots" })
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    await fireEvent.click(trigger)
    flush()
    expect(within(pane).queryByRole("group", { name: "Tools" })).toBeNull()

    await fireEvent.click(trigger)
    flush()
    const library = within(pane).getByRole("button", { name: "Library" })
    library.focus()
    await fireEvent.keyDown(library, { key: "Escape" })
    flush()
    expect(within(pane).queryByRole("group", { name: "Tools" })).toBeNull()
    expect(trigger).toHaveFocus()
  })
  it("opens the account menu inside the pane, keeps it open on an outside press, and swaps it for Tools", async () => {
    render(() => <StudioSidebar />)
    const pane = document.getElementById("desktop-context-pane")!
    const account = within(pane).getByRole("button", {
      name: "Account menu for Rowan Ellis",
    })
    await openMenu(account)
    const menu = await within(pane).findByRole("menu")
    expect(
      menu.compareDocumentPosition(account) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    await fireEvent.pointerDown(document.body, {
      pointerType: "mouse",
      button: 0,
    })
    flush()
    expect(within(pane).getByRole("menu")).toBeVisible()

    // One inline menu at a time.
    await fireEvent.click(within(pane).getByRole("button", { name: "Tools" }))
    flush()
    expect(within(pane).getByRole("group", { name: "Tools" })).toBeVisible()
    await vi.waitFor(() => expect(within(pane).queryByRole("menu")).toBeNull())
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
    // Code is a tool like Library: no Chat | Code toggle, and the same way
    // back to the agents.
    expect(
      within(code).queryByRole("group", { name: "Workspace mode" })
    ).toBeNull()
    mocks.openPrimary.mockClear()
    await fireEvent.click(
      within(code).getByRole("button", { name: "Back to agents" })
    )
    flush()
    expect(mocks.openPrimary).toHaveBeenLastCalledWith("chats")
    cleanup()

    // Mobile home has no Chat | Code toggle either; Code is in Tools.
    mocks.surface = "chat"
    render(() => <StudioSidebar mobile />)
    expect(screen.queryByRole("group", { name: "Workspace mode" })).toBeNull()
    cleanup()

    mocks.surface = "agent-tasks"
    codeView.value = "code"
    render(() => <StudioSidebar mobile />)
    expect(
      await screen.findByRole("navigation", { name: "Code tasks" })
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Back to agents" })).toBeVisible()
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
    expect(screen.queryByRole("button", { name: "Back to Chats" })).toBeNull()
  })
  it("keeps rail section tooltips and delegates Back to the header", async () => {
    mocks.surface = "settings"
    render(() => <StudioSidebar collapsed rail />)
    const rail = screen.getByRole("navigation", { name: "Collapsed sidebar" })
    expect(
      within(rail).queryByRole("button", { name: "Exit settings" })
    ).toBeNull()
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
    // The panel lists pages. Apps is not behind a flag any more, so the
    // Connectors page opens on it with an empty feature map.
    expect(
      within(navigation).getByRole("tab", { name: "Connectors" })
    ).toHaveAttribute("id", "studio-settings-tab-apps")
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
    expect(screen.queryByRole("button", { name: "Exit settings" })).toBeNull()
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
    // Apps is no longer behind a rollout flag: Connectors opens on it with an
    // empty feature map.
    expect(screen.getByRole("tab", { name: "Connectors" })).toHaveAttribute(
      "id",
      "studio-settings-tab-apps"
    )
    mocks.featureFlags = { [FLAG_REFERRALS]: true }
    mocks.devVisible = true
    setVersion(1)
    flush()
    expect(screen.getByRole("tab", { name: "Connectors" })).toHaveAttribute(
      "id",
      "studio-settings-tab-apps"
    )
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
  it("gives the phone home the same agents, tools and account menu, with search docked and no New chat", async () => {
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
    expect(screen.getByRole("button", { name: "Apps and tools" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull()
    await openMenu(screen.getByRole("button", { name: /Account menu for/ }))
    await choose(await screen.findByRole("menuitem", { name: "Settings" }))
    flush()
    expect(mocks.openSettings).toHaveBeenCalledOnce()
    expect(onNavigate).toHaveBeenCalledOnce()
    expect(screen.queryByRole("button", { name: /^Connect apps/ })).toBeNull()
    // Settings itself leaves from its own header, never an Exit settings button on home.
    expect(screen.queryByRole("button", { name: "Exit settings" })).toBeNull()
    expect(
      screen.queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
    expect(mocks.cachedFeatures).not.toHaveBeenCalled()
  })
  it.each(["settings", "files", "todos", "friends"])(
    "is the agents screen itself over %s, with nothing to go back to (DITTO-5135)",
    (surface) => {
      mocks.surface = surface
      render(() => <StudioSidebar mobile />)
      expect(screen.getByRole("heading", { name: "Agents" })).toBeVisible()
      expect(
        screen.queryByRole("button", { name: "Back to agents" })
      ).toBeNull()
    }
  )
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

  it("returns from Code to Agents without opening Main Ditto on mobile", async () => {
    mocks.surface = "agent-tasks"
    codeView.value = "code"
    const navigate = vi.fn()
    const [returned, setReturned] = createSignal(false)
    render(() => (
      <StudioSidebar
        mobile
        returningToAgents={returned()}
        onLeaveCodeList={() => setReturned(true)}
        onNavigate={navigate}
      />
    ))
    await fireEvent.click(
      screen.getByRole("button", { name: "Back to agents" })
    )
    flush()
    expect(screen.getByRole("heading", { name: "Agents" })).toBeVisible()
    expect(navigate).not.toHaveBeenCalled()
    expect(mocks.openPrimary).not.toHaveBeenCalled()
    cleanup()
    render(() => <StudioSidebar mobile returningToAgents />)
    expect(screen.getByRole("heading", { name: "Agents" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Back to agents" })).toBeNull()
  })

  async function openPhoneSearch() {
    mocks.surface = "chat"
    render(() => <StudioSidebar mobile />)
    fireEvent.click(
      screen.getByRole("button", { name: "Search agents and chats" })
    )
    flush()
    return within(
      await screen.findByRole("dialog", { name: "Search agents and chats" })
    )
  }

  it.each([
    [0, "Ops", null],
    [1, "Ops 1 unread message", "1"],
    [120, "Ops 120 unread messages", "99+"],
  ] as const)(
    "announces the full unread count in phone search (%i)",
    async (unreadMessages, name, badge) => {
      mocks.agents = [
        ChatAgentSchema.parse({
          id: "ops",
          kind: "chat",
          name: "Ops",
          unreadMessages,
        }),
      ]
      const sheet = await openPhoneSearch()
      const result = sheet.getByRole("button", { name })
      if (badge) expect(within(result).getByText(badge)).toBeVisible()
      else expect(result).toHaveTextContent(/^Ops$/)
    }
  )

  it.each([false, true])(
    "pages phone search before claiming empty or caught up (moved=%s)",
    async (moved) => {
      const [more, setMore] = createSignal(true)
      mocks.directoryMore = more
      // Enough listable rows to leave the underlying pane idle.
      mocks.agents = Array.from({ length: 25 }, (_, index) =>
        ChatAgentSchema.parse({
          id: "bot-" + index,
          kind: "chat",
          name: "Bot " + index,
        })
      )
      const page = Promise.withResolvers<void>()
      mocks.loadDirectory.mockReturnValue(page.promise)
      const sheet = await openPhoneSearch()
      const input = sheet.getByRole("searchbox")
      fireEvent.click(sheet.getByRole("button", { name: "Unread" }))
      flush()
      expect.soft(sheet.queryByText("You're all caught up.")).toBeNull()
      fireEvent.input(input, { target: { value: "missing" } })
      flush()
      expect.soft(sheet.queryByText("No agents or apps match.")).toBeNull()
      const load = sheet.getByRole("button", { name: "Load more agents" })
      load.focus()
      fireEvent.click(load, { detail: 0 })
      fireEvent.click(load, { detail: 0 })
      expect(mocks.loadDirectory).toHaveBeenCalledOnce()
      const cancel = sheet.getByRole("button", { name: "Cancel" })
      if (moved) cancel.focus()
      setMore(false)
      flush()
      page.resolve()
      await page.promise
      await new Promise(requestAnimationFrame)
      expect(input).toHaveValue("missing")
      expect(load).not.toBeInTheDocument()
      expect(moved ? cancel : input).toHaveFocus()
      expect(sheet.getByText("No agents or apps match.")).toBeVisible()
    }
  )

  it.each(["pending", "refresh", "failed", "ready"])(
    "reports phone search directory state before claiming empty results (%s)",
    async (state) => {
      mocks.directoryState = () => state
      const sheet = await openPhoneSearch()
      fireEvent.input(sheet.getByRole("searchbox"), {
        target: { value: "missing" },
      })
      flush()
      if (state === "ready")
        expect(sheet.getByText("No agents or apps match.")).toBeVisible()
      else expect.soft(sheet.queryByText("No agents or apps match.")).toBeNull()
      fireEvent.input(sheet.getByRole("searchbox"), { target: { value: "" } })
      fireEvent.click(sheet.getByRole("button", { name: "Unread" }))
      flush()
      if (state === "ready")
        expect(sheet.getByText("You're all caught up.")).toBeVisible()
      else {
        expect.soft(sheet.queryByText("You're all caught up.")).toBeNull()
        expect(
          sheet.getByText(
            state === "failed" ? /Couldn’t load your agents/ : /Loading agents/
          )
        ).toBeVisible()
      }
    }
  )

  it.each([false, true])(
    "keeps matches and the query while retrying phone search (moved=%s)",
    async (moved) => {
      const [state, setState] = createSignal("failed")
      mocks.directoryState = state
      const page = Promise.withResolvers<void>()
      mocks.retryDirectory.mockReturnValueOnce(page.promise)
      const sheet = await openPhoneSearch()
      const input = sheet.getByRole("searchbox")
      fireEvent.input(input, { target: { value: "Ditto" } })
      flush()
      expect(sheet.getByRole("button", { name: "Ditto" })).toBeVisible()
      const retry = sheet.getByRole("button", { name: "Try again" })
      retry.focus()
      fireEvent.click(retry, { detail: 0 })
      expect(mocks.retryDirectory).toHaveBeenCalledOnce()
      const cancel = sheet.getByRole("button", { name: "Cancel" })
      if (moved) cancel.focus()
      setState("ready")
      flush()
      page.resolve()
      await page.promise
      await new Promise(requestAnimationFrame)
      expect(input).toHaveValue("Ditto")
      expect(retry).not.toBeInTheDocument()
      expect(moved ? cancel : input).toHaveFocus()
      if (!moved) {
        fireEvent.keyDown(input, { key: "Enter", repeat: true })
        flush()
        expect(mocks.search).not.toHaveBeenCalled()
        expect(input).toHaveFocus()
        fireEvent.keyUp(input, { key: "Enter" })
        fireEvent.keyDown(input, { key: "Enter" })
        flush()
        expect(mocks.search).toHaveBeenCalledExactlyOnceWith("Ditto")
      }
    }
  )

  it("keeps phone search closed until a fresh Enter after Cancel", async () => {
    mocks.surface = "chat"
    render(() => <StudioSidebar mobile />)
    const name = "Search agents and chats"
    const dock = screen.getByRole("button", { name })
    const enter = (repeat: boolean) => {
      if (fireEvent.keyDown(dock, { key: "Enter", repeat }))
        fireEvent.click(dock, { detail: 0 })
      flush()
    }
    dock.focus()
    fireEvent.click(dock)
    flush()
    const sheet = await screen.findByRole("dialog", { name })
    const cancel = within(sheet).getByRole("button", { name: "Cancel" })
    cancel.focus()
    fireEvent.keyDown(cancel, { key: "Enter" })
    fireEvent.click(cancel, { detail: 0 })
    flush()
    dock.focus()
    enter(true)
    expect(dock).toHaveAttribute("aria-expanded", "false")
    fireEvent.keyUp(dock, { key: "Enter" })
    enter(false)
    expect(await screen.findByRole("dialog", { name })).toBeVisible()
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

  it.each([
    { isComposing: true },
    { keyCode: 229 },
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
  ])(
    "keeps the phone search filter for shortcuts and composing Enter (%o)",
    async (init) => {
      mocks.surface = "chat"
      render(() => <StudioSidebar mobile />)
      const name = "Search agents and chats"
      fireEvent.click(screen.getByRole("button", { name }))
      flush()
      const sheet = await screen.findByRole("dialog", { name })
      const search = within(sheet).getByRole("searchbox", { name })
      const agents = within(sheet).getByRole("button", { name: "Agents" })
      fireEvent.click(agents)
      fireEvent.input(search, { target: { value: "東" } })
      flush()
      fireEvent.keyDown(search, { key: "Enter", ...init })
      flush()
      expect(mocks.search).not.toHaveBeenCalled()
      expect(sheet).toBeVisible()
      expect(agents).toHaveAttribute("aria-pressed", "true")
      expect(search).toHaveValue("東")

      fireEvent.input(search, { target: { value: "東京" } })
      flush()
      fireEvent.keyDown(search, { key: "Enter" })
      flush()
      expect(mocks.search).toHaveBeenCalledExactlyOnceWith("東京")
      expect(sheet).not.toBeInTheDocument()
    }
  )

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
      // A closing menu takes no presses, so let it finish before reopening it.
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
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
      await fireEvent.click(
        screen.getByRole("button", { name: "Apps and tools" })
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
