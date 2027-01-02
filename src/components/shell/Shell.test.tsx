import { announceSurfaceNavigation } from "@/lib/surfaceNavigation"
import { setMobileHomeListed } from "@/lib/mobileHomeHistory"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { flush } from "solid-js"
vi.mock("@/hooks/useHasConnectedApps", () => ({
  useHasConnectedApps: () => () => true,
}))
vi.mock("@/hooks/useStartFeedbackReport", () => ({
  useStartFeedbackReport: () => () => {},
}))
vi.mock("@/hooks/useChatSections", () => ({
  useChatSections: () => ({
    sections: () => [],
    available: () => false,
    agentsAvailable: () => false,
    sectionOf: () => undefined,
    create: async () => null,
    rename: async () => {},
    remove: async () => {},
    file: async () => {},
    unfile: async () => {},
  }),
}))
// The agents pane archives through the app's confirmation dialog, which
// App.tsx provides above the shell; this suite renders the shell alone.
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/hooks/useChatAgents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useChatAgents")>()),
  useUpdateChatAgent: () => ({ mutate: vi.fn(async () => ({})) }),
}))
// The shell tests isolate its remote-session child, which owns its own query
// provider tests. Rendering that child here would require an unrelated client.
vi.mock("@/components/shell/RemoteSessions", () => ({ default: () => null }))
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    isThreadStreaming: () => false,
    streamingThreadIds: () => [],
  }),
}))
vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: () => ({
    sessions: () => [],
    isPending: () => false,
    isFetching: () => false,
    isError: () => false,
    hasNextPage: () => false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    isSearchPending: () => false,
  }),
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  useChatAgentDirectory: () => ({
    agents: () => [],
    isPending: () => false,
    isError: () => false,
    isFetching: () => false,
    hasNextPage: () => false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useAgentShares", () => ({
  useSharedAgentsWithMe: () => ({
    agents: () => [],
    isLoading: () => false,
  }),
}))
import {
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { showChat } from "../files/cardSurfaceState"
import {
  notificationsPopoverOpen,
  toggleNotificationsPopover,
} from "../notifications/notificationList"
import ProfileMenu from "./ProfileMenu"
import { PageHeading } from "./PageHeading"
import { AppTranslationProvider, LOCALE_STORAGE_KEY } from "@/i18n"
import Shell from "./Shell"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import { useShellNavigation } from "./ShellNavigationContext"
import type { MobileChatNavigationRequest } from "./mobileChatNavigation"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarDirectPreview,
  setRightSidebarFullscreen,
  setRightSidebarOpen,
  useArtifactViewer,
} from "@/hooks/useArtifactViewer"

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
const mocks = vi.hoisted(() => ({
  activityIslandMounts: 0,
  createHotkey: vi.fn(),
  isDesktop: true,
  mainSurface: "new-chat",
  settingsTab: "general",
  filesMemoryView: "closed",
  activeThreadID: null as string | null,
  sessions: [] as Array<Record<string, unknown>>,
  agents: [] as ChatAgent[],
  sidebarProviders: undefined as
    | Array<{ provider: string; total: number; unread?: number }>
    | undefined,
  openMainAgent: vi.fn(),
  openNewChat: vi.fn(),
  threadsFolded: false,
  openPrimary: vi.fn(),
  openSettings: vi.fn(),
  returnFromSettings: vi.fn(),
  openFriendSearch: vi.fn(),
  openTemporaryChats: vi.fn(),
  openMemories: vi.fn(),
  openArchive: vi.fn(),
  openShortcutsModal: vi.fn(),
  previewTarget: null as {
    artifactId: string
    agentId: string
    artifact: null
    inChatDetails?: boolean
  } | null,
  closeFilePreview: vi.fn(),
  openFiles: vi.fn(),
  openAgentTasks: vi.fn(),
  isPWA: false,
}))

const [isDesktopSignal, setIsDesktopSignal] = createSignal(true)
const [spaceName, setSpaceName] = createSignal("")
const [mainSurfaceTick, setMainSurfaceTick] = createSignal(0)
const setIsDesktop = (value: boolean): void => {
  mocks.isDesktop = value
  setIsDesktopSignal(value)
  flush()
}
const setMainSurface = (value: string): void => {
  mocks.mainSurface = value
  setMainSurfaceTick((tick) => tick + 1)
  flush()
}

vi.mock("@/components/spaces/SpaceSwitcherDialog", () => ({
  default: (props: { onClose: () => void }) => (
    <button data-space-palette onClick={() => props.onClose()}>
      Space palette
    </button>
  ),
}))
// Shell registers global shortcuts. the hotkeys adapter pulls in
// solid-store, whose dist ships raw .jsx that vitest externalises and Node
// cannot load — so every test whose subject imports it mocks the module, the
// same way GraphSwitcher, SendMessage, QuickSearch, and ComposeModal do.
vi.mock("@/lib/hotkeys", () => ({
  createHotkey: mocks.createHotkey,
}))

vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  getPlatformInfo: () => ({ isMac: false, isPWA: mocks.isPWA }),
}))

vi.mock("@/components/QuickSearch", () => ({
  default: (props: {
    isOpen: boolean
    presentation?: "dialog" | "surface" | "header"
    onClose: () => void
    onDismiss?: () => void
    sections?: string[]
  }) => {
    return (
      <Show when={props.isOpen}>
        <div
          class={[
            "quick-search",
            { "is-header": props.presentation === "header" },
          ]}
          data-modal-root={props.presentation === "header" ? undefined : "true"}
          data-testid="quick-search-palette"
          data-presentation={props.presentation ?? "dialog"}
          data-sections={props.sections?.join(",") ?? "all"}
          role={props.presentation === "header" ? "search" : "dialog"}
          aria-label="Quick search"
        >
          <input aria-label="Search Ditto" />
          <button
            type="button"
            onClick={() => (props.onDismiss ?? props.onClose)()}
          >
            Close search
          </button>
          <button type="button" onClick={props.onClose}>
            Complete search selection
          </button>
        </div>
      </Show>
    )
  },
}))

vi.mock("@/components/shell/ActivityIsland", () => ({
  default: () => {
    mocks.activityIslandMounts += 1
    return (
      <button
        type="button"
        aria-label="No cards available"
        data-testid="card-indicator"
      >
        Cards
      </button>
    )
  },
}))

vi.mock("@/components/connectors/ConnectorLogo", () => ({
  presentationalSvg: () => "",
  default: (props: {
    "aria-label"?: string
    provider?: string
    logoKey?: string
  }) => (
    <span
      role="img"
      aria-label={props["aria-label"]}
      data-testid="connector-logo"
      data-provider={props.provider}
      data-logo-key={props.logoKey}
    />
  ),
}))

vi.mock("@/components/shell/MobileSidebarWave", () => ({
  default: () => (
    <div
      class="mobile-sidebar-wave is-ready"
      data-testid="mobile-sidebar-wave"
      data-loop-duration="8000"
      aria-hidden="true"
    >
      <canvas class="mobile-sidebar-wave-canvas" />
    </div>
  ),
}))

vi.mock("@/components/shell/CreateSheet", () => ({
  default: () => <button type="button">Create</button>,
}))
vi.mock("@/components/files/FilesSurface", () => ({
  default: () => <div data-testid="files-surface" />,
  FilesSidebarDirectory: () => <nav aria-label="File folders" />,
}))

vi.mock("@/components/files/FilesDirectory", () => ({
  useFilesDirectory: () => ({
    hasMoreFiles: () => false,
    loadingMoreFiles: () => false,
    loadMoreFiles: () => {},
    previewTarget: () => mocks.previewTarget,
    showList: () => {
      mocks.closeFilePreview()
      setRightSidebarOpen(false)
      flush()
    },
    noteOpenedArtifact: vi.fn(),
  }),
}))

vi.mock("@/components/files/FilePreview", () => ({
  default: (props: { target: { artifactId: string }; onBack: () => void }) => (
    <article aria-label="Rendered file preview">
      <span>{props.target.artifactId}</span>
      <button type="button" onClick={props.onBack}>
        Back to files
      </button>
    </article>
  ),
}))

vi.mock("@/components/agent-tasks/AgentJobsList", () => ({
  AgentJobsList: () => (
    <section aria-label="Task queue">Task queue content</section>
  ),
}))

vi.mock("@/components/shell/ContextRightPane", () => ({
  default: (props: { headerDrawer?: boolean }) => (
    <div
      id={props.headerDrawer ? undefined : "v2-context-right-pane"}
      aria-label={props.headerDrawer ? undefined : "Chat details"}
      role={props.headerDrawer ? undefined : "complementary"}
      data-header-drawer={props.headerDrawer ? "true" : undefined}
    >
      <button type="button" onClick={() => setRightSidebarOpen(false)}>
        Close context pane
      </button>
      <span>Conversation context</span>
      <article aria-label="Rendered file preview">
        <span>{mocks.previewTarget?.artifactId}</span>
        <button type="button" onClick={mocks.closeFilePreview}>
          Back to files
        </button>
      </article>
    </div>
  ),
}))

vi.mock("@/components/shell/SidebarContext", () => ({
  default: (props: { forceDestination?: "chats"; forceSettings?: boolean }) => (
    <section
      aria-label={
        props.forceSettings || mocks.mainSurface === "settings"
          ? "Settings sections"
          : props.forceDestination === "chats"
            ? "Chats"
            : "Sidebar context"
      }
    >
      {props.forceDestination === "chats" ? "Chats context" : "Sidebar context"}
    </section>
  ),
  SettingsSidebarContext: (props: {
    onSelectTab?: (tab: "general") => void
  }) => (
    <section aria-label="Settings sections">
      <button type="button" onClick={() => props.onSelectTab?.("general")}>
        Account
      </button>
    </section>
  ),
}))

vi.mock("@/components/shell/WorkspaceStrip", () => ({
  default: (props: {
    compact?: boolean
    iconOnly?: boolean
    presentation?: "dropdown" | "header-drawer"
    drawerOpen?: boolean
    onDrawerOpenChange?: (open: boolean) => void
  }) => (
    <div
      class={[
        "workspace-context",
        {
          "is-compact": !!props.compact,
          "is-header-drawer": props.presentation === "header-drawer",
        },
      ]}
    >
      <button
        type="button"
        class="workspace-trigger"
        aria-label="Compact memory selector"
        aria-expanded={
          props.drawerOpen === undefined
            ? undefined
            : props.drawerOpen
              ? "true"
              : "false"
        }
        onClick={() => props.onDrawerOpenChange?.(!props.drawerOpen)}
      >
        {props.iconOnly
          ? "Memory icon"
          : props.compact
            ? "Compact memory selector"
            : "Memory selector"}
      </button>
      {props.presentation === "header-drawer" && props.drawerOpen ? (
        <div role="menu" aria-label="Choose memory">
          Header memory drawer
        </div>
      ) : null}
    </div>
  ),
  SidebarSpaceSwitcher: (props: { iconOnly?: boolean }) => (
    <div class="workspace-context">
      <button type="button" class="workspace-trigger">
        {props.iconOnly ? "Space icon" : "Space selector"}
      </button>
    </div>
  ),
}))

vi.mock("@/components/modals/Settings/Settings", () => ({
  SettingsSurfaceContent: () => <div>Account settings detail</div>,
}))

vi.mock("@/components/shell/ChatContactsSidebar", () => ({
  default: (props: {
    onNavigate?: () => void
    navigationRequest?: MobileChatNavigationRequest
    detailContactId?: string
    detailsPresentation?: "nested" | "surface"
    onOpenDetails?: (contactId: string) => void
  }) => (
    <section aria-label="Dittos and chats">
      <Show
        when={props.detailContactId}
        fallback={
          <>
            <input
              type="search"
              aria-label="Search Dittos"
              data-v2-agent-search
              value="roadmap"
            />
            <output data-testid="chat-navigation-request">
              {JSON.stringify(props.navigationRequest)}
            </output>
            <button type="button" onClick={props.onNavigate}>
              Saved chat
            </button>
            <button
              type="button"
              onClick={() => props.onOpenDetails?.("app:whatsapp")}
            >
              Open WhatsApp details
            </button>
          </>
        }
      >
        {(contactId) => (
          <section
            aria-label={`${contactId()} chats`}
            data-details-presentation={props.detailsPresentation}
          >
            <h2>{contactId()}</h2>
            <button type="button" onClick={props.onNavigate}>
              Open contact chat
            </button>
          </section>
        )}
      </Show>
    </section>
  ),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
  useActiveGraphState: () => () => ({
    alias: spaceName() || "main",
    kgID: spaceName(),
    status: spaceName() ? "resolved" : "main",
    label: spaceName() || "Personal Space",
    canWrite: true,
    canAdminister: true,
    owned: true,
    mode: "personal" as const,
    ready: true,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "user-1",
      displayName: "Alan",
      email: "alan@example.com",
    }),
    // The account menu lists saved sessions (SidebarAccountSwitcher).
    accountSessions: () => [],
    activeAccountID: () => "user-1",
    switchAccount: async () => {},
    addAccount: async () => {},
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => false,
  useFeature: (flag: string) => () =>
    flag === "fold_threads" && mocks.threadsFolded,
  useFeatures: () => ({ dataUpdatedAt: 0 }),
}))
vi.mock("@tanstack/solid-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/solid-query")>()),
  useQuery: () => ({ data: undefined, isPending: false }),
  useQueryClient: () => ({ getQueryData: () => ({ features: {} }) }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: {
      balance: 2_500_000_000,
      email: "alan@example.com",
      firstName: "Alan",
      lastName: "Gothard",
      handle: "alan",
      username: "alan",
    },
    isLoading: false,
    isPending: false,
    isSuccess: true,
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => {
    isDesktopSignal()
    return mocks.isDesktop
  },
}))

vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    query: { data: undefined },
    snapshot: () => undefined,
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  activeSubjectData: () => null,
  agentTasksView: () => "tasks",
  filesMemoryView: () => mocks.filesMemoryView,
  filesRouteState: () => ({
    category: "recents",
    artifactId: null,
    ownerAgentId: null,
  }),
  clearFileSuggestionReviewRequest: vi.fn(),
  fileSuggestionReviewRequest: () => null,
  mainSurface: () => {
    mainSurfaceTick()
    return mocks.mainSurface
  },
  settingsSurfaceTab: () => mocks.settingsTab,
  settingsReturnSurface: () => "new-chat",
  requestFiles: vi.fn(),
  requestFriends: vi.fn(),
  requestNewChat: vi.fn(),
  requestTemporaryChats: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadID,
    sessions: () => mocks.sessions,
    sidebarAgents: () => mocks.agents,
    sidebarCounts: () =>
      mocks.sidebarProviders
        ? { providers: mocks.sidebarProviders }
        : undefined,
    setActiveThreadId: vi.fn(),
    isThreadUnread: () => false,
    isPending: () => false,
    isError: () => false,
    hasNextPage: () => false,
    hasPinnedNextPage: () => false,
    isFetchingNextPage: () => false,
    isFetchingPinnedNextPage: () => false,
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openMainAgent: mocks.openMainAgent,
    openNewChat: mocks.openNewChat,
    mainDraftWritesMain: () => false,
    openChatDirectory: mocks.openNewChat,
    openFiles: mocks.openFiles,
    openAgentTasks: mocks.openAgentTasks,
    openPrimary: mocks.openPrimary,
    openSettings: mocks.openSettings,
    returnFromSettings: mocks.returnFromSettings,
    openFriendSearch: mocks.openFriendSearch,
    openTemporaryChats: mocks.openTemporaryChats,
    openMemories: mocks.openMemories,
    openArchive: mocks.openArchive,
  }),
}))

// Shell owns the global shortcuts TopBar used to register, so it now reaches
// for the modal store. Mocked like every other hook here to keep this a shell
// layout test rather than dragging in the real modal graph.
vi.mock("@/hooks/useModal", () => ({
  ModalId: { keyboardShortcuts: 11 },
  useModal: () => ({ createOpenHandler: () => mocks.openShortcutsModal }),
}))

const firePointer = async (
  element: Element,
  type:
    | "pointerdown"
    | "pointermove"
    | "pointerup"
    | "pointercancel"
    | "lostpointercapture",
  clientX: number,
  pointerId: number
): Promise<void> => {
  const event = new Event(type, { bubbles: true })
  Object.defineProperties(event, {
    button: { value: 0 },
    clientX: { value: clientX },
    pointerId: { value: pointerId },
  })
  await fireEvent(element, event)
}

const fireTouch = async (
  element: Element,
  type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
  clientX: number,
  identifier: number,
  clientY = 0
): Promise<void> => {
  const touch = { clientX, clientY, identifier }
  const ended = type === "touchend" || type === "touchcancel"
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperties(event, {
    changedTouches: { value: [touch] },
    touches: { value: ended ? [] : [touch] },
  })
  await fireEvent(element, event)
}

// Kobalte menus open on pointer down and select on pointer up.
const openMenu = async (trigger: HTMLElement): Promise<HTMLElement> => {
  await fireEvent.pointerDown(trigger, { pointerType: "mouse", button: 0 })
  flush()
  return screen.findByRole("menu")
}
// On the phone's agents list, Tools shares one sheet with the chat apps.
const openAppsSheet = async (trigger: HTMLElement): Promise<HTMLElement> => {
  await fireEvent.click(trigger)
  flush()
  return screen.findByRole("dialog", { name: "Apps and tools" })
}
const choose = async (item: HTMLElement): Promise<void> => {
  await fireEvent.pointerDown(item, { pointerType: "mouse", button: 0 })
  flush()
  await fireEvent.pointerUp(item, { pointerType: "mouse", button: 0 })
  flush()
  await fireEvent.click(item)
  flush()
}

describe("Shell desktop sidebar", () => {
  const runChatSearchShortcut = (): void => {
    const chatSearchHotkey = mocks.createHotkey.mock.calls.find(([binding]) => {
      const shortcut = (
        binding as () => { key: string; mod?: boolean; shift?: boolean }
      )()
      return shortcut.key === "F" && shortcut.mod && shortcut.shift
    })

    expect(chatSearchHotkey).toBeDefined()
    const runChatSearch = chatSearchHotkey?.[1] as () => void
    runChatSearch()
  }

  it("opens the Space palette with the Switch workspace shortcut (DITTO-3396)", async () => {
    render(() => <Shell chatFeed={<div>Chat</div>} />)
    const run = mocks.createHotkey.mock.calls.find(([binding]) => {
      const shortcut = (
        binding as () => { key: string; mod?: boolean; shift?: boolean }
      )()
      return shortcut.key === "K" && shortcut.mod && shortcut.shift
    })?.[1] as (event: KeyboardEvent) => void
    expect(screen.queryByText("Space palette")).toBeNull()

    run(new KeyboardEvent("keydown"))
    flush()
    fireEvent.click(await screen.findByText("Space palette"))
    flush()
    expect(screen.queryByText("Space palette")).toBeNull()
  })

  // DITTO-1753: no icon rail. The destinations live in the launcher ("Apps,
  // code and tools") in the panel header, and the sidebar names none of them.
  const expectDesktopLauncher = (): HTMLElement => {
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    expect(
      within(sidebar).queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
    for (const destination of ["Chats", "Code", "Library", "Customize", "More"])
      expect(
        within(sidebar).queryByRole("link", { name: destination })
      ).toBeNull()
    const pane = document.getElementById("desktop-context-pane")!
    const launcher = within(pane).getByRole("button", {
      name: /^Tools/,
    })
    expect(launcher.closest(".studio-panel-head")).not.toBeNull()
    return launcher
  }

  beforeEach(() => {
    setSpaceName("")
    clearPendingAgentThread()
    flush()
    window.localStorage.removeItem("ditto.v2.desktopSidebarCollapsed")
    window.localStorage.removeItem("ditto.v2.desktopSidebarWidth")
    setIsDesktop(true)
    flush()
    mocks.mainSurface = "new-chat"
    mocks.settingsTab = "general"
    mocks.filesMemoryView = "closed"
    mocks.activeThreadID = null
    mocks.agents = []
    mocks.sessions = []
    mocks.previewTarget = null
    mocks.isPWA = false
    setRightPaneTab("files")
    flush()
    setRightSidebarOpen(false)
    flush()
    toggleNotificationsPopover(false)
    flush()
    showChat()
    flush()
    vi.clearAllMocks()
    mocks.openPrimary.mockReset()
  })

  it.each([
    { threadsFolded: false, stage: undefined, canOpen: true },
    { threadsFolded: true, stage: undefined, canOpen: false },
    { threadsFolded: false, stage: "chat", canOpen: false },
    { threadsFolded: false, stage: "connect", canOpen: true },
  ])(
    "routes desktop New Chat through the shell with $threadsFolded folded and stage $stage",
    ({ threadsFolded, stage, canOpen }) => {
      let command: ((value: "new-chat" | "settings") => void) | undefined
      const stageKey = "ditto:onboarding-stage:user-1"
      if (stage) window.localStorage.setItem(stageKey, stage)
      mocks.threadsFolded = threadsFolded
      vi.stubGlobal("dittoDesktop", {
        platform: "electron",
        onCommand: (listener: typeof command) => {
          command = listener
          return () => {
            command = undefined
          }
        },
      })
      try {
        const view = render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
        flush()

        expect(command).toBeDefined()
        command?.("new-chat")
        command?.("settings")

        expect(mocks.openNewChat).toHaveBeenCalledTimes(canOpen ? 1 : 0)
        expect(mocks.openSettings).toHaveBeenCalledOnce()
        view.unmount()
        expect(command).toBeUndefined()
      } finally {
        vi.unstubAllGlobals()
        mocks.threadsFolded = false
        window.localStorage.removeItem(stageKey)
      }
    }
  )

  it("leaves shortcuts and composition alone on the sidebar splitter", () => {
    const storageKey = "ditto.v2.desktopSidebarWidth"
    window.localStorage.setItem(storageKey, "360")
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    vi.spyOn(sidebar, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 360, 900)
    )
    const handle = screen.getByRole("separator", { name: "Resize sidebar" })
    for (const init of [
      { key: "Home", ctrlKey: true },
      { key: "ArrowRight", metaKey: true },
      { key: "ArrowLeft", altKey: true },
      { key: "End", shiftKey: true },
      { key: "Enter", shiftKey: true },
      { key: "Enter", isComposing: true },
      { key: "ArrowLeft", keyCode: 229 },
    ]) {
      expect(fireEvent.keyDown(handle, init)).toBe(true)
      expect(window.localStorage.getItem(storageKey)).toBe("360")
    }
    expect(
      fireEvent.keyDown(handle, { key: "ArrowRight", shiftKey: true })
    ).toBe(false)
    expect(window.localStorage.getItem(storageKey)).toBe("424")
    expect(fireEvent.keyDown(handle, { key: "Enter" })).toBe(false)
    expect(window.localStorage.getItem(storageKey)).toBeNull()
  })

  it("finishes an active desktop edge drag when switching to mobile and can resize again", async () => {
    const storageKey = "ditto.v2.desktopSidebarWidth"
    window.localStorage.setItem(storageKey, "360")
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const shell = document.querySelector<HTMLElement>(".product-shell")!
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    vi.spyOn(sidebar, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 360, 900)
    )
    const handle = screen.getByRole("separator", { name: "Resize sidebar" })
    await firePointer(handle, "pointerdown", 360, 1)
    await firePointer(handle, "pointermove", 400, 1)
    expect(shell).toHaveClass("is-desktop-sidebar-resizing")
    expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
      "400px"
    )
    // Drag updates stay in memory until the gesture ends, including when the
    // responsive layout removes its captured pointer target before pointerup.
    expect(window.localStorage.getItem(storageKey)).toBe("360")
    setIsDesktop(false)
    flush()
    expect(
      screen.queryByRole("separator", { name: "Resize sidebar" })
    ).toBeNull()
    expect(shell).not.toHaveClass("is-desktop-sidebar-resizing")
    expect(window.localStorage.getItem(storageKey)).toBe("400")

    setIsDesktop(true)
    flush()
    const reopenedSidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    vi.spyOn(reopenedSidebar, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 400, 900)
    )
    const reopenedHandle = screen.getByRole("separator", {
      name: "Resize sidebar",
    })
    expect(reopenedHandle).not.toBe(handle)
    await firePointer(reopenedHandle, "pointerdown", 400, 2)
    await firePointer(reopenedHandle, "pointermove", 432, 2)
    expect(shell).toHaveClass("is-desktop-sidebar-resizing")
    expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
      "432px"
    )
    await firePointer(reopenedHandle, "pointerup", 432, 2)
    expect(shell).not.toHaveClass("is-desktop-sidebar-resizing")
    expect(window.localStorage.getItem(storageKey)).toBe("432")
  })

  // Friends and the browser show the chat list in the panel, so they keep the
  // user's resizable chat width.
  it.each(["friends", "browser"])(
    "keeps the saved, resizable chat width on %s because its panel shows chats",
    (surface) => {
      const storageKey = "ditto.v2.desktopSidebarWidth"
      window.localStorage.setItem(storageKey, "373")
      render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
      const shell = document.querySelector<HTMLElement>(".product-shell")!
      setMainSurface(surface)
      flush()
      expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
        "373px"
      )
      expect(
        screen.getByRole("separator", { name: "Resize sidebar" })
      ).toBeVisible()
      expect(window.localStorage.getItem(storageKey)).toBe("373")
    }
  )

  it.each(["settings", "files", "agent-tasks", "memories"])(
    "uses compact navigation on %s without replacing the saved chat width",
    (surface) => {
      const storageKey = "ditto.v2.desktopSidebarWidth"
      window.localStorage.setItem(storageKey, "373")
      render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
      const shell = document.querySelector<HTMLElement>(".product-shell")!
      const main = screen.getByRole("main")
      const sidebar = screen.getByRole("complementary", {
        name: "Ditto navigation",
      })
      expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
        "373px"
      )

      setMainSurface(surface)
      flush()
      expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
        "288px"
      )
      expect(sidebar).toHaveAttribute("data-sidebar-state", "expanded")
      expect(
        screen.queryByRole("separator", { name: "Resize sidebar" })
      ).toBeNull()
      expect(window.localStorage.getItem(storageKey)).toBe("373")
      expect(screen.getByRole("main")).toBe(main)

      setMainSurface("chat")
      flush()
      expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
        "373px"
      )
      expect(
        screen.getByRole("separator", { name: "Resize sidebar" })
      ).toBeVisible()
      expect(window.localStorage.getItem(storageKey)).toBe("373")
      expect(screen.getByRole("main")).toBe(main)
      expect(
        screen.getByRole("complementary", { name: "Ditto navigation" })
      ).toBe(sidebar)
    }
  )

  it.each(["chat", "new-chat", "temporary", "archived"])(
    "retains the resized sidebar on the %s chat-history surface",
    (surface) => {
      window.localStorage.setItem("ditto.v2.desktopSidebarWidth", "373")
      setMainSurface(surface)
      flush()
      render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
      const shell = document.querySelector<HTMLElement>(".product-shell")!
      expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
        "373px"
      )
      expect(
        screen.getByRole("separator", { name: "Resize sidebar" })
      ).toBeVisible()
    }
  )

  it("returns to the default chat width after compact navigation without saving a width", () => {
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const shell = document.querySelector<HTMLElement>(".product-shell")!
    expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe("")
    setMainSurface("settings")
    flush()
    expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
      "288px"
    )
    setMainSurface("new-chat")
    flush()
    expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe("")
    expect(
      window.localStorage.getItem("ditto.v2.desktopSidebarWidth")
    ).toBeNull()
  })

  it("keeps the sidebar folded across compact and chat surfaces until explicitly expanded", async () => {
    window.localStorage.setItem("ditto.v2.desktopSidebarWidth", "373")
    window.localStorage.setItem("ditto.v2.desktopSidebarCollapsed", "true")
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const shell = document.querySelector<HTMLElement>(".product-shell")!
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    for (const surface of [
      "settings",
      "files",
      "chat",
      "archived",
      "settings",
    ]) {
      setMainSurface(surface)
      flush()
      expect(shell).toHaveClass("is-desktop-rail-only")
      expect(sidebar).toHaveAttribute("data-sidebar-state", "collapsed")
      expect(
        screen.queryByRole("separator", { name: "Resize sidebar" })
      ).toBeNull()
      expect(window.localStorage.getItem("ditto.v2.desktopSidebarWidth")).toBe(
        "373"
      )
      expect(
        window.localStorage.getItem("ditto.v2.desktopSidebarCollapsed")
      ).toBe("true")
      // Folded, the panel hides and the icon rail takes its place, with
      // New chat and the launcher on it.
      expect(shell).toHaveClass("is-desktop-icon-rail")
      expect(document.getElementById("desktop-context-pane")).not.toBeVisible()
      // The rail mounts one task after the fold (DITTO-2802).
      const rail = await within(sidebar).findByRole("navigation", {
        name: "Collapsed sidebar",
      })
      expect(
        within(rail).getByRole("button", { name: "New chat" })
      ).toBeVisible()
      expect(within(rail).getByRole("button", { name: /^Tools/ })).toBeVisible()
      // Settings shows its sections on the rail, one tablist in the page.
      if (surface === "settings")
        expect(
          within(rail).getByRole("tablist", { name: "Settings sections" })
        ).toBeVisible()
      expect(
        screen.queryAllByRole("tablist", { name: "Settings sections" })
      ).toHaveLength(surface === "settings" ? 1 : 0)
    }
    // The toggle lives in the shell's top bar, not inside the sidebar.
    expect(
      within(sidebar).queryByRole("button", { name: "Expand sidebar" })
    ).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Expand sidebar" })
    )
    expect(shell).not.toHaveClass("is-desktop-rail-only")
    expect(shell).not.toHaveClass("is-desktop-icon-rail")
    expect(
      within(sidebar).queryByRole("navigation", { name: "Collapsed sidebar" })
    ).toBeNull()
    expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
      "288px"
    )
    expect(
      screen.queryByRole("separator", { name: "Resize sidebar" })
    ).toBeNull()
    setMainSurface("chat")
    flush()
    expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
      "373px"
    )
    expect(
      screen.getByRole("separator", { name: "Resize sidebar" })
    ).toBeVisible()
  })

  it("finishes an active chat resize when Settings removes its handle", async () => {
    const storageKey = "ditto.v2.desktopSidebarWidth"
    window.localStorage.setItem(storageKey, "360")
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const shell = document.querySelector<HTMLElement>(".product-shell")!
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    vi.spyOn(sidebar, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 360, 900)
    )
    const handle = screen.getByRole("separator", { name: "Resize sidebar" })
    await firePointer(handle, "pointerdown", 360, 1)
    await firePointer(handle, "pointermove", 400, 1)
    expect(shell).toHaveClass("is-desktop-sidebar-resizing")
    expect(window.localStorage.getItem(storageKey)).toBe("360")

    setMainSurface("settings")
    flush()
    expect(shell).not.toHaveClass("is-desktop-sidebar-resizing")
    expect(
      screen.queryByRole("separator", { name: "Resize sidebar" })
    ).toBeNull()
    expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
      "288px"
    )
    expect(window.localStorage.getItem(storageKey)).toBe("400")

    setMainSurface("chat")
    flush()
    expect(shell.style.getPropertyValue("--app-desktop-sidebar-width")).toBe(
      "400px"
    )
    expect(screen.getByRole("separator", { name: "Resize sidebar" })).not.toBe(
      handle
    )
    expect(shell).not.toHaveClass("is-desktop-sidebar-resizing")
  })

  it("keeps the launcher and the agents' chat tools in one persistent sidebar", () => {
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    expect(sidebar).toHaveAttribute("data-sidebar-state", "expanded")
    // The default view always lists the Ditto directory, so it never claims
    // the account has no conversations above it.
    expect(
      within(sidebar).queryByText("Your conversations will appear here.")
    ).toBeNull()
    // The chats organizer is gone; the panel is the agents list.
    expect(
      within(sidebar).queryByRole("button", { name: "Chat navigation options" })
    ).toBeNull()
    expect(
      document.getElementById("desktop-context-pane")
    ).toHaveAccessibleName("Agents")
    expect(
      within(sidebar).queryByRole("button", { name: "New chat" })
    ).toBeNull()
    expect(
      within(sidebar).queryByRole("button", { name: /^Connect apps/ })
    ).toBeNull()
    expect(within(sidebar).queryByRole("button", { name: "Create" })).toBeNull()
    expect(
      within(sidebar).getByRole("button", { name: /Account menu for/ })
    ).toBeVisible()
    expect(within(sidebar).queryByText("Memory selector")).toBeNull()
    expect(
      within(sidebar).queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: "Collapse sidebar" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(expectDesktopLauncher()).toBeVisible()
  })

  it("keeps the sidebar folded when closing Search returns focus before Enter is released", async () => {
    window.localStorage.setItem("ditto.v2.desktopSidebarCollapsed", "true")
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const toggle = screen.getByRole("button", { name: "Expand sidebar" })
    await fireEvent.click(screen.getByRole("button", { name: "Search Ditto" }))
    await fireEvent.click(screen.getByRole("button", { name: "Close search" }))
    await waitFor(() => expect(toggle).toHaveFocus())
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(toggle, held)).toBe(false)
    expect(fireEvent.keyDown(toggle, { ...held, isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(toggle, { ...held, keyCode: 229 })).toBe(true)
    fireEvent.keyUp(toggle, { key: "Enter" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    if (fireEvent.keyDown(toggle, { key: "Enter" }))
      await fireEvent.click(toggle, { detail: 0 })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
  })

  it("keeps the desktop sidebar toggle in the top bar, outside the sidebar, and folds the pane to an icon rail", async () => {
    window.localStorage.setItem("ditto.v2.desktopSidebarCollapsed", "true")

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)

    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    const studioSidebar = sidebar.querySelector<HTMLElement>(".studio-sidebar")!
    const pane = document.getElementById("desktop-context-pane")!
    expect(studioSidebar).toContainElement(pane)
    expect(
      within(sidebar).queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
    expect(sidebar).toHaveAttribute("data-sidebar-state", "collapsed")

    // One toggle, owned by the shell rather than the sidebar, so collapsing
    // the panel can never take the control with it.
    const toggle = screen.getByRole("button", { name: "Expand sidebar" })
    expect(toggle).toHaveClass("shell-sidebar-toggle")
    expect(toggle.closest(".shell-sidebar-controls")).not.toBeNull()
    expect(studioSidebar).not.toContainElement(toggle)
    expect(sidebar).not.toContainElement(toggle)
    // It sits above the sidebar's own controls, so Tab reaches it before them
    // (DITTO-4084).
    expect(
      toggle.compareDocumentPosition(sidebar) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      screen.getAllByRole("button", { name: "Expand sidebar" })
    ).toHaveLength(1)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).toHaveAttribute("aria-controls", "desktop-context-pane")

    // Collapsed hides the panel and shows the icon rail in its place.
    expect(pane).not.toBeVisible()
    expect(pane.hasAttribute("inert") || pane.inert === true).toBe(true)
    const controls = toggle.closest<HTMLElement>(".shell-sidebar-controls")!
    expect(
      within(controls).queryByRole("button", { name: "New chat" })
    ).toBeNull()

    // The rail carries Search, New chat and the launcher, so Library, Code
    // and the other tools stay one click away. It mounts one task after the
    // fold, so the fold itself never waits on the data it reads
    // (DITTO-2802).
    const rail = await within(sidebar).findByRole("navigation", {
      name: "Collapsed sidebar",
    })
    expect(within(rail).getByRole("button", { name: "Search" })).toBeVisible()
    await fireEvent.click(
      within(rail).getByRole("button", { name: "New chat" })
    )
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    // The account and Settings close the rail, as they close the panel.
    expect(
      within(rail).getByRole("button", { name: /Account menu for/ })
    ).toBeVisible()
    const launcher = within(rail).getByRole("button", {
      name: "Tools",
    })
    expect(launcher).toBeVisible()
    const menu = await openMenu(launcher)
    for (const name of ["Library", "Temporary chat"])
      expect(within(menu).getByRole("menuitem", { name })).toBeVisible()
    // Customize is folded into Settings (DITTO-2472).
    expect(
      within(menu).queryByRole("menuitem", { name: "Customize" })
    ).toBeNull()
    await choose(within(menu).getByRole("menuitem", { name: "Library" }))
    expect(mocks.openPrimary).toHaveBeenCalledWith("files")
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())

    await fireEvent.click(toggle)

    expect(sidebar).toHaveAttribute("data-sidebar-state", "expanded")
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBe(
      toggle
    )
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(pane).toBeVisible()
    expect(
      within(sidebar).queryByRole("navigation", { name: "Collapsed sidebar" })
    ).toBeNull()
    await waitFor(() => expect(toggle).toHaveFocus())

    await fireEvent.click(toggle)

    // The fold itself is synchronous; the rail follows one task later.
    expect(sidebar).toHaveAttribute("data-sidebar-state", "collapsed")
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBe(toggle)
    expect(pane).not.toBeVisible()
    const refolded = await within(sidebar).findByRole("navigation", {
      name: "Collapsed sidebar",
    })
    expect(
      within(refolded).getByRole("button", { name: "Tools" })
    ).toBeVisible()
    await waitFor(() => expect(toggle).toHaveFocus())
  })

  it("focuses the mobile search field during the tap before any animation frame", () => {
    setIsDesktop(false)
    flush()
    const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1)
    const { unmount } = render(() => (
      <Shell chatFeed={<div>Chat canvas</div>} />
    ))
    try {
      const header = document.querySelector<HTMLElement>(".shell-header")!
      fireEvent.click(
        within(header).getByRole("button", { name: "Search Ditto" })
      )
      flush()

      const input = within(header).getByRole("textbox", {
        name: "Search Ditto",
      })
      expect(input.isConnected).toBe(true)
      expect(input).toHaveFocus()
    } finally {
      unmount()
      frame.mockRestore()
    }
  })

  it.each([true, false])(
    "opens search in the existing header and restores visible navigation focus on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      flush()
      render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
      const header = document.querySelector<HTMLElement>(".shell-header")!
      const main = screen.getByRole("main")
      const search = within(header).getByRole("button", {
        name: "Search Ditto",
      })
      const cards = within(header).getByTestId("card-indicator")
      if (desktop) {
        const sidebar = screen.getByRole("complementary", {
          name: "Ditto navigation",
        })
        expect(
          within(sidebar).queryByRole("button", { name: "Search Ditto" })
        ).toBeNull()
        expect(
          within(header).getByRole("heading", { name: "Chats" })
        ).toBeVisible()
        expect(
          within(sidebar).getByRole("button", { name: /^Search$/ })
        ).toBeVisible()
      } else {
        const leadingActions = header.querySelector(".studio-header-leading")
        expect(leadingActions).not.toBeNull()
        expect(leadingActions).toContainElement(
          within(header).getByRole("button", { name: "Open app menu" })
        )
      }
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()

      await fireEvent.click(search)

      const palette = within(header).getByTestId("quick-search-palette")
      expect(palette).toHaveAttribute("data-presentation", "header")
      expect(screen.getAllByTestId("quick-search-palette")).toHaveLength(1)
      expect(document.querySelector(".shell-header")).toBe(header)
      expect(screen.getByRole("main")).toBe(main)
      for (const control of [search, cards]) {
        expect(control.isConnected).toBe(true)
        const hiddenChrome = control.closest<HTMLElement>(
          '[aria-hidden="true"]'
        )
        expect(hiddenChrome).not.toBeNull()
        expect(hiddenChrome?.hasAttribute("inert") || hiddenChrome?.inert).toBe(
          true
        )
      }

      within(palette).getByRole("textbox").focus()
      await fireEvent.click(
        within(palette).getByRole("button", { name: "Close search" })
      )

      await waitFor(() =>
        expect(
          screen.getByRole("button", {
            name: desktop ? /^Search$/ : /^Open app menu$/,
          })
        ).toHaveFocus()
      )
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()
      expect(within(header).getByTestId("card-indicator")).toBe(cards)
      expect(screen.getByRole("main")).toBe(main)
    }
  )

  it.each([true, false])(
    "toggles one quick-search owner with the global shortcut on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      flush()
      render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
      const header = document.querySelector<HTMLElement>(".shell-header")!
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()

      const quickSearchHotkey = mocks.createHotkey.mock.calls.find(
        ([binding]) => {
          const shortcut = (
            binding as () => { key: string; mod?: boolean; shift?: boolean }
          )()
          return shortcut.key === "K" && shortcut.mod && !shortcut.shift
        }
      )
      expect(quickSearchHotkey).toBeDefined()
      const toggle = quickSearchHotkey?.[1] as () => void
      toggle()
      flush()
      const palette = screen.getByTestId("quick-search-palette")
      expect(palette).toBeVisible()
      expect(screen.getAllByTestId("quick-search-palette")).toHaveLength(1)
      expect(palette).toHaveAttribute("data-presentation", "header")
      expect(header.contains(palette)).toBe(true)
      toggle()
      flush()
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()
      await waitFor(() =>
        expect(
          screen.getByRole("button", {
            name: desktop ? /^Search$/ : /^Open app menu$/,
          })
        ).toHaveFocus()
      )
    }
  )

  it("preserves the same search field and query when resizing between desktop and mobile", async () => {
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const header = document.querySelector<HTMLElement>(".shell-header")!
    const main = screen.getByRole("main")
    await fireEvent.click(
      within(header).getByRole("button", { name: "Search Ditto" })
    )
    const palette = screen.getByTestId("quick-search-palette")
    const input = within(palette).getByRole("textbox")
    await fireEvent.input(input, { target: { value: "mobile parity" } })
    input.focus()

    setIsDesktop(false)
    flush()

    expect(screen.getByTestId("quick-search-palette")).toBe(palette)
    expect(palette).toHaveAttribute("data-presentation", "header")
    expect(header.contains(palette)).toBe(true)
    expect(within(palette).getByRole("textbox")).toBe(input)
    expect(input).toHaveValue("mobile parity")
    expect(input).toHaveFocus()
    expect(screen.getAllByTestId("quick-search-palette")).toHaveLength(1)
    expect(screen.getByRole("main")).toBe(main)

    setIsDesktop(true)
    flush()

    expect(screen.getByTestId("quick-search-palette")).toBe(palette)
    expect(palette).toHaveAttribute("data-presentation", "header")
    expect(header.contains(palette)).toBe(true)
    expect(screen.getAllByTestId("quick-search-palette")).toHaveLength(1)
    expect(within(palette).getByRole("textbox")).toBe(input)
    expect(input).toHaveValue("mobile parity")
    expect(input).toHaveFocus()
    expect(screen.getByRole("main")).toBe(main)
  })

  it("does not reopen the phone app menu on held Enter after navigation", async () => {
    setIsDesktop(false)
    setMainSurface("chat")
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const header = document.querySelector<HTMLElement>(".shell-header")!
    const button = within(header).getByRole("button", { name: "Open app menu" })
    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(
      false
    )
    expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
    await fireEvent.click(button)
    expect(
      await screen.findByRole("dialog", { name: "App menu" })
    ).toBeVisible()
  })

  it("steps the phone home aside on any explicit navigation, even to where you already are", async () => {
    // A notification, live action or quick search can open a chat while
    // home covers the stage; it must come forward (DITTO-3169). Re-opening
    // the chat already underneath changes no state, so the close follows the
    // navigation command, not a state diff.
    setIsDesktop(false)
    setMainSurface("chat")
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const header = document.querySelector<HTMLElement>(".shell-header")!
    await fireEvent.click(
      within(header).getByRole("button", { name: "Open app menu" })
    )
    expect(
      await screen.findByRole("dialog", { name: "App menu" })
    ).toBeInTheDocument()
    announceSurfaceNavigation()
    flush()
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
    )
  })

  it("reveals the graph when the mobile home resolves to a reader Space", async () => {
    setIsDesktop(false)
    setMainSurface("chat")
    const [key, setKey] = createSignal<string | null>(null)
    render(() => (
      <Shell landOnMobileHome readerKey={key()} chatFeed={<div>Graph</div>} />
    ))
    expect(screen.getByRole("dialog", { name: "App menu" })).toBeInTheDocument()
    setKey("app_example")
    flush()
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
    )
  })

  it("leaves Escape to a dialog opened from the mobile Agents home", async () => {
    setIsDesktop(false)
    setMainSurface("chat")
    const priorPath = window.location.pathname
    window.history.replaceState({}, "", "/")
    const editor = document.createElement("div")
    editor.dataset.modalRoot = "true"
    // The first number that the modal provider gives out.
    editor.dataset.modalZIndex = "1"
    editor.tabIndex = -1
    const closeEditor = vi.fn()
    let release: (() => void) | undefined
    try {
      render(() => <Shell landOnMobileHome chatFeed={<div>Chat canvas</div>} />)
      const home = screen.getByRole("dialog", { name: "App menu" })
      document.body.appendChild(editor)
      release = activateModalFocusTrap({
        modalElement: editor,
        onClose: closeEditor,
      })
      await waitFor(() => expect(editor).toHaveFocus())

      fireEvent.keyDown(editor, { key: "Escape" })
      flush()
      expect(closeEditor).toHaveBeenCalledOnce()
      expect(home.closest(".studio-mobile-overlay")).not.toHaveClass(
        "is-closing"
      )

      // With the dialog gone, Escape belongs to the home again.
      release()
      editor.remove()
      fireEvent.keyDown(home, { key: "Escape" })
      flush()
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )
    } finally {
      release?.()
      editor.remove()
      window.history.replaceState({}, "", priorPath)
    }
  })

  it("starts already on the mobile Agents home without slide-in animation and stays there through cold launch hydration", async () => {
    setIsDesktop(false)
    setMainSurface("chat")
    const priorPath = window.location.pathname
    window.history.replaceState({}, "", "/")
    try {
      render(() => <Shell landOnMobileHome chatFeed={<div>Chat canvas</div>} />)
      // Available on initial render with `.is-instant` (no slide-in animation
      // or flash of Main Ditto underneath).
      const dialog = screen.getByRole("dialog", { name: "App menu" })
      expect(dialog).toBeInTheDocument()
      expect(dialog.closest(".studio-mobile-overlay")).toHaveClass("is-instant")

      // Quiet launch hydration must not dismiss the phone home.
      setMainSurface("chat")
      flush()
      expect(screen.getByRole("dialog", { name: "App menu" })).toBe(dialog)

      // An explicit user navigation clears `.is-instant` and steps home aside.
      announceSurfaceNavigation()
      flush()
      expect(dialog.closest(".studio-mobile-overlay")).not.toHaveClass(
        "is-instant"
      )
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )
    } finally {
      window.history.replaceState({}, "", priorPath)
    }
  })

  it("builds the chat hidden behind the phone home only after home lists its agents", async () => {
    setIsDesktop(false)
    setMainSurface("chat")
    setMobileHomeListed(false)
    const priorPath = window.location.pathname
    window.history.replaceState({}, "", "/")
    try {
      render(() => <Shell landOnMobileHome chatFeed={<div>Chat canvas</div>} />)
      const main = document.getElementById("main-content")
      expect(screen.queryByText("Chat canvas")).toBeNull()

      setMobileHomeListed(true)
      flush()
      expect(screen.queryByText("Chat canvas")).toBeNull()
      const chat = await screen.findByText("Chat canvas")
      expect(document.getElementById("main-content")).toBe(main)

      // Leaving home shows the chat that is already there.
      announceSurfaceNavigation()
      flush()
      expect(screen.getByText("Chat canvas")).toBe(chat)
    } finally {
      window.history.replaceState({}, "", priorPath)
    }
  })

  it("builds the chat at once when the phone home is left before it lists agents", () => {
    setIsDesktop(false)
    setMainSurface("chat")
    setMobileHomeListed(false)
    const priorPath = window.location.pathname
    window.history.replaceState({}, "", "/")
    try {
      render(() => <Shell landOnMobileHome chatFeed={<div>Chat canvas</div>} />)
      expect(screen.queryByText("Chat canvas")).toBeNull()
      announceSurfaceNavigation()
      flush()
      expect(screen.getByText("Chat canvas")).toBeInTheDocument()
    } finally {
      window.history.replaceState({}, "", priorPath)
    }
  })

  it("builds the chat behind the phone home even if the agents never load", () => {
    setIsDesktop(false)
    setMainSurface("chat")
    setMobileHomeListed(false)
    const priorPath = window.location.pathname
    window.history.replaceState({}, "", "/")
    vi.useFakeTimers()
    try {
      render(() => <Shell landOnMobileHome chatFeed={<div>Chat canvas</div>} />)
      expect(screen.queryByText("Chat canvas")).toBeNull()
      vi.advanceTimersByTime(1500)
      flush()
      expect(screen.getByText("Chat canvas")).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
      window.history.replaceState({}, "", priorPath)
    }
  })

  it("returns to the mobile Agents home screen on hardware/browser Back instead of cycling through chats", async () => {
    setIsDesktop(false)
    setMainSurface("chat")
    const priorPath = window.location.pathname
    window.history.replaceState({}, "", "/")
    const backSpy = vi
      .spyOn(window.history, "back")
      .mockImplementation(() => {})
    try {
      render(() => <Shell landOnMobileHome chatFeed={<div>Chat canvas</div>} />)
      expect(screen.getByRole("dialog", { name: "App menu" })).toBeVisible()
      expect(
        (window.history.state as { dittoMobileNav?: string } | null)
          ?.dittoMobileNav
      ).toBe("home")

      // Leaving mobile home pushes a single stage entry above home.
      announceSurfaceNavigation()
      flush()
      expect(
        (window.history.state as { dittoMobileNav?: string } | null)
          ?.dittoMobileNav
      ).toBe("stage")
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )

      // Hardware/browser Back pops back to the home entry and re-opens mobile home.
      window.history.replaceState({ dittoMobileNav: "home" }, "", "/")
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { dittoMobileNav: "home" } })
      )
      flush()
      expect(screen.getByRole("dialog", { name: "App menu" })).toBeVisible()

      // Entering another chat and tapping the in-app Back button pops the stage entry.
      announceSurfaceNavigation()
      flush()
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )
      expect(
        (window.history.state as { dittoMobileNav?: string } | null)
          ?.dittoMobileNav
      ).toBe("stage")

      const header = document.querySelector<HTMLElement>(".shell-header")!
      fireEvent.click(
        within(header).getByRole("button", { name: "Open app menu" })
      )
      flush()
      expect(screen.getByRole("dialog", { name: "App menu" })).toBeVisible()
      expect(backSpy).toHaveBeenCalledTimes(1)
    } finally {
      backSpy.mockRestore()
      window.history.replaceState({}, "", priorPath)
    }
  })

  it("restores the stage entry and defers mobile home when Back hits a blocking leave guard", async () => {
    setIsDesktop(false)
    setMainSurface("chat")
    const priorPath = window.location.pathname
    window.history.replaceState({}, "", "/")
    let resolveGuard!: (allowed: boolean) => void
    let dirty = true
    const { registerSurfaceLeaveGuard } =
      await import("@/lib/surfaceLeaveGuard")
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => dirty,
      beforeLeave: () =>
        new Promise<boolean>((resolve) => {
          resolveGuard = resolve
        }),
    })
    const backSpy = vi
      .spyOn(window.history, "back")
      .mockImplementation(() => {})
    try {
      render(() => <Shell landOnMobileHome chatFeed={<div>Chat canvas</div>} />)
      announceSurfaceNavigation()
      flush()
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )

      // Back pops to home while guard blocks: home must stay closed and stage restored.
      window.history.replaceState({ dittoMobileNav: "home" }, "", "/")
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { dittoMobileNav: "home" } })
      )
      flush()
      expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      expect(
        (window.history.state as { dittoMobileNav?: string } | null)
          ?.dittoMobileNav
      ).toBe("stage")

      // Even if shouldBlock flips false while the transaction is still awaiting,
      // another Back must not open mobile home prematurely.
      dirty = false
      window.history.replaceState({ dittoMobileNav: "home" }, "", "/")
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { dittoMobileNav: "home" } })
      )
      flush()
      expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()

      // Approving the guard replays opening mobile home.
      resolveGuard(true)
      await waitFor(() =>
        expect(screen.getByRole("dialog", { name: "App menu" })).toBeVisible()
      )
    } finally {
      unregister()
      backSpy.mockRestore()
      window.history.replaceState({}, "", priorPath)
    }
  })

  it("opens mobile home after a router-owned pending leave guard approves, closes on untagged popstate, and cleans up popstate on unmount", async () => {
    setIsDesktop(false)
    setMainSurface("chat")
    const priorPath = window.location.pathname
    window.history.replaceState({}, "", "/")
    let resolveGuard!: (allowed: boolean) => void
    const routerRetry = vi.fn()
    const { deferSurfaceLeave, registerSurfaceLeaveGuard } =
      await import("@/lib/surfaceLeaveGuard")
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () =>
        new Promise<boolean>((resolve) => {
          resolveGuard = resolve
        }),
    })
    try {
      const { unmount } = render(() => (
        <Shell landOnMobileHome chatFeed={<div>Chat canvas</div>} />
      ))
      announceSurfaceNavigation()
      flush()
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )

      // Router's useBeforeLeave already started a pending leave transaction.
      expect(deferSurfaceLeave(routerRetry)).toBe(true)
      window.history.replaceState({ dittoMobileNav: "home" }, "", "/")
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { dittoMobileNav: "home" } })
      )
      flush()
      expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()

      // Approving runs the router retry AND opens mobile home.
      resolveGuard(true)
      await waitFor(() => {
        expect(routerRetry).toHaveBeenCalledTimes(1)
        expect(screen.getByRole("dialog", { name: "App menu" })).toBeVisible()
      })

      // Popping to an untagged route closes mobile home instead of leaving it stuck open.
      window.history.replaceState({ _depth: 0 }, "", "/chat/earlier")
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { _depth: 0 } })
      )
      flush()
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )

      // Unmounting removes the popstate listener so it never fires after cleanup.
      const removeSpy = vi.spyOn(window, "removeEventListener")
      unmount()
      expect(removeSpy).toHaveBeenCalledWith("popstate", expect.any(Function))
      removeSpy.mockRestore()
    } finally {
      unregister()
      window.history.replaceState({}, "", priorPath)
    }
  })

  it("pushes a mobile drill history entry for Chat Apps so hardware Back returns home and chat Back returns to the app list", async () => {
    setIsDesktop(false)
    setMainSurface("chat")
    const priorPath = window.location.pathname
    window.history.replaceState({}, "", "/")
    const { setSidebarDrill, sidebarDrill } = await import("./agentPane")
    setSidebarDrill(null)
    const backSpy = vi
      .spyOn(window.history, "back")
      .mockImplementation(() => {})
    try {
      render(() => <Shell landOnMobileHome chatFeed={<div>Chat canvas</div>} />)
      flush()
      expect(
        (window.history.state as { dittoMobileNav?: string } | null)
          ?.dittoMobileNav
      ).toBe("home")

      // Tapping a Chat App (e.g. Telegram) pushes a single drill entry above home.
      setSidebarDrill({ kind: "app", provider: "telegram" })
      flush()
      expect(
        (window.history.state as { dittoMobileNav?: string } | null)
          ?.dittoMobileNav
      ).toBe("drill")

      // Hardware/browser Back from the Chat App list returns directly to mobile home.
      window.history.replaceState({ dittoMobileNav: "home" }, "", "/")
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { dittoMobileNav: "home" } })
      )
      flush()
      expect(sidebarDrill()).toBeNull()
      expect(screen.getByRole("dialog", { name: "App menu" })).toBeVisible()
      expect(backSpy).not.toHaveBeenCalled()

      // Tapping Telegram again pushes drill, and opening a Telegram chat pushes stage above drill.
      setSidebarDrill({ kind: "app", provider: "telegram" })
      flush()
      expect(
        (window.history.state as { dittoMobileNav?: string } | null)
          ?.dittoMobileNav
      ).toBe("drill")

      announceSurfaceNavigation()
      flush()
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )
      expect(
        (window.history.state as { dittoMobileNav?: string } | null)
          ?.dittoMobileNav
      ).toBe("stage")

      // Hardware Back from the Telegram chat returns to the Telegram chat list (drill),
      // and a second hardware Back returns to mobile home.
      window.history.replaceState({ dittoMobileNav: "drill" }, "", "/")
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { dittoMobileNav: "drill" } })
      )
      flush()
      expect(screen.getByRole("dialog", { name: "App menu" })).toBeVisible()
      expect(sidebarDrill()).toEqual({ kind: "app", provider: "telegram" })

      // Tapping in-app "< All agents" clears the drill and pops the drill entry.
      setSidebarDrill(null)
      flush()
      expect(backSpy).toHaveBeenCalledTimes(1)
    } finally {
      setSidebarDrill(null)
      backSpy.mockRestore()
      window.history.replaceState({}, "", priorPath)
    }
  })

  it("preserves drill history across a pending stage pop and skips restoring disconnected app drills", async () => {
    setIsDesktop(false)
    setMainSurface("chat")
    const priorPath = window.location.pathname
    window.history.replaceState({}, "", "/")
    const { setSidebarDrill, sidebarDrill } = await import("./agentPane")
    setSidebarDrill(null)
    mocks.sidebarProviders = [{ provider: "telegram", total: 3, unread: 1 }]
    const backSpy = vi
      .spyOn(window.history, "back")
      .mockImplementation(() => {})
    try {
      render(() => <Shell landOnMobileHome chatFeed={<div>Chat canvas</div>} />)
      flush()
      // Open a chat from home (pushes stage), then tap header Back (starts pending stage pop).
      announceSurfaceNavigation()
      flush()
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )
      fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
      flush()
      expect(backSpy).toHaveBeenCalledTimes(1)

      // Before the stage pop lands on home, select a Chat App drill.
      setSidebarDrill({ kind: "app", provider: "telegram" })
      flush()
      // Now the stage pop lands on home: Shell must push the deferred drill entry.
      window.history.replaceState({ dittoMobileNav: "home" }, "", "/")
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { dittoMobileNav: "home" } })
      )
      flush()
      expect(
        (window.history.state as { dittoMobileNav?: string } | null)
          ?.dittoMobileNav
      ).toBe("drill")

      // Open a chat from that drill, disconnect Telegram, then press Back to drill:
      // the disconnected app drill must be cleared instead of restored.
      announceSurfaceNavigation()
      flush()
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )
      setSidebarDrill(null)
      mocks.sidebarProviders = []
      window.history.replaceState({ dittoMobileNav: "drill" }, "", "/")
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { dittoMobileNav: "drill" } })
      )
      flush()
      expect(screen.getByRole("dialog", { name: "App menu" })).toBeVisible()
      expect(sidebarDrill()).toBeNull()
    } finally {
      mocks.sidebarProviders = undefined
      setSidebarDrill(null)
      backSpy.mockRestore()
      window.history.replaceState({}, "", priorPath)
    }
  })

  it("keeps the phone home open when the surface or chat changes by itself", async () => {
    // A deleted or unreadable chat falls back to Main, a pending chat takes
    // its saved id: none of that is the person navigating, so home stays.
    setIsDesktop(false)
    setMainSurface("chat")
    mocks.activeThreadID = "chat-1"
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const header = document.querySelector<HTMLElement>(".shell-header")!
    await fireEvent.click(
      within(header).getByRole("button", { name: "Open app menu" })
    )
    const home = await screen.findByRole("dialog", { name: "App menu" })
    mocks.activeThreadID = null
    setMainSurface("files")
    flush()
    expect(home.isConnected).toBe(true)
    expect(screen.getByRole("dialog", { name: "App menu" })).toBe(home)
  })

  it("hands mobile sidebar search to the header without stealing input focus", async () => {
    setIsDesktop(false)
    flush()
    // The real portal host must remain unused for header search.
    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.append(modalRoot)
    const { unmount } = render(() => (
      <Shell chatFeed={<div>Chat canvas</div>} />
    ))
    try {
      const header = document.querySelector<HTMLElement>(".shell-header")!
      const profile = within(header).getByRole("button", {
        name: "Open app menu",
      })
      profile.focus()
      await fireEvent.click(profile)
      const drawer = await screen.findByRole("dialog", {
        name: "App menu",
      })
      // The phone home has no header Search button: search lives in the
      // bottom dock, whose sheet hands a typed term to the header search.
      await fireEvent.click(
        within(drawer).getByRole("button", { name: "Search agents and chats" })
      )
      const sheet = await screen.findByRole("dialog", {
        name: "Search agents and chats",
      })
      await fireEvent.input(
        within(sheet).getByRole("searchbox", {
          name: "Search agents and chats",
        }),
        { target: { value: "roadmap" } }
      )
      await fireEvent.click(
        within(sheet).getByRole("button", {
          name: "Search chats, files and memories for “roadmap”",
        })
      )

      const palette = screen.getByTestId("quick-search-palette")
      expect(modalRoot.contains(palette)).toBe(false)
      expect(palette).toHaveAttribute("data-presentation", "header")
      expect(header.contains(palette)).toBe(true)
      expect(screen.getAllByTestId("quick-search-palette")).toHaveLength(1)
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )
      expect(
        screen.queryByRole("dialog", { name: "Search agents and chats" })
      ).toBeNull()
      const input = header.querySelector<HTMLInputElement>(
        ".quick-search.is-header input"
      )!
      expect(input).toHaveFocus()
      expect(input).toHaveValue("roadmap")
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
      expect(input).toHaveFocus()
      await fireEvent.click(
        within(palette).getByRole("button", { name: "Close search" })
      )
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()
      await waitFor(() => expect(profile).toHaveFocus())
    } finally {
      unmount()
      modalRoot.remove()
    }
  })

  it.each([true, false])(
    "does not steal destination focus when a result closes search on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      flush()
      render(() => <Shell chatFeed={<input aria-label="Chat composer" />} />)
      const header = document.querySelector<HTMLElement>(".shell-header")!
      const main = screen.getByRole("main")
      await fireEvent.click(
        within(header).getByRole("button", { name: "Search Ditto" })
      )
      await fireEvent.click(
        screen.getByRole("button", { name: "Complete search selection" })
      )
      // QuickSearch's real result handler closes before it navigates and focuses
      // the composer. A deferred trigger-focus restore must not override that.
      setMainSurface("chat")
      flush()
      const composer = screen.getByRole("textbox", { name: "Chat composer" })
      composer.focus()
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )

      expect(composer).toHaveFocus()
      expect(screen.queryByTestId("quick-search-palette")).toBeNull()
      expect(screen.getByRole("main")).toBe(main)
    }
  )

  it("opens chat-scoped header search without navigating away from the current conversation", async () => {
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "chat-1"
    render(() => (
      <Shell chatFeed={<textarea aria-label="Draft" value="Unsent" />} />
    ))
    const main = screen.getByRole("main")
    const draft = screen.getByRole("textbox", { name: "Draft" })
    await fireEvent.input(draft, { target: { value: "Unsent" } })
    runChatSearchShortcut()
    flush()
    const palette = screen.getByTestId("quick-search-palette")
    expect(palette).toHaveAttribute("data-sections", "agents")
    expect(within(palette).getByRole("textbox")).toHaveFocus()
    expect(screen.getByRole("main")).toBe(main)
    expect(draft).toHaveValue("Unsent")
    expect(mocks.activeThreadID).toBe("chat-1")
    expect(mocks.openNewChat).not.toHaveBeenCalled()
  })

  const findThisChatHotkey = () =>
    mocks.createHotkey.mock.calls.find(([binding]) => {
      const shortcut = (
        binding as () => { key: string; mod?: boolean; shift?: boolean }
      )()
      return shortcut.key === "F" && shortcut.mod && !shortcut.shift
    })

  it("disables Mod+F while the mobile agents home covers the chat", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "chat-1"
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const options = findThisChatHotkey()?.[2] as () => { enabled: boolean }
    expect(options().enabled).toBe(true)
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    const drawer = await screen.findByRole("dialog", { name: "App menu" })
    expect(options().enabled).toBe(false)
    await fireEvent.keyDown(drawer, { key: "Escape" })
    await waitFor(() => expect(options().enabled).toBe(true))
  })

  it("opens this chat's search with Mod+F instead of a top-bar button", async () => {
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "chat-1"
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    expect(
      screen.queryByRole("button", { name: "Search this chat" })
    ).toBeNull()

    const thisChatHotkey = findThisChatHotkey()
    expect(thisChatHotkey).toBeDefined()
    const options = thisChatHotkey?.[2] as () => {
      enabled: boolean
      ignoreInputs: boolean
    }
    // Live while typing in the composer, so the browser's find never opens.
    expect(options()).toEqual({ enabled: true, ignoreInputs: false })

    expect(rightSidebarOpen()).toBe(false)
    if (!thisChatHotkey) throw new Error("Missing chat hotkey")
    ;(thisChatHotkey[1] as () => void)()
    flush()
    await waitFor(() => expect(rightSidebarOpen()).toBe(true))
    expect(
      screen.getByRole("region", { name: "Chat details" })
    ).toBeInTheDocument()
    expect(mocks.activeThreadID).toBe("chat-1")
  })

  it("opens a desktop file preview in the header without replacing shell owners", async () => {
    mocks.mainSurface = "chat"
    mocks.previewTarget = {
      artifactId: "artifact-from-chat",
      agentId: "agent-1",
      artifact: null,
    }

    render(() => (
      <Shell
        chatFeed={
          <section aria-label="Chat canvas">
            <textarea aria-label="Message Ditto" />
          </section>
        }
      />
    ))

    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    const main = screen.getByRole("main")
    const stage = main.closest<HTMLElement>(".shell-stage")!
    const columns = stage.style.gridTemplateColumns
    const chat = screen.getByRole("region", { name: "Chat canvas" })
    const composer = screen.getByRole("textbox", { name: "Message Ditto" })
    setRightSidebarOpen(true)
    flush()
    await screen.findByText("artifact-from-chat")
    const preview = screen.getByRole("region", {
      name: "Chat details",
    })

    expect(sidebar).toBeInTheDocument()
    expect(screen.getByRole("main")).toBe(main)
    expect(main).toContainElement(chat)
    expect(main).toContainElement(composer)
    expect(preview).toHaveTextContent("artifact-from-chat")
    expect(document.querySelector(".shell-header")).toContainElement(preview)
    expect(preview).toHaveClass("header-context-drawer")
    expect(stage.style.gridTemplateColumns).toBe(columns)

    await fireEvent.click(screen.getByRole("button", { name: "Back to files" }))
    expect(mocks.closeFilePreview).toHaveBeenCalledOnce()
  })

  it("names a chat attachment's preview and returns focus to the attachment on Escape", async () => {
    mocks.mainSurface = "chat"
    render(() => {
      const { viewArtifact } = useArtifactViewer()
      return (
        <Shell
          chatFeed={
            <button
              type="button"
              onClick={() => {
                mocks.previewTarget = {
                  artifactId: "note.md",
                  agentId: "agent-1",
                  artifact: null,
                  inChatDetails: true,
                }
                viewArtifact("note.md", "agent-1")
              }}
            >
              Open note
            </button>
          }
        />
      )
    })
    const attachment = screen.getByRole("button", { name: "Open note" })
    attachment.focus()
    await fireEvent.click(attachment)
    const pane = await screen.findByRole("region", { name: "File preview" })
    const close = await within(pane).findByRole("button", {
      name: "Back to files",
    })
    close.focus()
    await fireEvent.keyDown(close, { key: "Escape" })
    await waitFor(() => expect(document.activeElement).toBe(attachment))
  })

  it("keeps the file preview over the same chat when the viewport narrows", async () => {
    mocks.mainSurface = "chat"
    mocks.previewTarget = {
      artifactId: "artifact-from-chat",
      agentId: "agent-1",
      artifact: null,
    }

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    setRightSidebarOpen(true)
    flush()
    await screen.findByRole("region", { name: "Chat details" })

    setIsDesktop(false)
    flush()

    await waitFor(() => expect(rightSidebarOpen()).toBe(true))
    expect(
      screen.getByRole("region", { name: "Chat details" })
    ).toBeInTheDocument()
    expect(document.getElementById("main-content")).not.toHaveAttribute(
      "aria-hidden",
      "true"
    )
    expect(screen.getByRole("main").inert).toBeFalsy()
    expect(mocks.openFiles).not.toHaveBeenCalled()
    expect(mocks.closeFilePreview).not.toHaveBeenCalled()
  })

  it.each([
    [true, "memories"],
    [false, "memories"],
    [true, "settings"],
    [false, "settings"],
    [false, "files"],
    [false, "agent-tasks"],
    [false, "friends"],
  ] as const)(
    "closes context on desktop=%s when entering %s without hiding the destination",
    async (desktop, destination) => {
      setIsDesktop(desktop)
      flush()
      mocks.mainSurface = "chat"
      render(() => <Shell chatFeed={<textarea aria-label="Draft" />} />)
      const main = screen.getByRole("main")
      const draft = screen.getByRole("textbox", { name: "Draft" })
      await fireEvent.input(draft, { target: { value: "Keep the draft" } })
      setRightSidebarOpen(true)
      flush()
      await screen.findByRole("region", { name: "Chat details" })
      expect(main).not.toHaveAttribute("aria-hidden", "true")
      expect(main.hasAttribute("inert") || main.inert).toBeFalsy()

      setMainSurface(destination)
      flush()

      await waitFor(() => expect(rightSidebarOpen()).toBe(false))
      expect(screen.queryByRole("region", { name: "Chat details" })).toBeNull()
      expect(screen.getByRole("main")).toBe(main)
      expect(main).not.toHaveAttribute("aria-hidden", "true")
      expect(main.hasAttribute("inert") || main.inert).toBeFalsy()
      expect(screen.getByRole("textbox", { name: "Draft" })).toBe(draft)
      expect(draft).toHaveValue("Keep the draft")
    }
  )

  it("closes the global desktop preview when its shell session ends", async () => {
    mocks.mainSurface = "chat"
    mocks.previewTarget = {
      artifactId: "artifact-from-chat",
      agentId: "agent-1",
      artifact: null,
    }

    const { unmount } = render(() => (
      <Shell chatFeed={<div>Chat canvas</div>} />
    ))
    setRightPaneTab("files")
    flush()
    setRightSidebarOpen(true)
    flush()
    // The preview now lives in the Files tab of the shared context pane.
    await screen.findByRole("region", { name: "Chat details" })

    unmount()
    flush()

    expect(rightSidebarOpen()).toBe(false)
  })

  it.each([true, false])(
    "keeps the chat accessible at its full width under header details on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      flush()
      mocks.mainSurface = "chat"
      render(() => <Shell chatFeed={<textarea aria-label="Message Ditto" />} />)
      const header = document.querySelector<HTMLElement>(".shell-header")!
      const main = screen.getByRole("main")
      const stage = main.closest<HTMLElement>(".shell-stage")!
      const columns = stage.style.gridTemplateColumns
      const composer = screen.getByRole("textbox", { name: "Message Ditto" })
      const trigger = within(header).getByRole("button", {
        name: /, chat details$/,
      })
      await fireEvent.input(composer, { target: { value: "Keep this draft" } })
      await fireEvent.click(trigger)
      const pane = await screen.findByRole("region", { name: "Chat details" })

      expect(header).toContainElement(pane)
      expect(pane).toHaveClass("header-context-drawer")
      expect(pane).toHaveAttribute("id", "v2-context-right-pane")
      await waitFor(() =>
        expect(pane.querySelector('[data-header-drawer="true"]')).not.toBeNull()
      )
      expect(header).toHaveAttribute("data-header-drawer-layout", "context")
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      expect(trigger).toHaveAttribute("aria-controls", pane.id)
      expect(screen.getByRole("main")).toBe(main)
      expect(main).not.toHaveAttribute("aria-hidden", "true")
      expect(main.hasAttribute("inert") || main.inert).toBeFalsy()
      expect(main.style.visibility).not.toBe("hidden")
      expect(stage.style.gridTemplateColumns).toBe(columns)
      expect(screen.getByRole("textbox", { name: "Message Ditto" })).toBe(
        composer
      )
      expect(composer).toHaveValue("Keep this draft")

      const close = within(pane).getByRole("button", {
        name: "Close context pane",
      })
      close.focus()
      await fireEvent.click(close)
      expect(screen.queryByRole("region", { name: "Chat details" })).toBeNull()
      expect(screen.getByRole("main")).toBe(main)
      expect(stage.style.gridTemplateColumns).toBe(columns)
      expect(composer).toHaveValue("Keep this draft")
      await waitFor(() => expect(trigger).toHaveFocus())

      // A held Enter can reach the trigger as focus returns from Close.
      expect(fireEvent.keyDown(trigger, { key: "Enter", repeat: true })).toBe(
        false
      )
      expect(fireEvent.keyDown(trigger, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(trigger, { key: " ", repeat: true })).toBe(true)
    }
  )

  it("keeps desktop details above a composer replaced while details stay open", async () => {
    setIsDesktop(true)
    flush()
    mocks.mainSurface = "chat"
    const [composerShown, setComposerShown] = createSignal(true)
    let composerTop = 700
    const box = (x: number, y: number, width: number, height: number) =>
      ({
        x,
        y,
        left: x,
        top: y,
        width,
        height,
        right: x + width,
        bottom: y + height,
        toJSON: () => ({}),
      }) as DOMRect
    const rects = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        if (this.classList.contains("header-context-drawer"))
          return box(867, 49, 400, 600)
        if (this.classList.contains("composer-shell-root"))
          return box(300, composerTop, 900, 60)
        return box(0, 0, 0, 0)
      })
    try {
      render(() => (
        <Shell
          chatFeed={
            <Show when={composerShown()}>
              <div class="composer-shell-root" />
            </Show>
          }
        />
      ))
      const header = document.querySelector<HTMLElement>(".shell-header")!
      await fireEvent.click(
        within(header).getByRole("button", { name: /, chat details$/ })
      )
      const pane = await screen.findByRole("region", { name: "Chat details" })
      const height = () => pane.style.getPropertyValue("--app-details-height")
      // 12px above the composer's top edge, measured from the pane's top.
      await waitFor(() => expect(height()).toBe(`${700 - 12 - 49}px`))

      setComposerShown(false)
      flush()
      await waitFor(() =>
        expect(height()).toBe(`${window.innerHeight - 12 - 49}px`)
      )

      // With no composer mounted, unrelated churn (a streaming reply, say)
      // is not a reason to search the whole document for one.
      const query = vi.spyOn(document, "querySelector")
      const churn = document.body.appendChild(document.createElement("div"))
      // Observers are notified in creation order, so once one made now has
      // seen a batch, the pane's observer (made when details opened) has too.
      const delivered = () =>
        new Promise<void>((resolve) => {
          const after = new MutationObserver(() => {
            after.disconnect()
            resolve()
          })
          after.observe(churn, { childList: true })
        })
      for (let i = 0; i < 5; i += 1) {
        const seen = delivered()
        churn.appendChild(document.createElement("span")).textContent = "tok"
        await seen
      }
      const composerQueries = query.mock.calls.filter(
        ([selector]) => selector === ".composer-shell-root"
      )
      query.mockRestore()
      churn.remove()
      expect(composerQueries).toHaveLength(0)

      // A different composer mounts while details stay open; nothing resizes.
      composerTop = 600
      setComposerShown(true)
      flush()
      await waitFor(() => expect(height()).toBe(`${600 - 12 - 49}px`))
      expect(screen.getByRole("region", { name: "Chat details" })).toBe(pane)
    } finally {
      rects.mockRestore()
    }
  })

  it("keeps mobile header drawers above the composer on short viewports", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "chat"
    const box = (x: number, y: number, width: number, height: number) =>
      ({
        x,
        y,
        left: x,
        top: y,
        width,
        height,
        right: x + width,
        bottom: y + height,
        toJSON: () => ({}),
      }) as DOMRect
    const originalInnerHeight = window.innerHeight
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 420,
    })
    const rects = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        if (this.classList.contains("shell-header")) return box(0, 0, 390, 60)
        if (this.classList.contains("composer-shell-root"))
          return box(16, 360, 358, 52)
        return box(0, 0, 0, 0)
      })
    try {
      render(() => <Shell chatFeed={<div class="composer-shell-root" />} />)
      const header = document.querySelector<HTMLElement>(".shell-header")!
      toggleNotificationsPopover(true)
      flush()
      await waitFor(() =>
        expect(
          header.style.getPropertyValue("--app-header-drawer-max-height")
        ).toBe(`${360 - 12 - 55}px`)
      )
      toggleNotificationsPopover(false)
      flush()
      await waitFor(() =>
        expect(
          header.style.getPropertyValue("--app-header-drawer-max-height")
        ).toBe("")
      )
    } finally {
      rects.mockRestore()
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: originalInnerHeight,
      })
    }
  })

  it("clamps mobile drawer max-height below 120px and accounts for visualViewport.offsetTop", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "chat"
    const box = (x: number, y: number, width: number, height: number) =>
      ({
        x,
        y,
        left: x,
        top: y,
        width,
        height,
        right: x + width,
        bottom: y + height,
        toJSON: () => ({}),
      }) as DOMRect
    const visualViewport = Object.assign(new EventTarget(), {
      height: 240,
      offsetTop: 80,
    })
    const originalVisualViewport = window.visualViewport
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: visualViewport,
    })
    let composerTop = 140
    let composerBottom = 310
    const rects = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        if (this.classList.contains("shell-header")) return box(0, 0, 390, 60)
        if (this.classList.contains("composer-shell-root"))
          return box(16, composerTop, 358, composerBottom - composerTop)
        return box(0, 0, 0, 0)
      })
    try {
      render(() => <Shell chatFeed={<div class="composer-shell-root" />} />)
      const header = document.querySelector<HTMLElement>(".shell-header")!
      toggleNotificationsPopover(true)
      flush()
      // visualViewport bottom is 80 + 240 = 320; composer bottom 310 is docked within 160px.
      // Drawer top 55, composer top 140 less 12px gap = 128; 128 - 55 = 73px (< 120px floor).
      await waitFor(() =>
        expect(
          header.style.getPropertyValue("--app-header-drawer-max-height")
        ).toBe("73px")
      )

      // When composer sits higher than drawerTop + 12 at offsetTop 0, clamp at 0px rather than negative.
      visualViewport.offsetTop = 0
      composerTop = 60
      composerBottom = 200
      visualViewport.dispatchEvent(new Event("scroll"))
      await waitFor(() =>
        expect(
          header.style.getPropertyValue("--app-header-drawer-max-height")
        ).toBe("0px")
      )
      toggleNotificationsPopover(false)
      flush()
    } finally {
      rects.mockRestore()
      Object.defineProperty(window, "visualViewport", {
        configurable: true,
        value: originalVisualViewport,
      })
    }
  })

  it.each(["chat", "new-chat"] as const)(
    "keeps the active Space visible in %s until switching back",
    (surface) => {
      setIsDesktop(false)
      mocks.mainSurface = surface
      render(() => <Shell chatFeed={<textarea aria-label="Draft" />} />)
      const header = document.querySelector<HTMLElement>(".shell-header")!
      expect(header.querySelector(".chat-space-label")).toBeNull()
      setSpaceName("Sandbox")
      flush()
      expect(within(header).getByText("Space: Sandbox")).toBeVisible()
      setSpaceName("")
      flush()
      expect(header.querySelector(".chat-space-label")).toBeNull()
    }
  )

  it.each([true, false])(
    "gives only one header drawer ownership while switching chat details on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      flush()
      mocks.mainSurface = "chat"
      render(() => <Shell chatFeed={<textarea aria-label="Draft" />} />)
      const header = document.querySelector<HTMLElement>(".shell-header")!
      const main = screen.getByRole("main")
      // The space switcher lives in the sidebar now, never in the bar.
      expect(header.querySelector(".workspace-context")).toBeNull()

      await fireEvent.click(
        within(header).getByRole("button", { name: /, chat details$/ })
      )
      await screen.findByRole("region", { name: "Chat details" })
      expect(header).toHaveAttribute("data-header-drawer-layout", "context")

      toggleNotificationsPopover(true)
      flush()
      await waitFor(() => expect(rightSidebarOpen()).toBe(false))
      expect(notificationsPopoverOpen()).toBe(true)
      expect(header).toHaveAttribute(
        "data-header-drawer-layout",
        "notifications"
      )
      expect(screen.queryByRole("region", { name: "Chat details" })).toBeNull()

      setRightSidebarOpen(true)
      flush()
      await screen.findByRole("region", { name: "Chat details" })
      expect(notificationsPopoverOpen()).toBe(false)
      await fireEvent.click(
        within(header).getByRole("button", { name: "Search Ditto" })
      )
      expect(rightSidebarOpen()).toBe(false)
      expect(header).toHaveAttribute("data-header-drawer-layout", "search")
      expect(screen.queryByRole("region", { name: "Chat details" })).toBeNull()
      expect(
        screen.getByRole("search", { name: "Quick search" })
      ).toBeInTheDocument()

      setRightSidebarOpen(true)
      flush()
      expect(header.querySelector(".header-context-drawer")).toHaveAttribute(
        "data-active",
        "true"
      )
      expect(
        header.querySelector(".header-context-drawer")
      ).not.toHaveAttribute("aria-hidden", "true")
      await screen.findByRole("region", { name: "Chat details" })
      expect(screen.queryByRole("search", { name: "Quick search" })).toBeNull()
      expect(header).toHaveAttribute("data-header-drawer-layout", "context")
      expect(screen.getByRole("main")).toBe(main)
      expect(main.hasAttribute("inert") || main.inert).toBeFalsy()
    }
  )

  it.each([true, false])(
    "keeps chat details open after a double-click on the name on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      flush()
      mocks.mainSurface = "chat"
      render(() => <Shell chatFeed={<input aria-label="Draft" />} />)
      const trigger = screen.getByRole("button", { name: /, chat details$/ })
      await fireEvent.click(trigger, { detail: 1 })
      await fireEvent.click(trigger, { detail: 2 })
      expect(rightSidebarOpen()).toBe(true)

      // A later, separate click still closes them.
      const later = createEvent.click(trigger, { detail: 1 })
      Object.defineProperty(later, "timeStamp", {
        value: later.timeStamp + 600,
      })
      await fireEvent(trigger, later)
      expect(rightSidebarOpen()).toBe(false)
    }
  )

  it("leaves focus alone at startup, when no details were open", async () => {
    setIsDesktop(true)
    flush()
    mocks.mainSurface = "chat"
    render(() => <Shell chatFeed={<input aria-label="Draft" />} />)
    const trigger = screen.getByRole("button", { name: /, chat details$/ })
    // The return of focus is queued as a microtask.
    await Promise.resolve()
    expect(trigger).not.toHaveFocus()
    expect(document.body).toHaveFocus()
  })

  it.each([true, false])(
    "dismisses header details with Escape and restores the trigger on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      flush()
      mocks.mainSurface = "chat"
      render(() => <Shell chatFeed={<input aria-label="Draft" />} />)
      const trigger = screen.getByRole("button", { name: /, chat details$/ })
      await fireEvent.click(trigger)
      const pane = await screen.findByRole("region", { name: "Chat details" })
      await waitFor(() => expect(pane).toHaveFocus())
      const control = within(pane).getByRole("button", {
        name: "Back to files",
      })
      control.focus()
      await fireEvent.keyDown(control, { key: "Escape" })
      expect(rightSidebarOpen()).toBe(false)
      expect(screen.queryByRole("region", { name: "Chat details" })).toBeNull()
      await waitFor(() => expect(trigger).toHaveFocus())
      expect(screen.getByRole("textbox", { name: "Draft" })).toBeVisible()
    }
  )

  it("yields Escape and outside interactions while a chat artifact preview is fullscreen or has an owned overlay", async () => {
    setIsDesktop(true)
    flush()
    mocks.mainSurface = "chat"
    mocks.previewTarget = {
      artifactId: "artifact-from-chat",
      agentId: "agent-1",
      artifact: null,
    }
    render(() => <Shell chatFeed={<input aria-label="Draft" />} />)
    setRightSidebarDirectPreview(true)
    setRightSidebarOpen(true)
    setRightSidebarFullscreen(true)
    flush()
    const pane = await screen.findByRole("region", { name: "Chat details" })
    expect(pane).toHaveAttribute("data-fullscreen", "true")
    expect(pane).toHaveAttribute("data-file-preview", "true")

    // Escape in fullscreen must yield to FilePreview rather than closing the drawer.
    await fireEvent.keyDown(pane, { key: "Escape" })
    expect(rightSidebarOpen()).toBe(true)

    // Pointer/focus outside while fullscreen must not dismiss the viewer.
    const draft = screen.getByRole("textbox", { name: "Draft" })
    await fireEvent.pointerDown(draft)
    await fireEvent.focusIn(draft)
    expect(rightSidebarOpen()).toBe(true)

    // Exit fullscreen; owned portalled popover (e.g. Share) must keep the
    // drawer open on pointer/focus AND yield Escape even while focus stays on
    // a trigger inside the drawer.
    setRightSidebarFullscreen(false)
    flush()
    expect(pane).not.toHaveAttribute("data-fullscreen")
    const sharePopover = document.createElement("div")
    sharePopover.className = "share-popover"
    document.body.append(sharePopover)
    try {
      await fireEvent.pointerDown(sharePopover)
      await fireEvent.focusIn(sharePopover)
      await fireEvent.keyDown(pane, { key: "Escape" })
      expect(rightSidebarOpen()).toBe(true)
    } finally {
      sharePopover.remove()
    }

    // Inner sub-layer (e.g. preview actions drawer) owns Escape before the drawer closes.
    const actionsDrawer = document.createElement("div")
    actionsDrawer.className = "preview-actions-drawer"
    pane.append(actionsDrawer)
    await fireEvent.keyDown(pane, { key: "Escape" })
    expect(rightSidebarOpen()).toBe(true)
    actionsDrawer.remove()

    // Now Escape closes the drawer cleanly.
    await fireEvent.keyDown(pane, { key: "Escape" })
    expect(rightSidebarOpen()).toBe(false)
  })

  it("clears a stale file preview when opening Chat details from the header trigger", async () => {
    setIsDesktop(true)
    flush()
    mocks.mainSurface = "chat"
    mocks.previewTarget = {
      artifactId: "stale-library-file",
      agentId: "agent-1",
      artifact: null,
    }
    render(() => <Shell chatFeed={<input aria-label="Draft" />} />)
    const trigger = screen.getByRole("button", { name: /, chat details$/ })
    await fireEvent.click(trigger)
    expect(mocks.closeFilePreview).toHaveBeenCalledOnce()
    expect(rightSidebarOpen()).toBe(true)
  })

  it("retains a non-interactive details body for pointer exit and reuses it when reopened", async () => {
    const previousInput = document.documentElement.dataset.interfaceInput
    document.documentElement.dataset.interfaceInput = "pointer"
    try {
      mocks.mainSurface = "chat"
      render(() => <Shell chatFeed={<input aria-label="Draft" />} />)
      const trigger = screen.getByRole("button", { name: /, chat details$/ })
      await fireEvent.click(trigger)
      const pane = await screen.findByRole("region", { name: "Chat details" })
      const body = within(pane).getByText("Conversation context")
      await fireEvent.click(trigger)
      expect(pane).toBeInTheDocument()
      expect(pane).toHaveAttribute("data-active", "false")
      expect(pane).toHaveAttribute("aria-hidden", "true")
      expect(pane.hasAttribute("inert") || pane.inert).toBeTruthy()
      expect(screen.queryByRole("region", { name: "Chat details" })).toBeNull()

      await fireEvent.click(trigger)
      expect(screen.getByRole("region", { name: "Chat details" })).toBe(pane)
      expect(within(pane).getByText("Conversation context")).toBe(body)
      expect(pane.hasAttribute("inert") || pane.inert).toBeFalsy()
      await fireEvent.click(trigger)
      await waitFor(() => expect(pane).not.toBeInTheDocument())
    } finally {
      if (previousInput === undefined)
        delete document.documentElement.dataset.interfaceInput
      else document.documentElement.dataset.interfaceInput = previousInput
    }
  })

  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])(
    "keeps chat details open through clipboard fallback on desktop=%s copied=%s",
    async (desktop, copied) => {
      const clipboardDescriptor = Object.getOwnPropertyDescriptor(
        navigator,
        "clipboard"
      )
      const execDescriptor = Object.getOwnPropertyDescriptor(
        document,
        "execCommand"
      )
      let copiedText = ""
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: undefined,
      })
      Object.defineProperty(document, "execCommand", {
        configurable: true,
        value: () => {
          copiedText = (document.activeElement as HTMLTextAreaElement).value
          return copied
        },
      })
      try {
        mocks.mainSurface = "chat"
        setIsDesktop(desktop)
        render(() => <Shell chatFeed={<input aria-label="Draft" />} />)
        await fireEvent.click(
          screen.getByRole("button", { name: /, chat details$/ })
        )
        const pane = await screen.findByRole("region", { name: "Chat details" })
        pane.focus()
        const { copyTextToClipboard } = await import("@/lib/clipboard")
        expect(await copyTextToClipboard("file contents fixture")).toBe(copied)
        flush()
        expect(copiedText).toBe("file contents fixture")
        expect(rightSidebarOpen()).toBe(true)
        expect(pane).toHaveFocus()
        expect(
          document.querySelector('textarea[readonly][contenteditable="true"]')
        ).toBeNull()
        const composer = screen.getByRole("textbox", { name: "Draft" })
        composer.focus()
        await waitFor(() => expect(rightSidebarOpen()).toBe(false))
        expect(composer).toHaveFocus()
      } finally {
        if (clipboardDescriptor)
          Object.defineProperty(navigator, "clipboard", clipboardDescriptor)
        else Reflect.deleteProperty(navigator, "clipboard")
        if (execDescriptor)
          Object.defineProperty(document, "execCommand", execDescriptor)
        else delete (document as Partial<Document>).execCommand
      }
    }
  )

  it.each(["pointer", "focus"] as const)(
    "dismisses header details when %s moves to the conversation without stealing focus",
    async (method) => {
      mocks.mainSurface = "chat"
      render(() => <Shell chatFeed={<input aria-label="Draft" />} />)
      await fireEvent.click(
        screen.getByRole("button", { name: /, chat details$/ })
      )
      await screen.findByRole("region", { name: "Chat details" })
      const composer = screen.getByRole("textbox", { name: "Draft" })
      if (method === "pointer") await fireEvent.pointerDown(composer)
      composer.focus()
      await waitFor(() => expect(rightSidebarOpen()).toBe(false))
      expect(composer).toHaveFocus()
      expect(screen.queryByRole("region", { name: "Chat details" })).toBeNull()
    }
  )

  it.each(["Escape", "notifications", "search"] as const)(
    "keeps a dirty details editor mounted until the leave guard permits %s",
    async (destination) => {
      const { registerSurfaceLeaveGuard } =
        await import("@/lib/surfaceLeaveGuard")
      mocks.mainSurface = "chat"
      render(() => <Shell chatFeed={<input aria-label="Draft" />} />)
      await fireEvent.click(
        screen.getByRole("button", { name: /, chat details$/ })
      )
      const pane = await screen.findByRole("region", { name: "Chat details" })
      const header = document.querySelector<HTMLElement>(".shell-header")!
      let resolve!: (value: boolean) => void
      const pending = new Promise<boolean>((done) => {
        resolve = done
      })
      const beforeLeave = vi.fn(() => pending)
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave,
      })
      try {
        if (destination === "Escape")
          await fireEvent.keyDown(pane, { key: "Escape" })
        else if (destination === "notifications") {
          toggleNotificationsPopover(true)
          flush()
        } else
          await fireEvent.click(
            within(header).getByRole("button", { name: "Search Ditto" })
          )
        expect(beforeLeave).toHaveBeenCalledOnce()
        expect(rightSidebarOpen()).toBe(true)
        expect(screen.getByRole("region", { name: "Chat details" })).toBe(pane)
        expect(header).toHaveAttribute("data-header-drawer-layout", "context")
        expect(notificationsPopoverOpen()).toBe(false)
        expect(
          screen.queryByRole("search", { name: "Quick search" })
        ).toBeNull()

        resolve(true)
        await waitFor(() => expect(rightSidebarOpen()).toBe(false))
        expect(
          screen.queryByRole("region", { name: "Chat details" })
        ).toBeNull()
        expect(header).toHaveAttribute(
          "data-header-drawer-layout",
          destination === "Escape" ? "idle" : destination
        )
      } finally {
        unregister()
      }
    }
  )

  it("keeps details over the same chat when the viewport narrows", async () => {
    mocks.mainSurface = "chat"
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    setRightPaneTab("contact")
    flush()
    setRightSidebarOpen(true)
    flush()
    await screen.findByText("Conversation context")
    setIsDesktop(false)
    flush()
    await waitFor(() => expect(rightSidebarOpen()).toBe(true))
    expect(
      screen.getByRole("region", { name: "Chat details" })
    ).toBeInTheDocument()
    expect(mocks.openAgentTasks).not.toHaveBeenCalled()
    expect(mocks.openFiles).not.toHaveBeenCalled()
  })

  it("closes chat details before showing the canonical Tasks surface", async () => {
    mocks.mainSurface = "chat"
    render(() => <Shell chatFeed={<div>Full Tasks surface</div>} />)
    setRightSidebarOpen(true)
    flush()
    await screen.findByRole("region", { name: "Chat details" })
    setMainSurface("agent-tasks")
    flush()
    await waitFor(() => expect(rightSidebarOpen()).toBe(false))
    expect(screen.queryByRole("region", { name: "Chat details" })).toBeNull()
    expect(screen.getByRole("main")).toHaveTextContent("Full Tasks surface")
  })

  it("opens chat details from the title and chooses the space in the menu on mobile", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)

    const header = document.querySelector<HTMLElement>(".shell-header")
    expect(header).not.toBeNull()
    expect(header!).toHaveAttribute("data-device", "mobile")
    expect(header!.querySelector(".workspace-context")).toBeNull()

    const title = within(header!).getByRole("button", {
      name: /, chat details$/,
    })
    expect(within(header!).getByRole("heading", { level: 1 })).toContainElement(
      title
    )
    await fireEvent.click(title)
    expect(header!).toHaveAttribute("data-header-drawer-layout", "context")
    expect(title).toHaveAttribute("aria-expanded", "true")

    await fireEvent.click(
      within(header!).getByRole("button", { name: "Open app menu" })
    )
    const menu = await screen.findByRole("dialog", { name: "App menu" })
    expect(
      within(menu).getByRole("button", { name: "Space selector" })
    ).toBeVisible()
  })

  it("titles the panel Friends without duplicating its page content in the sidebar", () => {
    mocks.mainSurface = "friends"
    render(() => <Shell chatFeed={<div>Friends canvas</div>} />)
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    // Friends (now in the launcher) titles the panel over the agents list.
    expect(
      document.getElementById("desktop-context-pane")
    ).toHaveAccessibleName("Friends")
    expect(
      within(sidebar).queryByRole("button", { name: "Back to agents" })
    ).toBeNull()
    expect(
      within(sidebar).queryByRole("region", { name: "Friends navigation" })
    ).toBeNull()
    expect(screen.getByRole("main")).toHaveTextContent("Friends canvas")
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
    expectDesktopLauncher()
  })

  it("leaves Add friend with its owning Friends surface rather than duplicating it in shell chrome", async () => {
    mocks.mainSurface = "friends"
    render(() => (
      <Shell
        chatFeed={<button onClick={mocks.openFriendSearch}>Add friend</button>}
      />
    ))
    const main = screen.getByRole("main")
    const action = screen.getByRole("button", { name: "Add friend" })
    expect(main).toContainElement(action)
    expect(screen.getAllByRole("button", { name: "Add friend" })).toHaveLength(
      1
    )
    await fireEvent.click(action)
    expect(mocks.openFriendSearch).toHaveBeenCalledOnce()
    expect(mocks.openPrimary).not.toHaveBeenCalled()
    expect(screen.getByRole("main")).toBe(main)
  })

  it("keeps surface-owned actions mounted when switching between desktop and mobile", () => {
    mocks.mainSurface = "friends"
    render(() => <Shell chatFeed={<button>Add friend</button>} />)
    const action = screen.getByRole("button", { name: "Add friend" })
    setIsDesktop(false)
    flush()
    expect(screen.getByRole("button", { name: "Add friend" })).toBe(action)
    expect(screen.getAllByRole("button", { name: "Add friend" })).toHaveLength(
      1
    )
    expect(screen.getByRole("main")).toContainElement(action)
  })

  it("shows Settings sections in the desktop sidebar while keeping the content on its surface", () => {
    mocks.mainSurface = "settings"
    render(() => (
      <Shell
        chatFeed={
          <section aria-label="Settings content">Settings canvas</section>
        }
      />
    ))
    expect(
      screen.getAllByRole("tablist", { name: "Settings sections" })
    ).toHaveLength(1)
    expect(screen.getByRole("main")).toContainElement(
      screen.getByRole("region", { name: "Settings content" })
    )
    expect(screen.getByTestId("configuration-exit")).not.toHaveAttribute(
      "aria-current"
    )
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
    // The Settings sections replace the panel's contents; with no rail, the
    // launcher stays in the panel header and Exit settings in its footer.
    const pane = document.getElementById("desktop-context-pane")!
    expect(pane).toHaveAccessibleName("Settings")
    expect(
      within(pane).getByRole("heading", { name: "Settings" })
    ).toBeVisible()
    expect(pane).toContainElement(
      screen.getByRole("tablist", { name: "Settings sections" })
    )
    expect(screen.getByRole("button", { name: "Back to Chats" })).toBeVisible()
    expect(expectDesktopLauncher()).toBeVisible()
    expect(
      within(pane).queryByRole("button", { name: "Back to agents" })
    ).toBeNull()
    expect(pane.querySelector(".studio-panel-foot")).not.toContainElement(
      screen.getByTestId("configuration-exit")
    )
    expect(
      screen.getByRole("complementary", { name: "Ditto navigation" })
    ).toContainElement(
      screen.getByRole("tablist", { name: "Settings sections" })
    )
  })

  it.each(["memories", "agent-tasks"])(
    "keeps %s within the Library panel with a way back to the agents",
    async (surface) => {
      mocks.mainSurface = surface
      render(() => <Shell chatFeed={<div>{surface} canvas</div>} />)
      const sidebar = screen.getByRole("complementary", {
        name: "Ditto navigation",
      })
      expect(sidebar).toHaveAttribute("data-sidebar-state", "expanded")
      const pane = document.getElementById("desktop-context-pane")!
      expect(pane).toHaveAccessibleName("Library")
      expect(
        within(sidebar).queryByRole("region", { name: "Folders navigation" })
      ).toBeNull()
      expectDesktopLauncher()
      await fireEvent.click(
        within(pane).getByRole("button", { name: "Back to agents" })
      )
      // Back to the chat that was open, like the old Chats destination.
      expect(mocks.openPrimary).toHaveBeenCalledWith("chats")
    }
  )

  it("keeps desktop Files navigation global and space selection out of the header", async () => {
    mocks.mainSurface = "files"
    render(() => <Shell chatFeed={<div>Files canvas</div>} />)
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    const pane = document.getElementById("desktop-context-pane")!
    expect(pane).toHaveAccessibleName("Library")
    // The Files sidebar directory is a lazy chunk; wait for it to load.
    expect(
      await within(pane).findByRole("navigation", { name: "File folders" })
    ).toBeVisible()
    expect(
      within(pane).getByRole("button", { name: "Back to agents" })
    ).toBeVisible()
    expect(within(sidebar).queryByText("Memory selector")).toBeNull()
    // The Library panel is titled for itself; the space heads the agents.
    expect(within(pane).queryByText("Space selector")).toBeNull()
    expect(
      document.querySelector(".shell-header .workspace-context")
    ).toBeNull()
    expect(screen.getByRole("main")).toHaveTextContent("Files canvas")
    expectDesktopLauncher()
  })

  it.each([
    "new-chat",
    "friends",
    "files",
    "temporary",
    "memories",
    "agent-tasks",
  ])(
    "routes the desktop %s rail to Settings without remounting main",
    async (surface) => {
      mocks.mainSurface = surface

      render(() => <Shell chatFeed={<div>{surface} canvas</div>} />)

      const sidebar = screen.getByRole("complementary", {
        name: "Ditto navigation",
      })
      const main = screen.getByRole("main")
      const menu = await openMenu(
        within(sidebar).getByRole("button", { name: /Account menu for/ })
      )
      await choose(within(menu).getByRole("menuitem", { name: "Settings" }))

      expect(mocks.openSettings).toHaveBeenCalledTimes(1)
      expect(screen.getByRole("main")).toBe(main)
    }
  )

  it("leaves mobile create actions with their owning surface", () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "friends"

    render(() => <Shell chatFeed={<div>Friends canvas</div>} />)

    // The shell chrome itself stays clear of Create; it belongs to the sidebar
    // command area and to the surface that owns the thing being created.
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
  })

  it.each(["new-chat", "chat", "files", "friends", "settings"])(
    "offers the launcher and chat access from every mobile surface: %s",
    async (surface) => {
      setIsDesktop(false)
      flush()
      mocks.mainSurface = surface
      render(() => <Shell chatFeed={<div>Surface content</div>} />)
      const main = screen.getByRole("main")
      const header = screen.getByRole("banner")
      expect(header.querySelector(".workspace-context")).toBeNull()
      const opener = screen.getByRole("button", {
        name: "Open app menu",
      })
      await fireEvent.click(opener)
      const menu = await screen.findByRole("dialog", { name: "App menu" })
      // The phone home is headed by the space switcher, not a "Ditto home"
      // brand button; search sits in the bottom dock.
      expect(
        within(menu).queryByRole("button", { name: "Ditto home" })
      ).toBeNull()
      expect(
        within(menu).getByRole("button", { name: "Search agents and chats" })
      ).toBeVisible()
      expect(within(menu).queryByRole("region", { name: "Spaces" })).toBeNull()
      expect(
        within(menu).getByRole("button", { name: "Space selector" })
      ).toBeVisible()
      expect(
        within(menu).getByRole("button", {
          name: /Account menu for Alan/,
        })
      ).toBeVisible()
      expect(
        within(menu).queryByRole("button", { name: "Settings" })
      ).toBeNull()
      // No rail on the home either: the launcher in its header carries the
      // destinations.
      expect(
        within(menu).queryByRole("navigation", { name: "Primary navigation" })
      ).toBeNull()
      expect(within(menu).queryByRole("link", { name: "Chats" })).toBeNull()
      const launcher = within(menu).getByRole("button", {
        name: "Apps and tools",
      })
      expect(launcher).toBeVisible()
      expect(launcher.closest(".mobile-home__bar")).not.toBeNull()
      expect(
        within(menu).queryByRole("button", { name: "New chat" })
      ).toBeNull()
      expect(
        within(menu).queryByRole("button", { name: /^Connect apps/ })
      ).toBeNull()
      expect(
        within(menu).queryByRole("region", {
          name: /Sidebar context|Settings sections/,
        })
      ).toBeNull()
      expect(
        within(menu).queryByRole("button", { name: "Chats sidebar options" })
      ).toBeNull()
      expect(document.getElementById("main-content")).toBe(main)
      expect(main.closest(".shell-stage")).toHaveAttribute(
        "aria-hidden",
        "true"
      )
      // The home has no close button; Escape leaves it without picking.
      expect(
        within(menu).queryByRole("button", { name: "Close app menu" })
      ).toBeNull()
      await fireEvent.keyDown(window, { key: "Escape" })
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      expect(document.getElementById("main-content")).toBe(main)
      expect(header.querySelector(".workspace-context")).toBeNull()
    }
  )

  it("has no New chat command and a compact account trigger in the mobile home", async () => {
    setIsDesktop(false)
    flush()
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    const drawer = await screen.findByRole("dialog", { name: "App menu" })
    // The agents home is the list itself: no New chat button and no footer.
    expect(
      within(drawer).queryByRole("button", { name: "New chat" })
    ).toBeNull()
    expect(drawer.querySelector(".studio-sidebar-footer")).toBeNull()
    expect(within(drawer).queryByRole("button", { name: "Create" })).toBeNull()
    // The account is a compact avatar in the header, beside the launcher.
    const header = drawer.querySelector<HTMLElement>(".mobile-home__bar")!
    const account = within(header).getByRole("button", {
      name: /Account menu for Alan/,
    })
    expect(account).toBeVisible()
    expect(account).toHaveClass("is-compact")
    // Home covers the chat bar, so notifications open from here too.
    expect(
      within(header).getByRole("button", { name: /^Notifications/ })
    ).toBeVisible()
    expect(
      within(drawer).getByRole("heading", { level: 1, name: "Agents" })
    ).toBeVisible()
    // Appearance lives in the account menu; Settings is directly reachable in the header.
    expect(
      within(drawer).queryByRole("button", { name: "Switch to light theme" })
    ).toBeNull()
    expect(
      within(drawer).queryByRole("button", { name: "Exit settings" })
    ).toBeNull()
    const accountMenu = await openMenu(
      within(header).getByRole("button", { name: /Account menu for/ })
    )
    await choose(
      within(accountMenu).getByRole("menuitem", { name: "Settings" })
    )
    expect(mocks.openSettings).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("uses the destination names and icons inside the drawer's launcher", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "new-chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    expect(
      screen.queryByRole("navigation", { name: "Primary tabs" })
    ).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    const drawer = await screen.findByRole("dialog", { name: "App menu" })
    expect(within(drawer).queryByRole("link")).toBeNull()
    const sheet = await openAppsSheet(
      within(drawer).getByRole("button", { name: "Apps and tools" })
    )

    const expectedDestinations = [["Library", "files-folder-stack"]] as const

    for (const [label, providedIcon] of expectedDestinations) {
      const icon = within(sheet)
        .getByRole("button", { name: label })
        .querySelector("[data-v2-icon-source]")
      expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
      expect(icon).toHaveAttribute("data-v2-provided-icon", providedIcon)
      expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    }
    for (const name of ["Friends", "Temporary chat", "Memories", "Archive"])
      expect(within(sheet).getByRole("button", { name })).toBeVisible()
    expect(
      within(sheet).queryByRole("button", { name: "Customize" })
    ).toBeNull()
  })

  it("reaches the other destinations from Files without a bottom dock", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "files"

    render(() => (
      <Shell
        chatFeed={
          <>
            <div class="files-surface">
              <div class="file-actions">File actions</div>
              <div class="v2-editor-header">Editor header</div>
            </div>
          </>
        }
      />
    ))

    expect(
      screen.queryByRole("navigation", { name: "Primary tabs" })
    ).toBeNull()
    expect(screen.getByText("File actions")).toBeInTheDocument()
    expect(screen.getByText("Editor header")).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    const drawer = await screen.findByRole("dialog", { name: "App menu" })
    // The drawer is the agents screen, so it has no way back to them.
    expect(
      within(drawer).queryByRole("button", { name: "Back to agents" })
    ).toBeNull()
    const sheet = await openAppsSheet(
      within(drawer).getByRole("button", { name: "Apps and tools" })
    )
    await fireEvent.click(
      within(sheet).getByRole("button", { name: "Friends" })
    )
    expect(mocks.openPrimary).toHaveBeenCalledWith("friends")
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
    )
    expect(screen.getByText("File actions")).toBeInTheDocument()
  })

  it("opens the Ditto pane from the narrow header control without a deprecated Home menu", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "new-chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)

    const header = screen.getByRole("banner")
    expect(
      within(header).queryByRole("button", { name: "Home menu" })
    ).toBeNull()
    const trigger = within(header).getByRole("button", {
      name: "Open app menu",
    })
    expect(trigger).toHaveAttribute("aria-controls", "mobile-sidebar")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    await fireEvent.click(trigger)
    expect(
      await screen.findByRole("dialog", { name: "App menu" })
    ).toBeInTheDocument()
    expect(trigger).toHaveAttribute("aria-expanded", "true")
  })

  it("keeps Home's desktop header free of the narrow pane control", () => {
    setIsDesktop(true)
    flush()
    mocks.mainSurface = "new-chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)

    // The desktop pane has its own panel header, so find the shell's.
    const header = document.querySelector<HTMLElement>("header.shell-header")!
    expect(header).toHaveAttribute("data-device", "desktop")
    expect(
      within(header).queryByRole("button", { name: "Open app menu" })
    ).toBeNull()
    expect(
      within(header).queryByRole("button", { name: "Expand sidebar" })
    ).toBeNull()
  })

  it("uses the mobile profile and card controls without a Live-mode action", () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "new-chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)

    const header = screen.getByRole("banner")
    expect(
      within(header).getByRole("button", { name: "Open app menu" })
    ).toBeInTheDocument()
    expect(header.querySelector(".workspace-context")).toBeNull()
    expect(
      within(header).getByRole("button", { name: "No cards available" })
    ).toHaveAttribute("data-testid", "card-indicator")
    expect(screen.queryByRole("button", { name: "Start live mode" })).toBeNull()
    expect(screen.queryByText("@ditto")).toBeNull()
  })

  it.each([false, true])(
    "builds the bar's actions once, grouped only on desktop=%s",
    (desktop) => {
      setIsDesktop(desktop)
      flush()
      mocks.mainSurface = "chat"
      mocks.activityIslandMounts = 0
      render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
      const header = document.querySelector<HTMLElement>(".shell-header")!
      // Only the active width's branch is built: one notifications island,
      // in the desktop capsule or directly in the phone bar.
      expect(mocks.activityIslandMounts).toBe(1)
      const cards = within(header).getByTestId("card-indicator")
      expect(header.querySelectorAll(".header-actions")).toHaveLength(
        desktop ? 1 : 0
      )
      expect(cards.closest(".header-actions") !== null).toBe(desktop)
    }
  )

  it.each([false, true])(
    "has one chat inspector control on desktop=%s",
    async (desktop) => {
      setIsDesktop(desktop)
      flush()
      mocks.mainSurface = "chat"
      render(() => <Shell chatFeed={<textarea aria-label="Chat draft" />} />)
      const main = screen.getByRole("main")
      const draft = screen.getByRole("textbox", { name: "Chat draft" })
      const header = document.querySelector<HTMLElement>(".shell-header")!
      const trigger = within(header).getByRole("button", {
        name: /, chat details$/,
      })
      // The title is the inspector's control; its info icon is a hint inside
      // it, not a button of its own.
      expect(header.querySelectorAll(".header-title-pill")).toHaveLength(1)
      expect(trigger.querySelector(".header-title-info")).toHaveAttribute(
        "aria-hidden",
        "true"
      )
      expect(header.querySelector(".studio-context-toggle")).toBeNull()
      expect(header.querySelector(".v2-studio-contact")).toBeNull()
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(trigger).toHaveAttribute("aria-controls", "v2-context-right-pane")
      await fireEvent.click(trigger)
      await screen.findByRole("region", { name: "Chat details" })
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      expect(document.getElementById("main-content")).toBe(main)
      expect(main).toContainElement(draft)
      await fireEvent.click(
        screen.getByRole("button", { name: "Close context pane" })
      )
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(document.getElementById("main-content")).toBe(main)
      expect(screen.getByRole("textbox", { name: "Chat draft" })).toBe(draft)
    }
  )

  it("opens app navigation from shared-source chats without a redundant Back control", async () => {
    setIsDesktop(false)
    flush()
    mocks.agents = [
      ChatAgentSchema.parse({
        id: "research",
        name: "Research",
        mainThreadId: "research-main",
        connections: [
          {
            id: "shared-link",
            agentId: "research",
            kind: "mcp_key",
            refId: "shared-key",
            name: "Shared tools",
            isWriteOwner: true,
            createdAt: "2026-09-15T00:00:00Z",
          },
        ],
      }),
    ]
    const FromSource = () => {
      const navigation = useShellNavigation()
      return (
        <button
          onClick={() => {
            navigation.setContactContext?.({
              contactId: "connection:mcp_key:shared-key",
              threadId: "research-main",
            })
            mocks.activeThreadID = "research-main"
            setMainSurface("chat")
            flush()
          }}
        >
          Open source chat
        </button>
      )
    }
    render(() => <Shell chatFeed={<FromSource />} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open source chat" })
    )
    expect(screen.queryByRole("button", { name: "Back to chats" })).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    expect(
      await screen.findByRole("dialog", { name: "App menu" })
    ).toBeVisible()
    expect(
      document.querySelector('[data-main-surface="chat-contact"]')
    ).toBeNull()
  })

  it("updates one title-row identity across native and connected chats", () => {
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "native-chat"
    mocks.sessions = [
      { id: "native-chat", title: "Release notes" },
      ...["slack", "telegram"].map((provider) => ({
        id: `external:${provider}`,
        type: "external",
        title: `${provider} conversation`,
        metadata: { provider, logoKey: `${provider}-logo` },
      })),
    ]
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const heading = screen.getByRole("heading", {
      name: "Release notes",
      level: 1,
    })
    const header = heading.closest("header")!
    const logo = () => heading.querySelector(".studio-chat-logo")
    expect(heading).toHaveTextContent("Release notes")
    expect(logo()).toHaveAttribute("aria-hidden", "true")
    expect(logo()?.querySelector("[data-v2-app-mark]")).toBeInTheDocument()
    expect(within(heading).queryByTestId("connector-logo")).toBeNull()
    for (const provider of ["slack", "telegram"]) {
      mocks.activeThreadID = `external:${provider}`
      setMainSurface("chat")
      flush()
      expect(heading).toHaveTextContent(`${provider} conversation`)
      expect(within(heading).getByTestId("connector-logo")).toHaveAttribute(
        "data-provider",
        provider
      )
      expect(within(heading).getByTestId("connector-logo")).toHaveAttribute(
        "data-logo-key",
        `${provider}-logo`
      )
      expect(logo()?.querySelector("[data-v2-app-mark]")).toBeNull()
    }
    mocks.activeThreadID = "native-chat"
    setMainSurface("chat")
    flush()
    expect(heading.parentElement).toHaveTextContent(/^Release notes$/)
    expect(logo()?.querySelector("[data-v2-app-mark]")).toBeInTheDocument()
    expect(within(heading).queryByTestId("connector-logo")).toBeNull()
    setMainSurface("settings")
    flush()
    expect(heading).toHaveTextContent("Settings")
    expect(logo()).toBeNull()
    expect(heading.closest("header")).toBe(header)
  })

  it("keeps mobile shell controls with one connector identity in the title", () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "external:slack-launch"
    mocks.sessions = [
      {
        id: "external:slack-launch",
        type: "external",
        title: "#launch-week",
        // The bridge agent that carries the chat never renames it.
        agentId: "slack-bridge",
        metadata: {
          connector: "Slack",
          provider: "slack",
          logoKey: "slack",
        },
      },
    ]

    mocks.agents = [
      ChatAgentSchema.parse({
        id: "slack-bridge",
        kind: "connector",
        name: "Slack",
        mainThreadId: "slack-bridge-main",
      }),
    ]
    render(() => <Shell chatFeed={<div>Connector transcript</div>} />)

    const header = screen.getByRole("banner")
    expect(header).toHaveAttribute("data-mobile-thread-layout", "connector")
    expect(
      within(header).getByRole("button", { name: "Open app menu" })
    ).toBeInTheDocument()
    expect(
      within(header).queryByRole("button", { name: "Back to chats" })
    ).toBeNull()
    expect(
      header.querySelectorAll(".studio-header-leading > button")
    ).toHaveLength(1)
    expect(
      within(header).getByRole("heading", { name: "#launch-week" })
    ).toBeVisible()
    expect(header.querySelector(".header-connector-identity")).toBeNull()
    expect(
      within(
        header.querySelector<HTMLElement>("[data-header-page-title]")!
      ).getByTestId("connector-logo")
    ).toHaveAttribute("data-provider", "slack")
    expect(header.querySelector(".workspace-context")).toBeNull()
    expect(
      within(header).getByRole("button", { name: "No cards available" })
    ).toBeInTheDocument()
  })

  it("keeps context available on an existing external conversation", () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "external:slack-launch"
    mocks.sessions = [
      {
        id: "external:slack-launch",
        type: "external",
        title: "#launch",
        metadata: { provider: "slack" },
      },
    ]
    render(() => <Shell chatFeed={<div>Connector transcript</div>} />)
    expect(
      screen.getByRole("button", { name: /, chat details$/ })
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Open app menu" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Back to chats" })).toBeNull()
  })

  it("opens a plain drawer without decorative canvas or replacing the current chat surface", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "new-chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)

    const profileTrigger = screen.getByRole("button", {
      name: "Open app menu",
    })
    expect(document.querySelector(".shell-brand-wave")).toBeNull()
    expect(document.querySelector(".mobile-sidebar-wave")).toBeNull()
    expect(screen.queryByRole("button", { name: /, chat details$/ })).toBeNull()
    expect(profileTrigger).toHaveAttribute("aria-haspopup", "dialog")
    expect(profileTrigger).toHaveAttribute("aria-expanded", "false")
    expect(profileTrigger).toHaveAttribute("aria-controls", "mobile-sidebar")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(
      document.querySelector(".sidebar-overlay .mobile-sidebar-wave")
    ).toBeNull()

    const main = screen.getByRole("main")
    const stage = main.closest(".shell-stage")
    const shell = main.closest(".product-shell")

    await fireEvent.click(profileTrigger)

    const drawer = await screen.findByRole("dialog", {
      name: "App menu",
    })
    const drawerQueries = within(drawer)
    expect(within(drawer).queryByTestId("mobile-sidebar-wave")).toBeNull()
    expect(drawer.querySelector("canvas")).toBeNull()
    expect(drawerQueries.queryByRole("region", { name: "Spaces" })).toBeNull()
    expect(
      drawerQueries.queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
    // The agents home replaces New chat and the Settings gear with the
    // agents list, the bottom search dock and the compact account menu.
    expect(drawerQueries.queryByRole("button", { name: "New chat" })).toBeNull()
    expect(
      drawerQueries.getByRole("button", { name: "Search agents and chats" })
    ).toBeVisible()
    expect(
      drawerQueries.getByRole("button", { name: /Account menu for Alan/ })
    ).toBeVisible()
    // The space heads the drawer's agents, as it heads the desktop pane.
    expect(
      drawerQueries.getByRole("button", { name: "Space selector" })
    ).toBeVisible()
    expect(drawer).toHaveAttribute("data-sidebar-state", "app-menu")
    expect(drawer).toHaveAttribute("id", "mobile-sidebar")
    // The home is headed by the space switcher, not a "Ditto home" brand.
    expect(
      drawerQueries.queryByRole("button", { name: "Ditto home" })
    ).toBeNull()
    expect(profileTrigger).toHaveAttribute("aria-expanded", "true")
    expect(shell).toHaveClass("is-mobile-sidebar-open")
    expect(stage).toHaveAttribute("inert")
    expect(stage).toHaveAttribute("aria-hidden", "true")
    expect(screen.getByRole("main", { hidden: true })).toBe(main)
    expect(screen.getByText("Chat canvas")).toBeInTheDocument()
    expect(
      drawerQueries.queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
    expect(
      drawerQueries.getByRole("button", { name: "Apps and tools" })
    ).toBeVisible()

    // No close button on the home: Escape leaves it without picking.
    expect(
      drawerQueries.queryByRole("button", { name: "Close app menu" })
    ).toBeNull()
    await fireEvent.keyDown(window, { key: "Escape" })
    expect(shell).not.toHaveClass("is-mobile-sidebar-open")
    expect(drawer).toBeInTheDocument()
    expect(drawer.closest(".sidebar-overlay")).toHaveClass("is-closing")
    expect(screen.getByRole("main", { hidden: true })).toBe(main)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(
      document.querySelector(".sidebar-overlay .mobile-sidebar-wave")
    ).toBeNull()
    expect(screen.getByRole("main")).toBe(main)
    expect(profileTrigger).toHaveAttribute("aria-expanded", "false")
  })

  it("opens the app menu without replacing the current chat surface", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "external:whatsapp"
    mocks.sessions = [
      {
        id: "external:whatsapp",
        type: "external",
        title: "Weekend",
        metadata: { provider: "whatsapp" },
      },
    ]

    const { container } = render(() => (
      <Shell chatFeed={<textarea aria-label="Draft" data-draft="keep-me" />} />
    ))
    const main = screen.getByRole("main")
    const draft = screen.getByRole("textbox", { name: "Draft" })

    expect(screen.queryByRole("button", { name: "Back to chats" })).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    expect(
      await screen.findByRole("dialog", { name: "App menu" })
    ).toBeVisible()
    expect(
      container.querySelector('[data-main-surface="chat-contact"]')
    ).toBeNull()
    expect(screen.getByRole("main", { hidden: true })).toBe(main)
    expect(main.querySelector("textarea")).toBe(draft)
    expect(draft).toHaveAttribute("data-draft", "keep-me")
    expect(main.querySelector(".shell-main-layer")).not.toHaveAttribute(
      "aria-hidden"
    )
  })

  it("opens full Settings directly without a drawer submenu", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "new-chat"
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    const drawer = await screen.findByRole("dialog", { name: "App menu" })
    // Settings also opens from the account menu straight onto the full surface.
    await fireEvent.pointerDown(
      within(drawer).getByRole("button", { name: /Account menu for Alan/ }),
      { pointerType: "mouse", button: 0 }
    )
    // Kobalte selects on pointer up, not on click.
    const item = await screen.findByRole("menuitem", { name: "Settings" })
    await fireEvent.pointerDown(item, { pointerType: "mouse", button: 0 })
    await fireEvent.pointerUp(item, { pointerType: "mouse", button: 0 })
    await fireEvent.click(item)
    expect(mocks.openSettings).toHaveBeenCalledWith("general")
    expect(
      within(drawer).queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("hands drawer chat search to the persistent header without changing the selected chat or draft", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "chat-1"
    render(() => (
      <Shell chatFeed={<textarea aria-label="Draft" value="Unsent" />} />
    ))
    const main = screen.getByRole("main")
    const draft = screen.getByRole("textbox", { name: "Draft" })
    await fireEvent.input(draft, { target: { value: "Unsent" } })
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    await screen.findByRole("dialog", { name: "App menu" })
    runChatSearchShortcut()
    flush()
    const palette = screen.getByTestId("quick-search-palette")
    expect(palette).toHaveAttribute("data-sections", "agents")
    expect(within(palette).getByRole("textbox")).toHaveFocus()
    expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
    expect(screen.getByRole("main")).toBe(main)
    expect(screen.getByRole("textbox", { name: "Draft" })).toHaveValue("Unsent")
    expect(mocks.activeThreadID).toBe("chat-1")
    expect(mocks.openNewChat).not.toHaveBeenCalled()
  })

  it.each(["named-child", "main-child", "external:slack-launch"])(
    "opens the root chat directory for %s without replacing the underlying chat",
    async (id) => {
      setIsDesktop(false)
      flush()
      mocks.mainSurface = "chat"
      mocks.activeThreadID = id
      const { container } = render(() => (
        <Shell chatFeed={<textarea aria-label="Draft" value="Keep me" />} />
      ))
      const main = container.querySelector("#main-content")
      const draft = screen.getByRole("textbox", {
        name: "Draft",
      }) as HTMLTextAreaElement
      await fireEvent.input(draft, { target: { value: "Keep me" } })
      const menuButton = screen.getByRole("button", { name: "Open app menu" })
      expect(
        screen.getByRole("button", { name: "Open app menu" })
      ).toBeVisible()
      const url = window.location.href
      // jsdom has no layout; the real restore guard requires a visible target.
      vi.spyOn(menuButton, "getBoundingClientRect").mockReturnValue({
        x: 44,
        y: 0,
        top: 0,
        left: 44,
        right: 88,
        bottom: 44,
        width: 44,
        height: 44,
        toJSON: () => ({}),
      })
      menuButton.focus()
      await fireEvent.click(menuButton)
      const drawer = await screen.findByRole("dialog", { name: "App menu" })
      // The drawer opens on the root agents directory, not a drill-in.
      expect(within(drawer).getByRole("list", { name: "Agents" })).toBeVisible()
      expect(
        within(drawer).getByRole("button", { name: "New agent" })
      ).toBeVisible()
      expect(
        within(drawer).queryByRole("button", { name: "Back to agents" })
      ).toBeNull()
      expect(mocks.openNewChat).not.toHaveBeenCalled()
      expect(mocks.activeThreadID).toBe(id)
      expect(container.querySelector("#main-content")).toBe(main)
      expect(container.querySelector("textarea")).toBe(draft)
      expect(draft).toHaveValue("Keep me")
      expect(window.location.href).toBe(url)
      await fireEvent.keyDown(drawer, { key: "Escape" })
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      await waitFor(() => expect(document.activeElement).toBe(menuButton))
    }
  )

  it.each([
    { agentId: "main", agentName: "Main Ditto" },
    { agentId: "research", agentName: "Research" },
  ])(
    "opens navigation for a pending $agentName draft without clearing it",
    async (target) => {
      setIsDesktop(false)
      flush()
      startNewAgentThread(target)
      flush()
      const { container } = render(() => (
        <Shell
          chatFeed={<textarea aria-label="Draft" value="Unsent draft" />}
        />
      ))
      const main = screen.getByRole("main")
      const draft = screen.getByRole("textbox", { name: "Draft" })
      await fireEvent.input(draft, { target: { value: "Unsent draft" } })
      const pending = pendingAgentThread()
      const url = window.location.href
      expect(
        screen.getByRole("button", { name: "Open app menu" })
      ).toBeVisible()
      await fireEvent.click(
        screen.getByRole("button", {
          name: "Open app menu",
        })
      )
      expect(screen.getByRole("dialog", { name: "App menu" })).toBeVisible()
      expect(mocks.openNewChat).not.toHaveBeenCalled()
      expect(pendingAgentThread()).toBe(pending)
      expect(container.querySelector("#main-content")).toBe(main)
      expect(container.querySelector("textarea")).toBe(draft)
      expect(draft).toHaveValue("Unsent draft")
      expect(window.location.href).toBe(url)
      clearPendingAgentThread()
      flush()
    }
  )

  it("keeps one mobile app navigation control across chat states without replacing the draft", async () => {
    setIsDesktop(false)
    flush()
    const { container } = render(() => (
      <Shell chatFeed={<textarea aria-label="Draft" value="Keep me" />} />
    ))
    const main = screen.getByRole("main")
    const draft = screen.getByRole("textbox", { name: "Draft" })
    await fireEvent.input(draft, { target: { value: "Keep me" } })
    const expectNavigation = () => {
      expect(
        screen.getByRole("button", { name: "Open app menu" })
      ).toBeVisible()
      expect(
        screen.queryByRole("button", { name: /^Back to (?:.+ )?chats$/ })
      ).toBeNull()
      expect(container.querySelector("#main-content")).toBe(main)
      expect(container.querySelector("textarea")).toBe(draft)
      expect(draft).toHaveValue("Keep me")
    }
    expectNavigation()
    startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
    flush()
    expectNavigation()
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    flush()
    expectNavigation()
    setMainSurface("settings")
    flush()
    expectNavigation()
    setMainSurface("chat")
    flush()
    expectNavigation()
    setIsDesktop(true)
    flush()
    expect(screen.queryByRole("button", { name: "Open app menu" })).toBeNull()
    expect(
      screen.getByRole("complementary", { name: "Ditto navigation" })
    ).toBeVisible()
    expect(container.querySelector("#main-content")).toBe(main)
  })

  // The agents home has no "Close app menu" button: Escape is the way out
  // without picking an agent. The focus trap listens on window, so cover
  // Escape from inside the home and from window itself.
  it.each(["drawer", "window"] as const)(
    "returns focus to pending Main app menu after Escape on %s even when touch did not focus the trigger",
    async (close) => {
      setIsDesktop(false)
      flush()
      startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
      flush()
      render(() => <Shell chatFeed={<textarea aria-label="Draft" />} />)
      const draft = screen.getByRole("textbox", { name: "Draft" })
      const back = screen.getByRole("button", { name: "Open app menu" })
      for (const element of [draft, back]) {
        vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 44,
          bottom: 44,
          width: 44,
          height: 44,
          toJSON: () => ({}),
        })
      }
      await fireEvent.input(draft, { target: { value: "Keep this draft" } })
      draft.focus()
      expect(draft).toHaveFocus()
      // Mobile Safari can deliver click without moving focus onto the button.
      await fireEvent.click(back)
      const drawer = await screen.findByRole("dialog", { name: "App menu" })
      await fireEvent.keyDown(close === "drawer" ? drawer : window, {
        key: "Escape",
      })
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      await waitFor(() => expect(back).toHaveFocus())
      expect(
        screen.getByRole("button", { name: "Open app menu" })
      ).toBeVisible()
      expect(screen.getByRole("textbox", { name: "Draft" })).toBe(draft)
      expect(draft).toHaveValue("Keep this draft")
    }
  )

  it("opens account settings on the full surface and closes the app menu", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "new-chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)

    const openDrawer = async () => {
      await fireEvent.click(
        screen.getByRole("button", { name: "Open app menu" })
      )
      return screen.findByRole("dialog", {
        name: "App menu",
      })
    }

    const drawer = await openDrawer()
    // The account menu's Settings item opens the full settings surface.
    await fireEvent.pointerDown(
      within(drawer).getByRole("button", { name: /Account menu for Alan/ }),
      { pointerType: "mouse", button: 0 }
    )
    {
      // Kobalte selects on pointer up, not on click.
      const item = await screen.findByRole("menuitem", { name: "Settings" })
      await fireEvent.pointerDown(item, { pointerType: "mouse", button: 0 })
      await fireEvent.pointerUp(item, { pointerType: "mouse", button: 0 })
      await fireEvent.click(item)
    }

    expect(mocks.openSettings).toHaveBeenCalledWith("general")
    expect(drawer.closest(".sidebar-overlay")).toHaveClass("is-closing")
    expect(within(drawer).queryByText("Account settings detail")).toBeNull()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByText("Chat canvas")).toBeInTheDocument()
  })

  it("opens the same app menu from Settings with a deliberate right swipe", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "settings"

    render(() => <Shell chatFeed={<div>Settings canvas</div>} />)

    const main = screen.getByRole("main")
    const shell = main.closest(".product-shell")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireTouch(shell!, "touchstart", 12, 3, 220)
    await fireTouch(shell!, "touchmove", 34, 3, 222)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireTouch(shell!, "touchend", 72, 3, 224)

    expect(shell).toHaveClass("is-mobile-sidebar-open")
    expect(screen.getByRole("dialog", { name: "App menu" })).toBeInTheDocument()
  })

  it("accepts an inset edge swipe in an installed PWA", async () => {
    setIsDesktop(false)
    flush()
    mocks.isPWA = true
    mocks.mainSurface = "new-chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)

    const shell = screen
      .getByRole("main")
      .closest(".product-shell") as HTMLElement
    await fireTouch(shell, "touchstart", 44, 8, 220)
    await fireTouch(shell, "touchmove", 70, 8, 221)
    await fireTouch(shell, "touchend", 102, 8, 222)

    expect(shell).toHaveClass("is-mobile-sidebar-open")
    expect(screen.getByRole("dialog", { name: "App menu" })).toBeInTheDocument()
  })

  it("leaves vertical scrolling, short swipes, and off-edge drags alone", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "new-chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)

    const shell = screen
      .getByRole("main")
      .closest(".product-shell") as HTMLElement

    await fireTouch(shell, "touchstart", 12, 4, 120)
    await fireTouch(shell, "touchmove", 18, 4, 168)
    await fireTouch(shell, "touchend", 84, 4, 190)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireTouch(shell, "touchstart", 48, 5, 120)
    await fireTouch(shell, "touchmove", 120, 5, 122)
    await fireTouch(shell, "touchend", 120, 5, 122)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireTouch(shell, "touchstart", 12, 6, 120)
    await fireTouch(shell, "touchmove", 36, 6, 121)
    await fireTouch(shell, "touchend", 42, 6, 121)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    await fireTouch(shell, "touchstart", 12, 7, 120)
    await fireTouch(shell, "touchmove", 40, 7, 121)
    await fireTouch(shell, "touchcancel", 40, 7, 121)
    await fireTouch(shell, "touchend", 82, 7, 122)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("lets the exposed foreground edge follow a left swipe to close", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "new-chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))

    const main = screen.getByRole("main", { hidden: true })
    const shell = main.closest(".product-shell")
    const drawer = screen.getByRole("dialog", {
      name: "App menu",
    })
    const stageDismiss = screen.getByTestId("sidebar-stage-dismiss")

    await firePointer(stageDismiss, "pointerdown", 380, 1)
    await firePointer(stageDismiss, "pointermove", 320, 1)
    expect(shell).toHaveClass("is-mobile-sidebar-dragging")
    expect(document.getElementById("mobile-sidebar")).toHaveStyle(
      "--app-mobile-sidebar-drag-offset: -60px"
    )

    await firePointer(stageDismiss, "pointerup", 320, 1)
    expect(shell).not.toHaveClass("is-mobile-sidebar-open")
    expect(shell).not.toHaveClass("is-mobile-sidebar-dragging")
    expect(drawer).toBeInTheDocument()
    expect(drawer.closest(".sidebar-overlay")).toHaveClass("is-closing")
    expect(screen.getByRole("main", { hidden: true })).toBe(main)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByRole("main")).toBe(main)
  })

  it("settles the foreground sheet open after a short edge drag", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "new-chat"

    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))

    const shell = screen
      .getByRole("main", { hidden: true })
      .closest(".product-shell")
    const stageDismiss = screen.getByTestId("sidebar-stage-dismiss")
    await firePointer(stageDismiss, "pointerdown", 380, 2)
    await firePointer(stageDismiss, "pointermove", 360, 2)
    await firePointer(stageDismiss, "pointerup", 360, 2)

    expect(shell).toHaveClass("is-mobile-sidebar-open")
    expect(shell).not.toHaveClass("is-mobile-sidebar-dragging")
    expect(document.getElementById("mobile-sidebar")).toHaveStyle(
      "--app-mobile-sidebar-drag-offset: 0px"
    )
    expect(
      screen.getByRole("dialog", {
        name: "App menu",
      })
    ).toBeInTheDocument()
  })

  it.each(["pointercancel", "lostpointercapture"] as const)(
    "settles an interrupted Settings sidebar close gesture after %s",
    async (interruption) => {
      setIsDesktop(false)
      flush()
      mocks.mainSurface = "settings"
      render(() => <Shell chatFeed={<div>Settings canvas</div>} />)
      const shell = screen.getByRole("main").closest(".product-shell")!
      for (let attempt = 0; attempt < 3; attempt++) {
        await fireTouch(shell, "touchstart", 12, attempt + 10, 220)
        await fireTouch(shell, "touchmove", 34, attempt + 10, 222)
        await fireTouch(shell, "touchend", 72, attempt + 10, 224)
        const dismiss = screen.getByTestId("sidebar-stage-dismiss")
        await firePointer(dismiss, "pointerdown", 380, attempt + 20)
        await firePointer(dismiss, "pointermove", 260, attempt + 20)
        expect(document.getElementById("mobile-sidebar")).toHaveStyle(
          "--app-mobile-sidebar-drag-offset: -120px"
        )
        await firePointer(dismiss, interruption, 260, attempt + 20)
        expect(shell).not.toHaveClass("is-mobile-sidebar-dragging")
        expect(document.getElementById("mobile-sidebar")).toHaveStyle(
          "--app-mobile-sidebar-drag-offset: 0px"
        )
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      }
    }
  )

  it("snaps a short interrupted drawer drag fully open and still allows dismissal", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "settings"
    render(() => <Shell chatFeed={<div>Settings canvas</div>} />)
    const main = screen.getByRole("main")
    const shell = main.closest(".product-shell")!
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    const dismiss = screen.getByTestId("sidebar-stage-dismiss")
    await firePointer(dismiss, "pointerdown", 380, 42)
    await firePointer(dismiss, "pointermove", 360, 42)
    await firePointer(dismiss, "lostpointercapture", 360, 42)
    expect(shell).toHaveClass("is-mobile-sidebar-open")
    expect(shell).not.toHaveClass("is-mobile-sidebar-dragging")
    expect(document.getElementById("mobile-sidebar")).toHaveStyle(
      "--app-mobile-sidebar-drag-offset: 0px"
    )
    await fireEvent.click(dismiss)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByRole("main")).toBe(main)
    expect(main.parentElement).not.toHaveAttribute("inert")
  })

  it("uses the same unified sidebar outside Chats", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "friends"

    render(() => (
      <Shell chatFeed={<ProfileMenu label="Open surface profile menu" />} />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Open surface profile menu" })
    )
    const drawer = await screen.findByRole("dialog", {
      name: "App menu",
    })
    expect(drawer).toHaveAttribute("data-sidebar-state", "app-menu")
    expect(within(drawer).queryByRole("region", { name: "Spaces" })).toBeNull()
    expect(
      within(drawer).queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
    expect(
      within(drawer).getByRole("button", { name: "Apps and tools" })
    ).toBeVisible()
    expect(within(drawer).getByRole("list", { name: "Agents" })).toBeVisible()
    expect(
      within(drawer).queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
  })

  it("keeps the app menu independent of the current Settings page", async () => {
    setIsDesktop(false)
    flush()
    mocks.mainSurface = "settings"

    render(() => (
      <Shell chatFeed={<ProfileMenu label="Open settings navigation" />} />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Open settings navigation" })
    )
    const drawer = await screen.findByRole("dialog", {
      name: "App menu",
    })
    const drawerQueries = within(drawer)

    expect(drawer).toHaveAttribute("data-sidebar-state", "app-menu")
    expect(drawerQueries.queryByRole("region", { name: "Spaces" })).toBeNull()
    expect(
      drawerQueries.queryByRole("navigation", { name: "Primary navigation" })
    ).toBeNull()
    // The drawer keeps the agents and the launcher, never the Settings
    // sections of the page underneath.
    expect(
      drawerQueries.getByRole("button", { name: "Apps and tools" })
    ).toBeVisible()
    expect(drawerQueries.getByRole("list", { name: "Agents" })).toBeVisible()
    expect(
      drawerQueries.queryByRole("button", { name: "Back to agents" })
    ).toBeNull()
    expect(
      drawerQueries.queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
  })

  it("expands and focuses the desktop Settings navigation on request", async () => {
    window.localStorage.setItem("ditto.v2.desktopSidebarCollapsed", "true")
    mocks.mainSurface = "settings"
    const OpenSettingsNavigation = () => {
      const navigation = useShellNavigation()
      return (
        <button onClick={() => navigation.openSidebar()}>
          Open settings navigation
        </button>
      )
    }
    render(() => <Shell chatFeed={<OpenSettingsNavigation />} />)
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    expect(sidebar).toHaveAttribute("data-sidebar-state", "collapsed")

    await fireEvent.click(
      screen.getByRole("button", { name: "Open settings navigation" })
    )

    expect(sidebar).toHaveAttribute("data-sidebar-state", "expanded")
    expect(
      window.localStorage.getItem("ditto.v2.desktopSidebarCollapsed")
    ).toBe("false")
    await waitFor(() =>
      expect(
        within(sidebar).getByRole("tab", { name: "Account" })
      ).toHaveFocus()
    )
  })

  // Contextual Settings navigation must not replace normal chat history after exit.
  it("keeps the desktop left pane on the destination, not Settings", () => {
    setIsDesktop(true)
    flush()

    for (const surface of ["new-chat", "chat"] as const) {
      mocks.mainSurface = surface
      const { unmount } = render(() => (
        <Shell chatFeed={<div>Chat canvas</div>} />
      ))
      const sidebar = screen.getByRole("complementary", {
        name: "Ditto navigation",
      })
      expect(
        document.getElementById("desktop-context-pane")
      ).toHaveAccessibleName("Agents")
      expect(
        within(sidebar).getByRole("list", { name: "Agents" })
      ).toBeInTheDocument()
      expect(
        within(sidebar).queryByRole("region", { name: "Settings sections" })
      ).toBeNull()
      expect(
        within(sidebar).queryByRole("tablist", { name: "Settings sections" })
      ).toBeNull()
      unmount()
    }
  })

  it("opens Settings from the account and restores the agents pane when leaving", async () => {
    setIsDesktop(true)
    flush()
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })

    const account = within(sidebar).getByRole("button", {
      name: /Account menu for/,
    })
    const accountMenu = await openMenu(account)
    await choose(
      within(accountMenu).getByRole("menuitem", { name: "Settings" })
    )
    expect(mocks.openSettings).toHaveBeenCalledOnce()
    setMainSurface("settings")
    flush()
    const back = screen.getByTestId("configuration-exit")
    expect(
      within(sidebar).queryByRole("button", { name: "Exit settings" })
    ).toBeNull()
    fireEvent.click(back)
    flush()
    expect(mocks.returnFromSettings).toHaveBeenCalledOnce()
    // Until the surface changes, the panel stays on Settings.
    const pane = document.getElementById("desktop-context-pane")!
    expect(pane).toHaveAccessibleName("Settings")
    setMainSurface("chat")
    flush()
    expect(pane).toHaveAccessibleName("Agents")
    expect(within(pane).getByRole("list", { name: "Agents" })).toBeVisible()
    expect(account).toBeVisible()
    expect(
      within(sidebar).queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
    // The destinations are back in reach through the launcher.
    await fireEvent.click(expectDesktopLauncher())
    flush()
    const tools = within(pane).getByRole("group", { name: "Tools" })
    expect(
      within(tools).queryByRole("button", { name: "Customize" })
    ).toBeNull()
    await choose(within(tools).getByRole("button", { name: "Library" }))
    expect(mocks.openPrimary).toHaveBeenCalledWith("files")
  })

  // DITTO-2472: Customize is gone; its pages are Settings tabs, with the
  // Settings panel and the one way back to the chat.
  it.each(["models", "mcp"] as const)(
    "titles the desktop panel Settings on former Customize page %s and offers the way back to the chat",
    async (tab) => {
      mocks.settingsTab = tab
      setMainSurface("settings")
      flush()
      render(() => <Shell chatFeed={<div>Configuration canvas</div>} />)
      const pane = document.getElementById("desktop-context-pane")!
      expect(pane).toHaveAccessibleName("Settings")
      expect(within(pane).queryByRole("list", { name: "Agents" })).toBeNull()
      expectDesktopLauncher()
      expect(
        within(pane).queryByRole("button", { name: "Back to agents" })
      ).toBeNull()
      expect(screen.queryByRole("button", { name: /Customize/ })).toBeNull()
      const header = document.querySelector<HTMLElement>(".shell-header")!
      expect(
        within(header).getByRole("button", { name: "Back to Chats" })
      ).toBeVisible()
      await fireEvent.click(
        screen.getByRole("button", { name: "Back to Chats" })
      )
      expect(mocks.returnFromSettings).toHaveBeenCalledTimes(1)
      expect(screen.getByRole("main")).toHaveTextContent("Configuration canvas")
      expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
      expect(
        document.querySelector(".shell-header .workspace-context")
      ).toBeNull()
    }
  )

  it.each(["agents", "mcp"] as const)(
    "lists the former Customize pages in the one desktop Settings panel (on %s) and routes them through Settings",
    async (tab) => {
      mocks.settingsTab = tab
      setMainSurface("settings")
      flush()
      render(() => <Shell chatFeed={<div>Configuration canvas</div>} />)
      const pane = document.getElementById("desktop-context-pane")!
      expect(pane).toHaveAccessibleName("Settings")
      const navigation = within(pane).getByRole("tablist", {
        name: "Settings sections",
      })
      expect(navigation).toHaveAttribute("aria-orientation", "vertical")
      // The panel replaces the page's own tab strip, so only one list exists.
      expect(screen.getAllByRole("tablist")).toEqual([navigation])
      expect(
        within(pane).queryByRole("button", { name: "New chat" })
      ).toBeNull()
      // One entry per page, each id its page's first visible tab. Every flag
      // is off here; Apps and the consoles link-out are no longer flagged, so
      // Connectors opens on Apps and Developer on the consoles.
      const ids = within(navigation)
        .getAllByRole("tab")
        .map((element) => element.id.replace("studio-settings-tab-", ""))
      expect(ids).toEqual([
        "preferences",
        "general",
        "usage",
        "passport",
        "security",
        "instructions",
        "skills",
        "models",
        "groups",
        "workflows",
        "apps",
        "consoles",
        "feedback",
      ])
      expect(ids).not.toContain("teleport")
      // The active tab selects the entry of the page that holds it: Agents
      // (a quiet tab) and Custom tools (MCP) both live on Connectors.
      const entry = document.getElementById("studio-settings-tab-apps")
      expect(entry).toHaveAttribute("aria-selected", "true")
      expect(entry).toHaveAccessibleName("Connectors")
      expect(
        within(navigation)
          .getAllByRole("tab")
          .filter((element) => element.getAttribute("aria-selected") === "true")
      ).toEqual([entry])

      await fireEvent.click(
        document.getElementById("studio-settings-tab-models")!
      )
      expect(mocks.openSettings).toHaveBeenCalledWith("models")
      await fireEvent.click(
        document.getElementById("studio-settings-tab-apps")!
      )
      expect(mocks.openSettings).toHaveBeenCalledWith("apps")
      await fireEvent.click(
        document.getElementById("studio-settings-tab-workflows")!
      )
      expect(mocks.openSettings).toHaveBeenCalledWith("workflows")
    }
  )

  it("offers no Customize entry in the mobile launcher", async () => {
    setIsDesktop(false)
    flush()
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    await fireEvent.click(screen.getByRole("button", { name: "Open app menu" }))
    const drawer = await screen.findByRole("dialog", {
      name: "App menu",
    })
    const sheet = await openAppsSheet(
      within(drawer).getByRole("button", { name: "Apps and tools" })
    )
    expect(
      within(sheet).queryByRole("button", { name: "Customize" })
    ).toBeNull()
    expect(within(sheet).getByRole("button", { name: "Library" })).toBeVisible()
  })

  it.each(["models", "apps"] as const)(
    "retains the app menu and launcher on Settings → %s on mobile",
    async (tab) => {
      setIsDesktop(false)
      flush()
      mocks.settingsTab = tab
      setMainSurface("settings")
      flush()
      render(() => <Shell chatFeed={<div>Configuration canvas</div>} />)
      const opener = screen.getByRole("button", { name: "Open app menu" })
      // Focus only returns to a laid-out trigger; jsdom has no layout.
      vi.spyOn(opener, "getBoundingClientRect").mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 44,
        bottom: 44,
        width: 44,
        height: 44,
        toJSON: () => ({}),
      })
      opener.focus()
      await fireEvent.click(opener)
      const drawer = await screen.findByRole("dialog", { name: "App menu" })
      // The home keeps its launcher on Settings; with no close button,
      // Escape leaves it and hands focus back to the header opener.
      expect(
        within(drawer).getByRole("button", { name: "Apps and tools" })
      ).toBeVisible()
      expect(within(drawer).queryByRole("link")).toBeNull()
      await fireEvent.keyDown(window, { key: "Escape" })
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
      )
      await waitFor(() => expect(opener).toHaveFocus())
    }
  )

  it("has one desktop Settings directory and uses the shared header exit", () => {
    mocks.mainSurface = "settings"
    render(() => (
      <Shell
        chatFeed={
          <section aria-label="Settings content">Settings canvas</section>
        }
      />
    ))
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    const navigation = within(sidebar).getByRole("tablist", {
      name: "Settings sections",
    })
    expect(
      screen.getAllByRole("tablist", { name: "Settings sections" })
    ).toHaveLength(1)
    expect(screen.getByRole("main")).not.toContainElement(navigation)
    expect(screen.getByRole("main")).toContainElement(
      screen.getByRole("region", { name: "Settings content" })
    )
    expect(screen.getByTestId("configuration-exit")).not.toHaveAttribute(
      "aria-current"
    )
  })

  it("shows one back arrow in Settings on phones", () => {
    setIsDesktop(false)
    mocks.mainSurface = "settings"
    flush()
    render(() => <Shell chatFeed={<div>Settings canvas</div>} />)
    const leading = document.querySelector<HTMLElement>(
      ".studio-header-leading"
    )!
    expect(
      within(leading).getByRole("button", { name: "Open app menu" })
    ).toBeVisible()
    expect(screen.queryByTestId("configuration-exit")).toBeNull()
    expect(screen.queryByRole("button", { name: /^Back to / })).toBeNull()

    setIsDesktop(true)
    flush()
    expect(screen.getByTestId("configuration-exit")).toHaveAccessibleName(
      "Back to Chats"
    )
  })

  it("gives up its level 1 heading while the page has its own", () => {
    const [pageReady, setPageReady] = createSignal(false)
    render(() => (
      <Shell
        chatFeed={
          <Show when={pageReady()}>
            <PageHeading>Own page heading</PageHeading>
          </Show>
        }
      />
    ))
    const title = document.querySelector("[data-header-page-title]")!
    expect(screen.getByRole("heading", { level: 1 })).toBe(title)

    setPageReady(true)
    flush()
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Own page heading"
    )
    expect(title).toBeInTheDocument()

    setPageReady(false)
    flush()
    expect(screen.getByRole("heading", { level: 1 })).toBe(title)
  })

  it("owns the desktop Settings detail title and route back to Account", async () => {
    mocks.mainSurface = "settings"
    mocks.settingsTab = "preferences"
    render(() => <Shell chatFeed={<div>Appearance controls</div>} />)

    const header = document.querySelector<HTMLElement>(".shell-header")!
    // Appearance sits on the General page; the title names the page.
    const heading = within(header).getByRole("heading", {
      name: /General/,
    })
    expect(heading).toHaveTextContent("Settings, General")
    // The section name in the bar is the section switcher, in both sidebar
    // states, so folding the panel never inserts a picker into the page.
    const trigger = within(heading).getByRole("button", {
      name: "Settings section: General",
    })
    await fireEvent.pointerDown(trigger, { pointerType: "mouse", button: 0 })
    {
      // Kobalte selects on pointer up, not on click.
      // The switcher lists pages; Keyboard is a tab of General, not an item.
      expect(
        screen.queryByRole("menuitemradio", { name: "Keyboard" })
      ).toBeNull()
      const item = await screen.findByRole("menuitemradio", {
        name: "Billing",
      })
      await fireEvent.pointerDown(item, { pointerType: "mouse", button: 0 })
      await fireEvent.pointerUp(item, { pointerType: "mouse", button: 0 })
      await fireEvent.click(item)
    }
    expect(mocks.openSettings).toHaveBeenCalledWith("usage")
    // The header's back control leaves Settings for the chat it was opened
    // from rather than stepping back to Account (ditto-app#2962).
    expect(
      within(header).queryByRole("button", { name: "Back to account" })
    ).toBeNull()
    await fireEvent.click(
      within(header).getByRole("button", { name: "Back to Chats" })
    )
    expect(mocks.returnFromSettings).toHaveBeenCalled()
  })

  it.each([
    // Every flag is off here; Connectors still opens on Apps (no flag).
    ["models", "Models", "Connectors", "apps"],
    ["mcp", "Connectors", "Workflows", "workflows"],
    ["mcp", "Connectors", "Models", "models"],
    ["ditto-mcp", "Connectors", "Models", "models"],
    ["preferences", "General", "Workflows", "workflows"],
  ] as const)(
    "switches Settings sections from the desktop title on %s, including former Customize pages",
    async (tab, page, target, targetTab) => {
      setMainSurface("settings")
      flush()
      mocks.settingsTab = tab
      render(() => <Shell chatFeed={<div>Configuration canvas</div>} />)
      const header = document.querySelector<HTMLElement>(".shell-header")!
      expect(within(header).queryByText("Customize")).toBeNull()
      const trigger = within(header).getByRole("button", {
        name: `Settings section: ${page}`,
      })
      await fireEvent.pointerDown(trigger, {
        pointerType: "mouse",
        button: 0,
      })
      const item = await screen.findByRole("menuitemradio", { name: target })
      await fireEvent.pointerDown(item, { pointerType: "mouse", button: 0 })
      await fireEvent.pointerUp(item, { pointerType: "mouse", button: 0 })
      await fireEvent.click(item)
      expect(mocks.openSettings).toHaveBeenCalledWith(targetTab)
    }
  )

  it.each(["list", "graph"])(
    "titles the /files memory %s Memories, as its Tools entry does",
    (view) => {
      setIsDesktop(false)
      mocks.mainSurface = "files"
      mocks.filesMemoryView = view
      flush()
      render(() => <Shell chatFeed={<div>Memories canvas</div>} />)

      expect(
        within(screen.getByRole("banner")).getByRole("heading", {
          name: "Memories",
        })
      ).toBeInTheDocument()
      expect(document.title).toBe("Memories · Ditto")
    }
  )

  it.each([
    ["settings", "Einstellungen"],
    ["todos", "To-dos"],
    ["files", "Bibliothek"],
    ["archived", "Archiviert"],
  ])("names the %s page in the person's language", async (surface, name) => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "de")
    try {
      setIsDesktop(false)
      setMainSurface(surface)
      flush()
      render(() => (
        <AppTranslationProvider>
          <Shell chatFeed={<div>Page</div>} />
        </AppTranslationProvider>
      ))

      expect(
        await within(screen.getByRole("banner")).findByRole("heading", { name })
      ).toBeInTheDocument()
      await waitFor(() => expect(document.title).toContain(`${name} · Ditto`))
    } finally {
      window.localStorage.removeItem(LOCALE_STORAGE_KEY)
    }
  })

  it("keeps the shared mobile header on every surface", () => {
    setIsDesktop(false)
    flush()
    const surfaces = [
      ["new-chat", "Chats"],
      ["chat", "Chats"],
      ["friends", "Friends"],
      ["files", "Library"],
      ["temporary", "Temporary chat"],
      ["settings", "Settings"],
      ["agent-tasks", "Tasks"],
      ["memories", "Memories"],
    ] as const

    for (const [surface, title] of surfaces) {
      mocks.mainSurface = surface
      const { unmount } = render(() => (
        <Shell chatFeed={<div>{surface} canvas</div>} />
      ))
      const header = screen.getByRole("banner")

      expect(header.querySelector(".workspace-context")).toBeNull()
      expect(
        within(header).getByRole("button", { name: "No cards available" })
      ).toHaveAttribute("data-testid", "card-indicator")
      expect(
        within(header).getByRole("heading", {
          name: surface === "chat" ? "Main Ditto" : title,
        })
      ).toBeInTheDocument()
      expect(
        within(header).getByRole("button", {
          name: "Open app menu",
        })
      ).toBeInTheDocument()
      expect(
        within(header).getByRole("button", { name: "Open app menu" })
      ).toBeVisible()
      expect(
        within(header).queryByRole("button", { name: "Back to chats" })
      ).toBeNull()

      unmount()
    }
  })
  it.each([false, true])(
    "keeps the same preview mounted across resize without consulting a leave guard (%s)",
    async (allowed) => {
      const { registerSurfaceLeaveGuard } =
        await import("@/lib/surfaceLeaveGuard")
      mocks.mainSurface = "chat"
      mocks.openFiles.mockClear()
      setIsDesktop(true)
      flush()
      render(() => <Shell chatFeed={<input aria-label="Original chat" />} />)
      setRightSidebarOpen(true)
      flush()
      const pane = await screen.findByRole("region", {
        name: "Chat details",
      })
      const main = document.getElementById("main-content")
      let resolve!: (value: boolean) => void
      const pending = new Promise<boolean>((done) => {
        resolve = done
      })
      const beforeLeave = vi.fn(() => pending)
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave,
      })
      try {
        setIsDesktop(false)
        flush()
        expect(rightSidebarOpen()).toBe(true)
        expect(screen.getByRole("region", { name: "Chat details" })).toBe(pane)
        expect(mocks.openFiles).not.toHaveBeenCalled()
        expect(beforeLeave).not.toHaveBeenCalled()
        resolve(allowed)
        await pending
        expect(mocks.openFiles).not.toHaveBeenCalled()
        expect(rightSidebarOpen()).toBe(true)
        expect(document.getElementById("main-content")).toBe(main)
        expect(screen.getByRole("region", { name: "Chat details" })).toBe(pane)
      } finally {
        unregister()
      }
    }
  )

  it("moves focus to #main-content and to the chat composer or out-of-usage panel from skip links (DITTO-2823)", () => {
    mocks.mainSurface = "chat"
    setIsDesktop(true)
    flush()
    render(() => (
      <Shell
        chatFeed={
          <div>
            <button type="button">Old history action</button>
            <div data-testid="chat-composer-textarea" tabindex="0">
              Message Ditto
            </div>
          </div>
        }
      />
    ))

    const skipMain = screen.getByRole("link", { name: "Skip to main content" })
    const skipComposer = screen.getByRole("link", {
      name: "Skip to message input",
    })
    const main = document.getElementById("main-content")!
    const composer = screen.getByTestId("chat-composer-textarea")

    expect(main).toHaveAttribute("tabindex", "-1")
    expect(
      skipMain.compareDocumentPosition(skipComposer) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    fireEvent.click(skipMain)
    expect(document.activeElement).toBe(main)

    fireEvent.click(skipComposer)
    expect(document.activeElement).toBe(composer)
  })

  it("routes Skip to message input to the out-of-usage panel when the composer is replaced (DITTO-2823, DITTO-3913)", () => {
    mocks.mainSurface = "chat"
    setIsDesktop(true)
    flush()
    render(() => (
      <Shell
        chatFeed={
          <div data-testid="composer-usage-limit-card" tabindex="-1">
            <button type="button" aria-label="Dismiss usage options">
              Dismiss
            </button>
          </div>
        }
      />
    ))

    const skipComposer = screen.getByRole("link", {
      name: "Skip to message input",
    })
    const dismiss = screen.getByRole("button", {
      name: "Dismiss usage options",
    })

    fireEvent.click(skipComposer)
    expect(document.activeElement).toBe(dismiss)
  })

  it("falls back to main content when Skip to message input encounters a readonly or hidden composer (DITTO-2823)", () => {
    mocks.mainSurface = "chat"
    setIsDesktop(true)
    flush()
    const [hidden, setHidden] = createSignal(false)
    render(() => (
      <Shell
        chatFeed={
          <div>
            <div
              data-testid="chat-composer-textarea"
              aria-readonly="true"
              contenteditable="false"
              style={hidden() ? "display: none" : undefined}
            >
              Readonly composer
            </div>
          </div>
        }
      />
    ))

    const skipComposer = screen.getByRole("link", {
      name: "Skip to message input",
    })
    const main = document.getElementById("main-content")!

    fireEvent.click(skipComposer)
    expect(document.activeElement).toBe(main)

    setHidden(true)
    flush()
    ;(document.activeElement as HTMLElement | null)?.blur()
    fireEvent.click(skipComposer)
    expect(document.activeElement).toBe(main)
  })
})

it.each(["groupme", "GroupMe"])(
  "renders a %s photo identity in the shared header",
  (provider) => {
    mocks.mainSurface = "chat"
    mocks.activeThreadID = "external:groupme-photo"
    mocks.sessions = [
      {
        id: "external:groupme-photo",
        type: "external",
        title: "Synthetic group",
        metadata: { provider },
      },
    ]
    render(() => <Shell chatFeed={<div>Chat canvas</div>} />)
    const title = screen.getByRole("heading", {
      name: "Synthetic group",
      level: 1,
    })
    expect(
      within(title).getByTestId("groupme-conversation-avatar")
    ).toBeTruthy()
    expect(within(title).queryByTestId("connector-logo")).toBeNull()
  }
)
