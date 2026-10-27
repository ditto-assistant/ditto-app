vi.mock("@/hooks/useChatSections", () => ({
  useChatSections: () => ({
    sections: () => [],
    available: () => false,
    sectionOf: () => undefined,
    create: async () => null,
    rename: async () => {},
    remove: async () => {},
    file: async () => {},
    unfile: async () => {},
  }),
}))
// Saved-section metadata fetching is covered by its hook tests. This shell
// fixture has no saved sections or query provider.
vi.mock("@/hooks/useChatSectionThreads", () => ({
  useChatSectionThreads: () => ({
    records: () => ({}),
    failed: () => new Set<string>(),
    loading: () => false,
    retry: vi.fn(),
  }),
}))
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2FilesSurface, {
  V2FilesFolderBrowser,
  V2FilesSidebarDirectory,
} from "./V2FilesSurface"
import V2FriendsSurface from "./V2FriendsSurface"
import V2HomeSurface from "./V2HomeSurface"
import V2Shell from "./V2Shell"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
import MemoriesSurface from "@/components/MemoriesSurface"

// Suggested workflows (the nav count, the weekly starter) have their own
// tests; this suite does not set up the account's suggestions.
vi.mock("@/hooks/useWorkflowRecommendations", () => ({
  useUnseenWorkflowRecommendationCount: () => () => 0,
  useWorkflowStarter: () => ({
    recommendation: () => undefined,
    open: () => {},
  }),
}))

vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({
    appearance: () => ({ theme: "tide-dark" }),
    effectiveTheme: () => "dark",
    setAppearance: vi.fn(),
  }),
}))
const mocks = vi.hoisted(() => ({
  activeSubject: null as { id: string; name: string } | null,
  categoryPending: false,
  categoryError: false,
  filterDraining: false,
  retryListing: vi.fn(),
  fileCategory: "docs",
  createArtifact: vi.fn(),
  focusMainInput: vi.fn(),
  isDesktop: vi.fn(() => true),
  requestAgentTasks: vi.fn(),
  returnFromFiles: vi.fn(),
  requestFiles: vi.fn(),
  requestMainAgent: vi.fn(),
  requestNewChat: vi.fn(),
  requestTemporaryChats: vi.fn(),
  requestSettings: vi.fn(),
  requestThreadView: vi.fn(),
  openMemories: vi.fn(),
  selectWorkspace: vi.fn(),
  setActiveThreadId: vi.fn(),
  setFilesSurfaceSelection: vi.fn(),
  selectFileCategory: vi.fn(),
  selectFileLayout: vi.fn(),
  openFileArtifact: vi.fn(),
  showFileCreate: vi.fn(),
  openUploadPicker: vi.fn(),
  setFileQuery: vi.fn(),
  filesMemoryView: undefined as unknown as () => "closed" | "list" | "graph",
  filesReturnSurface: "new-chat",
  directoryView: "list",
  previewTarget: null as Record<string, unknown> | null,
  setFilesMemoryView: undefined as unknown as (
    view: "closed" | "list" | "graph"
  ) => void,
  fileArtifacts: [] as Array<Record<string, unknown>>,
  searchArtifacts: [] as Array<Record<string, unknown>>,
  searchQuery: "",
  searchFilter: "all",
  mainSurface: "files",
  setMessage: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

// The retired V2SearchSurface hosted the QuickSearch palette, which reaches
// @tanstack/solid-store through its hotkey binding — unresolvable here.
// The menu reaches useAuth/useUser through its preference hook; the shell
// tests only care that the header renders it.
vi.mock("@/components/v2/V2ChatsSidebarMenu", () => ({
  V2ChatsSidebarMenu: () => null,
  default: () => null,
}))

vi.mock("@/components/QuickSearch", () => ({
  default: () => <div data-testid="quick-search">Quick search palette</div>,
}))

vi.mock("@/components/v2/V2ChatContactsSidebar", () => ({
  default: () => <section aria-label="Dittos and chats">Chat contacts</section>,
}))

// Space recovery has focused query and dialog coverage; shell ownership
// does not require the account's accessible Space directory.
vi.mock("@/components/v2/V2AgentLocationDialog", () => ({
  default: () => null,
  V2AgentSpaceContext: () => null,
}))

// The Ditto group now remains mounted for accounts without saved chats.
// Keep its directory on the same empty fixture as the thread lanes below.
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  useChatAgentDirectory: () => ({
    agents: () => [],
    isPending: () => false,
    isFetching: () => false,
    isError: () => false,
    hasNextPage: () => false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => mocks.isDesktop,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "user-1",
      displayName: "Alan",
      email: "alan@example.com",
      emailVerified: true,
    }),
    isLoading: () => false,
    signOut: vi.fn(),
  }),
}))

// Welcome suggestion fetching is outside these shell ownership contracts.
// Keep the home surface on its safe loading fallback without mounting the
// application's query provider in this broad layout test suite.
vi.mock("@/hooks/useWelcomeSuggestions", () => ({
  useWelcomeSuggestions: () => ({ data: undefined, isPending: true }),
}))

vi.mock("@/hooks/useOnboardingProfile", () => ({
  useOnboardingProfile: () => ({
    profile: () => ({ exists: false, steps: {}, completedAt: null }),
    settled: () => false,
    unavailable: () => false,
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: { balance: 2_500_000_000, firstName: "Alan" },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sessions: () => [],
    sidebarAgents: () => [],
    isPending: () => false,
    isError: () => false,
    hasNextPage: () => false,
    hasPinnedNextPage: () => false,
    isFetchingNextPage: () => false,
    isFetchingPinnedNextPage: () => false,
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))

// These ownership tests render the shell without FullApp's conversation
// provider. Streaming badges are outside the ownership contract, so keep the
// sidebar's stream indicator inert instead of mounting the whole chat context.
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({ isThreadStreaming: () => false }),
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

vi.mock("@/hooks/useHippiusStorage", () => ({
  useHippiusStorage: () => ({
    data: { configured: false, enabled: false },
    isError: false,
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => {
  const emptyQuery = () => ({
    data: { pages: [{ items: [] }] },
    isError: false,
    isLoading: false,
    isPending: false,
  })
  const mutation = () => ({
    isPending: false,
    mutate: vi.fn(),
    mutateAsync: mocks.createArtifact,
  })
  return {
    ALL_AGENT_ARTIFACTS_ID: "all",
    useAgentArtifactRead: emptyQuery,
    useAgentArtifactShare: emptyQuery,
    useRecentArtifactsInfinite: () => ({
      ...emptyQuery(),
      data: { pages: [{ items: mocks.searchArtifacts }] },
    }),
    useRecentProjects: () => ({
      data: [],
      isError: false,
      isLoading: false,
      isPending: false,
    }),
    useCreateAgentArtifact: mutation,
    useGrantShareAccess: mutation,
    usePublishAgentArtifactShare: mutation,
    useRevokeShareAccess: mutation,
    useShareAccessList: emptyQuery,
    useUnpublishAgentArtifactShare: mutation,
    useUpdateAgentArtifactContent: mutation,
  }
})

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useFriends", () => {
  const emptyQuery = () => ({
    data: [],
    isError: false,
    isLoading: false,
    isPending: false,
  })
  const mutation = () => ({ isPending: false, mutate: vi.fn() })
  return {
    useAcceptFriendRequest: mutation,
    useFriendRequests: emptyQuery,
    useFriendProfile: () => ({ data: { avatarURL: "" }, isSuccess: true }),
    useFriends: emptyQuery,
    useRemoveFriend: mutation,
    useSendFriendRequest: mutation,
    useUserSearch: emptyQuery,
  }
})

vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({
    data: { features: {} },
    isLoading: false,
    isPending: false,
  }),
  // Fail-closed, like the real hook with no flags resolved: the recent-search
  // chips stay hidden and these ownership tests keep testing the shell.
  useFeature: () => () => false,
}))

vi.mock("@/hooks/useHomeScreen", async () => {
  const { createSignal } = await import("solid-js")
  const [filesMemoryView, setFilesMemoryView] = createSignal<
    "closed" | "list" | "graph"
  >("closed")
  mocks.filesMemoryView = filesMemoryView
  mocks.setFilesMemoryView = setFilesMemoryView
  return {
    clearFileSuggestionReviewRequest: vi.fn(),
    activeSubjectData: () => mocks.activeSubject,
    setActiveSubject: (subject: { id: string; name: string } | null) => {
      mocks.activeSubject = subject
    },
    fileSuggestionReviewRequest: () => null,
    filesMemoryView,
    filesReturnSurface: () => mocks.filesReturnSurface,
    mainSurface: () => mocks.mainSurface,
    memoriesTab: () => "subjects",
    settingsSurfaceTab: () => "general",
    requestAgentTasks: mocks.requestAgentTasks,
    requestFiles: mocks.requestFiles,
    requestMainAgent: mocks.requestMainAgent,
    requestNewChat: mocks.requestNewChat,
    requestTemporaryChats: mocks.requestTemporaryChats,
    requestSettings: mocks.requestSettings,
    requestThreadView: mocks.requestThreadView,
    returnFromFiles: mocks.returnFromFiles,
    setFilesMemoryView,
    setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
  }
})

// V2Shell registers the global shortcuts TopBar used to own, so it reaches for
// the modal store. In the app it always sits under ModalProvider (FullApp);
// here it is rendered bare, so mock it like the other hooks in this file.
// V2Shell registers global shortcuts. @tanstack/solid-hotkeys pulls in
// solid-store, whose dist ships raw .jsx that vitest externalises and Node
// cannot load — so every test whose subject imports it mocks the module, the
// same way GraphSwitcher, SendMessage, QuickSearch, and ComposeModal do.
vi.mock("@tanstack/solid-hotkeys", () => ({ createHotkey: vi.fn() }))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { keyboardShortcuts: 11 },
  useModal: () => ({ createOpenHandler: () => () => undefined }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    activeThreadId: () => null,
    friendSearchOpen: () => false,
    openFriendSearch: vi.fn(),
    closeFriendSearch: vi.fn(),
    selectedFriendshipId: () => null,
    searchQuery: () => mocks.searchQuery,
    searchFilter: () => mocks.searchFilter,
    searchFocusRequest: () => 0,
    setSearchQuery: (value: string) => {
      mocks.searchQuery = value
    },
    setSearchFilter: (value: string) => {
      mocks.searchFilter = value
    },
    openAgentTasks: mocks.requestAgentTasks,
    openFiles: mocks.requestFiles,
    clearFriendSelection: vi.fn(),
    openFriend: vi.fn(),
    openFriends: vi.fn(),
    openMainAgent: mocks.requestMainAgent,
    openMemories: mocks.openMemories,
    openNewChat: mocks.requestNewChat,
    openTemporaryChats: mocks.requestTemporaryChats,
    openSettings: mocks.requestSettings,
    openThread: mocks.requestThreadView,
  }),
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  workspaceLabel: () => "Personal",
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => ({
      alias: "main",
      kgID: "",
      isMain: true,
      appID: "",
      canRead: true,
      canWrite: true,
      name: "",
      owned: false,
    }),
    error: () => null,
    isPending: () => false,
    selectWorkspace: mocks.selectWorkspace,
    workspaces: () => [
      {
        alias: "main",
        kgID: "",
        isMain: true,
        appID: "",
        canRead: true,
        canWrite: true,
        name: "",
        owned: false,
      },
    ],
  }),
}))

vi.mock("@/components/SubjectSurface", () => ({
  SubjectBrowser: () => (
    <div
      class={`v2-subject-browser ${mocks.isDesktop() ? "is-desktop" : "is-mobile"}`}
    >
      <h1>Pricing memories</h1>
    </div>
  ),
  V2SubjectDirectory: () => (
    <div aria-label="Subjects">
      <button type="button">Launch planning</button>
    </div>
  ),
}))

vi.mock("@/hooks/useAtlasStatus", () => ({
  useAtlasStatus: () => ({
    status: () => ({ totalSubjects: 1 }),
    isLoading: () => false,
    isError: () => false,
  }),
}))

vi.mock("@/hooks/useMemoryCount", () => ({
  useMemoryCount: () => ({ count: 1, loading: false }),
}))

vi.mock("@/components/memories/MemoryGraphOverview", () => ({
  default: () => <div role="application" aria-label="Memory topics overview" />,
}))

vi.mock("@/components/memories/MemoryMapView", () => ({
  default: () => <div role="application" aria-label="Knowledge graph viewer" />,
}))

vi.mock("./V2FilePreview", () => ({
  default: () => <div>File preview</div>,
}))

vi.mock("./V2FilesDirectory", () => ({
  safeDriveURL: (value: string) => value,
  useV2FilesDirectory: () => ({
    libraryTab: () =>
      ["docs", "projects", "audio", "folders"].includes(mocks.fileCategory)
        ? "folders"
        : mocks.fileCategory,
    typeFilter: () => new Set(),
    toggleTypeFilter: vi.fn(),
    libraryEntries: () =>
      mocks.fileArtifacts.map((artifact) => ({
        source: "ditto",
        key: `ditto:${String(artifact.id)}`,
        name: String(artifact.title),
        fileType: "document",
        activityAt: Date.parse("2026-08-01T12:00:00Z"),
        activityKind: "updated",
        artifact,
      })),
    isEntryFavorite: () => false,
    toggleEntryFavorite: vi.fn(),
    setDriveItemHidden: vi.fn(),
    openLibraryEntry: (entry: { artifact: unknown }) =>
      mocks.openFileArtifact(entry.artifact),
    driveAvailable: () => false,
    driveSource: () => undefined,
    setDriveEnabled: vi.fn(),
    showHidden: () => false,
    setShowHidden: vi.fn(),
    hasMoreFiles: () => false,
    loadingMoreFiles: () => false,
    loadMoreFiles: () => {},
    view: () => mocks.directoryView,
    previewTarget: () => mocks.previewTarget,
    category: () => mocks.fileCategory,
    selectedArtifact: () => null,
    query: () => "",
    setQuery: mocks.setFileQuery,
    artifacts: () => mocks.fileArtifacts,
    folderArtifacts: () => [],
    projects: () => [],
    categoryLabel: () => "Docs",
    categoryPending: () => mocks.categoryPending,
    categoryError: () => mocks.categoryError,
    retryListing: mocks.retryListing,
    categoryEmpty: () => mocks.fileArtifacts.length === 0,
    filterDraining: () => mocks.filterDraining,
    openingProject: () => null,
    projectError: () => "",
    // Unconfigured BYOK DittoStorage now reports nothing at all.
    storageDetail: () => "",
    storageStatus: () => "",
    sourceFilter: () => "all",
    agentFilter: () => null,
    sort: () => "date",
    layout: () => "list",
    selectLayout: mocks.selectFileLayout,
    starredOnly: () => false,
    setStarredOnly: vi.fn(),
    isStarred: () => false,
    toggleStarred: vi.fn(),
    folderFilter: () => null,
    folderOptions: () => [],
    selectFolderFilter: vi.fn(),
    filtersActive: () => false,
    clearFilters: vi.fn(),
    sourceFilterLabel: () => "",
    agentFilterLabel: () => "All agents",
    agentOptions: () => [
      { id: "main", label: "Main Agent", agentIds: ["main"] },
    ],
    agentDisplayName: () => "Main Agent",
    createPending: () => false,
    showList: vi.fn(),
    showCreate: mocks.showFileCreate,
    selectCategory: mocks.selectFileCategory,
    selectSourceFilter: vi.fn(),
    selectAgentFilter: vi.fn(),
    selectSort: vi.fn(),
    recentAccessedAt: () => 0,
    openArtifact: mocks.openFileArtifact,
    openProject: vi.fn(),
    createDocument: vi.fn(),
    openUploadPicker: mocks.openUploadPicker,
  }),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    focusMainInput: mocks.focusMainInput,
    setMessage: mocks.setMessage,
    message: () => "",
  }),
}))

vi.mock("@/hooks/useFilesSurfaceSelection", () => ({
  setFilesSurfaceSelection: mocks.setFilesSurfaceSelection,
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: () => 0 }),
}))

vi.mock("./V2WorkspaceStrip", () => ({
  default: () => <div>Workspace switcher</div>,
}))

vi.mock("./V2ActivityIsland", () => ({
  default: () => <div aria-hidden="true" />,
}))

vi.mock("./V2ThreadList", () => ({
  default: () => <section aria-label="Chats">Chat directory</section>,
}))

describe("V2 desktop content ownership", () => {
  afterEach(() => {
    mocks.activeSubject = null
    mocks.categoryPending = false
    mocks.categoryError = false
    mocks.filterDraining = false
    vi.useRealTimers()
    mocks.searchQuery = ""
    mocks.searchFilter = "all"
    mocks.setFilesMemoryView("closed")
    mocks.fileCategory = "docs"
    mocks.fileArtifacts = []
    mocks.searchArtifacts = []
    mocks.filesReturnSurface = "new-chat"
    mocks.directoryView = "list"
    mocks.previewTarget = null
    mocks.mainSurface = "files"
    mocks.isDesktop.mockReturnValue(true)
    vi.clearAllMocks()
  })

  it("shows retry before searching when a filtered Library page fails", async () => {
    mocks.fileCategory = "all"
    mocks.categoryError = true
    mocks.filterDraining = true
    render(() => <V2FilesSurface />)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your Library could not be loaded"
    )
    expect(screen.queryByText("Searching your Library…")).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.retryListing).toHaveBeenCalledOnce()
  })

  it.each([true, false])(
    "keeps a selected memory in its bounded surface (desktop=%s)",
    (desktop) => {
      mocks.isDesktop.mockReturnValue(desktop)
      mocks.activeSubject = { id: "pricing", name: "Pricing" }
      render(() => <MemoriesSurface />)

      const heading = screen.getByRole("heading", { name: "Pricing memories" })
      const surface = heading.closest(".v2-memory-subject-surface")
      expect(surface).toHaveClass("v2-depth-surface", "v2-memories-surface")
      expect(surface).toHaveAttribute("data-main-surface", "memories")
      expect(heading.closest(".v2-subject-browser")).toHaveClass(
        desktop ? "is-desktop" : "is-mobile"
      )
      expect(
        screen.queryByRole("heading", { name: "Knowledge graphs" })
      ).toBeNull()
    }
  )

  it("keeps the Friends directory available beside desktop friend details", () => {
    render(() => <V2FriendsSurface />)

    expect(
      screen.getByRole("heading", { name: "Friend details" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Choose a friend" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Select a friend to view their profile/)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Add friend" })).toBeVisible()
    expect(screen.getByRole("heading", { name: "All Friends" })).toBeVisible()
  })

  it("renders the selected folder's files in the desktop main pane", async () => {
    mocks.fileArtifacts = [
      {
        id: "artifact-1",
        agentId: "main",
        title: "Project brief",
        path: "Project brief.md",
        artifactType: "document",
        fileType: "md",
        contentType: "text/markdown",
        createdAt: "2026-08-01T12:00:00Z",
        updatedAt: "2026-08-01T12:00:00Z",
      },
    ]
    render(() => <V2Shell chatFeed={<V2FilesSurface />} />)

    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    const main = screen.getByRole("main")
    const folderQueries = within(sidebar)

    // The Files surface is the Library: one title, its tabs, and the Docs
    // folder opened from the Folders tab behind a breadcrumb.
    const title = within(main).getByRole("heading", {
      name: "Library",
      level: 1,
    })
    const header = title.closest("header")!
    expect(within(header).getByRole("button", { name: "New" })).toBeVisible()
    expect(
      within(header).getByRole("button", { name: "Library settings" })
    ).toBeVisible()
    const tabs = within(main).getByRole("tablist", { name: "Library sections" })
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["Suggested", "Favorites", "Folders", "Images", "All"])
    expect(within(tabs).getByRole("tab", { name: "Folders" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    const breadcrumb = within(main).getByRole("navigation", {
      name: "Folder path",
    })
    expect(breadcrumb).toHaveTextContent("Docs")
    await fireEvent.click(
      within(breadcrumb).getByRole("button", { name: "Folders" })
    )
    expect(mocks.selectFileCategory).toHaveBeenLastCalledWith("folders")

    expect(
      folderQueries.getByRole("navigation", { name: "File folders" })
    ).toBeInTheDocument()
    expect(
      folderQueries
        .getAllByRole("button", { name: /Open .+ folder/ })
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual([
      "Open Docs folder",
      "Open Projects folder",
      "Open Audio folder",
      "Open Memories folder",
      "Open Tasks folder",
    ])
    const views = folderQueries.getByRole("navigation", {
      name: "Library views",
    })
    expect(
      within(views)
        .getAllByRole("button")
        .map((button) => button.textContent)
    ).toEqual(["Suggested", "Favorites", "Images", "All files"])
    const memoriesFolder = folderQueries.getByRole("button", {
      name: "Open Memories folder",
    })
    expect(
      memoriesFolder.querySelector(
        '[data-v2-icon="memory-folder"][data-v2-provided-icon="memory-folder-brain"]'
      )
    ).toBeInTheDocument()
    const docsFolder = folderQueries.getByRole("button", {
      name: "Open Docs folder",
    })
    expect(docsFolder).toHaveAttribute("aria-pressed", "true")
    expect(docsFolder).toHaveAttribute("aria-current", "page")
    expect(
      docsFolder.querySelector(
        '[data-v2-icon="docs-folder"][data-v2-provided-icon="docs-folder-documents"]'
      )
    ).toBeInTheDocument()
    expect(
      folderQueries
        .getByRole("button", { name: "Open Projects folder" })
        .querySelector(
          '[data-v2-icon="projects-folder"][data-v2-provided-icon="projects-folder-briefcase"]'
        )
    ).toBeInTheDocument()
    expect(memoriesFolder).not.toHaveAttribute("aria-current")
    expect(
      within(main).queryByRole("navigation", { name: "File folders" })
    ).toBeNull()
    expect(
      screen.queryByRole("region", { name: "Folders carousel" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Browse your library")).toBeNull()
    expect(screen.queryByRole("button", { name: "Previous folder" })).toBeNull()

    const fileButton = within(main).getByRole("button", {
      name: "Open Project brief",
    })
    expect(
      fileButton.querySelector(
        '[data-v2-icon="file-md"][data-v2-provided-icon="file-type-md"]'
      )
    ).toBeInTheDocument()
    await fireEvent.click(fileButton)
    expect(mocks.openFileArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ id: "artifact-1" })
    )

    const fileSearch = within(main).getByRole("searchbox", {
      name: "Search library",
    })
    const layout = screen.getByRole("group", { name: "File layout" })
    expect(layout.parentElement).toContainElement(fileSearch)
    expect(
      within(main).getByRole("button", { name: "Filter by folder" })
    ).toBeInTheDocument()
    await fireEvent.click(
      within(layout).getByRole("button", { name: "Grid view" })
    )
    expect(mocks.selectFileLayout).toHaveBeenLastCalledWith("grid")
    await fireEvent.click(
      within(layout).getByRole("button", { name: "List view" })
    )
    expect(mocks.selectFileLayout).toHaveBeenLastCalledWith("list")
    await fireEvent.input(fileSearch, { target: { value: "brief" } })
    expect(mocks.setFileQuery).toHaveBeenCalledWith("brief")
    expect(
      within(sidebar).queryByRole("searchbox", { name: "Search library" })
    ).not.toBeInTheDocument()

    // New ▾ offers documents, spreadsheets, uploads and app connections.
    // Kobalte opens on pointer down/up.
    const newTrigger = within(header).getByRole("button", { name: "New" })
    await fireEvent.pointerDown(newTrigger, { button: 0, pointerType: "mouse" })
    await fireEvent.pointerUp(newTrigger, { button: 0, pointerType: "mouse" })
    await fireEvent.click(newTrigger)
    const menu = await screen.findByRole("menu")
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(4)
    for (const name of [
      "Document",
      "Spreadsheet",
      "Upload files",
      "Connect an app",
    ])
      expect(within(menu).getByRole("menuitem", { name })).toBeVisible()
    const upload = within(menu).getByRole("menuitem", { name: "Upload files" })
    await fireEvent.pointerDown(upload, { button: 0, pointerType: "mouse" })
    await fireEvent.pointerUp(upload, { button: 0, pointerType: "mouse" })
    await fireEvent.click(upload)
    await waitFor(() => expect(mocks.openUploadPicker).toHaveBeenCalledOnce())
    // DittoStorage is BYOK; an unconfigured provider says nothing at all now.
    expect(within(main).queryByText("DittoStorage")).not.toBeInTheDocument()
  })

  it.each(["chat", "new-chat", "temporary"])(
    "offers the recorded %s return from Files without opening a new chat",
    async (origin) => {
      mocks.filesReturnSurface = origin
      render(() => <V2FilesSurface />)
      await fireEvent.click(
        screen.getByRole("button", { name: "Back to conversation" })
      )
      expect(mocks.returnFromFiles).toHaveBeenCalledOnce()
      expect(mocks.requestNewChat).not.toHaveBeenCalled()
      expect(mocks.requestMainAgent).not.toHaveBeenCalled()
      expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
    }
  )
  it.each(["list", "create", "editor"])(
    "keeps the conversation return available in Files %s view",
    (view) => {
      mocks.filesReturnSurface = "chat"
      mocks.directoryView = view
      if (view === "editor")
        mocks.previewTarget = { agentId: "main", artifactId: "artifact-1" }
      render(() => <V2FilesSurface />)
      expect(
        screen.getAllByRole("button", { name: "Back to conversation" })
      ).toHaveLength(1)
    }
  )
  it("does not replace a task origin with a conversation return", () => {
    mocks.filesReturnSurface = "agent-tasks"
    render(() => <V2FilesSurface />)
    expect(
      screen.queryByRole("button", { name: "Back to conversation" })
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Back to tasks" })).toBeVisible()
  })
  it.each([false, true])(
    "defers the conversation return to a dirty editor (%s)",
    async (allowed) => {
      mocks.filesReturnSurface = "chat"
      mocks.directoryView = "editor"
      mocks.previewTarget = { agentId: "main", artifactId: "artifact-1" }
      render(() => <V2FilesSurface />)
      let finish!: (allowed: boolean) => void
      const release = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () =>
          new Promise<boolean>((resolve) => {
            finish = resolve
          }),
      })
      try {
        await fireEvent.click(
          screen.getByRole("button", { name: "Back to conversation" })
        )
        expect(mocks.returnFromFiles).not.toHaveBeenCalled()
        finish(allowed)
        await waitFor(() =>
          expect(mocks.returnFromFiles).toHaveBeenCalledTimes(allowed ? 1 : 0)
        )
      } finally {
        release()
      }
    }
  )

  it("returns to Tasks after opening a task project in Files at desktop and mobile widths", async () => {
    mocks.filesReturnSurface = "agent-tasks"
    const desktop = render(() => <V2FilesSurface />)

    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    expect(mocks.returnFromFiles).toHaveBeenCalledTimes(1)

    desktop.unmount()
    mocks.isDesktop.mockReturnValue(false)
    render(() => <V2FilesSurface />)

    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    expect(mocks.returnFromFiles).toHaveBeenCalledTimes(2)
  })

  it("keeps the Tasks return available in create and preview views", async () => {
    mocks.filesReturnSurface = "agent-tasks"
    mocks.directoryView = "create"
    const createView = render(() => <V2FilesSurface />)

    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    expect(mocks.returnFromFiles).toHaveBeenCalledTimes(1)

    createView.unmount()
    mocks.directoryView = "editor"
    mocks.previewTarget = { agentId: "main", artifactId: "artifact-1" }
    render(() => <V2FilesSurface />)

    await fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }))
    expect(mocks.returnFromFiles).toHaveBeenCalledTimes(2)
  })

  it("keeps one desktop folder directory beside global navigation", async () => {
    render(() => <V2Shell chatFeed={<V2FilesSurface />} />)
    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    const main = screen.getByRole("main")
    expect(
      within(main).queryByRole("navigation", { name: "File folders" })
    ).toBeNull()
    expect(
      within(sidebar).getByRole("navigation", { name: "File folders" })
    ).toBeVisible()
    expect(
      screen.getAllByRole("navigation", { name: "File folders" })
    ).toHaveLength(1)
    expect(
      within(sidebar).getByRole("link", { name: "Library" })
    ).toHaveAttribute("aria-current", "page")
    expect(
      within(sidebar).queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
    await fireEvent.click(
      within(sidebar).getByRole("button", { name: "Settings" })
    )
    expect(mocks.requestSettings).toHaveBeenCalledTimes(1)
    expect(
      within(main).getByRole("heading", { name: "Library", level: 1 })
    ).toBeInTheDocument()
    expect(screen.getByRole("main")).toBe(main)
  })

  it("leaves Tasks when a different folder is selected", async () => {
    mocks.mainSurface = "agent-tasks"
    render(() => <V2FilesSidebarDirectory />)

    expect(
      screen.getByRole("button", { name: "Open Tasks folder" })
    ).toHaveAttribute("aria-current", "page")

    expect(
      screen.getByRole("button", { name: "Open Docs folder" })
    ).toHaveAttribute("aria-pressed", "false")
    expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1)

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Docs folder" })
    )

    expect(mocks.selectFileCategory).toHaveBeenCalledWith("docs")
    expect(mocks.requestFiles).toHaveBeenCalledTimes(1)
  })

  it.each(["Images", "Memories"])(
    "defers the complete %s folder selection until a dirty editor permits it",
    async (folder) => {
      mocks.setFilesMemoryView("graph")
      mocks.filesReturnSurface = "agent-tasks"
      const beforeLeave = vi
        .fn()
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true)
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave,
      })
      try {
        render(() => <V2FilesSidebarDirectory />)
        // Images is a Library view now; Memories is still a folder.
        const button = screen.getByRole("button", {
          name: folder === "Images" ? "Images" : `Open ${folder} folder`,
        })
        await fireEvent.click(button)
        expect(beforeLeave).toHaveBeenCalledTimes(1)
        expect(mocks.requestFiles).not.toHaveBeenCalled()
        expect(mocks.selectFileCategory).not.toHaveBeenCalled()
        expect(mocks.filesMemoryView()).toBe("graph")
        expect(mocks.filesReturnSurface).toBe("agent-tasks")

        await fireEvent.click(button)
        await waitFor(() =>
          expect(mocks.requestFiles).toHaveBeenCalledExactlyOnceWith({
            view: "list",
            navigation: "browse",
            workspaceId: null,
          })
        )
        expect(beforeLeave).toHaveBeenCalledTimes(2)
        expect(mocks.filesMemoryView()).toBe(
          folder === "Memories" ? "list" : "closed"
        )
        if (folder === "Images") {
          expect(mocks.selectFileCategory).toHaveBeenCalledExactlyOnceWith(
            "images"
          )
        } else {
          expect(mocks.selectFileCategory).not.toHaveBeenCalled()
        }
      } finally {
        unregister()
      }
    }
  )

  it("centers Tasks when the mounted folder browser changes from grid to carousel", async () => {
    mocks.mainSurface = "agent-tasks"
    const [layout, setLayout] = createSignal<"grid" | "carousel">("grid")
    const { container } = render(() => (
      <V2FilesFolderBrowser layout={layout()} tasksSelected />
    ))
    const browser = container.querySelector(".v2-storage-folders")
    expect(screen.getByRole("group", { name: "File folders" })).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Open Tasks folder" })
    ).toHaveAttribute("aria-current", "page")

    setLayout("carousel")

    await waitFor(() => {
      const tasks = screen.getByRole("button", { name: "Open Tasks folder" })
      expect(tasks).toHaveAttribute("data-v2-folder-slot", "0")
      expect(tasks).toHaveAttribute("data-v2-folder-loop-layer", "front")
      expect(tasks).toHaveAttribute("aria-current", "page")
      expect(tasks).toHaveAttribute("aria-pressed", "true")
      expect(tasks).not.toHaveAttribute("tabindex", "-1")
    })
    expect(container.querySelector(".v2-storage-folders")).toBe(browser)
    expect(
      screen.getByRole("region", { name: "Folders carousel" })
    ).toBeVisible()
    expect(screen.queryByRole("group", { name: "File folders" })).toBeNull()
    expect(container.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(
      screen.getByRole("button", { name: "Open Docs folder" })
    ).toHaveAttribute("aria-pressed", "false")
    expect(mocks.requestFiles).not.toHaveBeenCalled()
    expect(mocks.requestAgentTasks).not.toHaveBeenCalled()
  })

  describe.each([
    ["desktop", "grid"],
    ["mobile", "carousel"],
  ] as const)("Tasks folder browser on %s", (_viewport, layout) => {
    const renderTaskFolders = () => {
      mocks.mainSurface = "agent-tasks"
      mocks.setFilesMemoryView("graph")
      return render(() => (
        <V2FilesFolderBrowser layout={layout} tasksSelected />
      ))
    }

    const openFolder = async (name: string) => {
      const folder = screen.getByRole("button", { name: `Open ${name} folder` })
      if (layout === "carousel") {
        const carousel = screen.getByRole("region", {
          name: "Folders carousel",
        })
        for (let step = 0; step < 7; step += 1) {
          if (folder.getAttribute("data-v2-folder-slot") === "0") break
          await fireEvent.keyDown(carousel, { key: "ArrowRight" })
        }
        expect(folder).toHaveAttribute("data-v2-folder-slot", "0")
      }
      await fireEvent.click(folder)
    }

    it("selects Tasks without retaining the previous file or memory selection", () => {
      renderTaskFolders()
      const tasks = screen.getByRole("button", { name: "Open Tasks folder" })
      expect(tasks).toHaveAttribute("aria-current", "page")
      expect(tasks).toHaveAttribute("aria-pressed", "true")
      expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
      expect(document.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1)
      expect(
        screen.getByRole("button", { name: "Open Docs folder" })
      ).toHaveAttribute("aria-pressed", "false")
      expect(
        screen.getByRole("button", { name: "Open Memories folder" })
      ).toHaveAttribute("aria-pressed", "false")
      expect(screen.getByText("Browse your library")).toBeVisible()
      if (layout === "carousel") {
        expect(tasks).toHaveAttribute("data-v2-folder-slot", "0")
        expect(tasks).toHaveAttribute("data-v2-folder-loop-layer", "front")
        expect(tasks).not.toHaveAttribute("tabindex", "-1")
      }
    })

    it.each([
      ["Docs", "docs"],
      ["Images", "images"],
      ["Projects", "projects"],
      ["Recents", "recents"],
    ])("opens %s through Files browsing", async (name, category) => {
      renderTaskFolders()
      await openFolder(name)
      expect(mocks.requestFiles).toHaveBeenCalledExactlyOnceWith({
        view: "list",
        navigation: "browse",
        workspaceId: null,
      })
      expect(mocks.selectFileCategory).toHaveBeenCalledExactlyOnceWith(category)
      expect(mocks.filesMemoryView()).toBe("closed")
      expect(mocks.requestFiles.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.selectFileCategory.mock.invocationCallOrder[0]
      )
    })

    it("opens the memories list after entering Files browsing", async () => {
      renderTaskFolders()
      mocks.requestFiles.mockImplementationOnce(() =>
        mocks.setFilesMemoryView("closed")
      )
      await openFolder("Memories")
      expect(mocks.requestFiles).toHaveBeenCalledExactlyOnceWith({
        view: "list",
        navigation: "browse",
        workspaceId: null,
      })
      expect(mocks.filesMemoryView()).toBe("list")
      expect(mocks.selectFileCategory).not.toHaveBeenCalled()
    })

    it.each(layout === "grid" ? ["New file", "Upload"] : ["Add files"])(
      "enters Files before invoking %s",
      async (name) => {
        renderTaskFolders()
        await fireEvent.click(screen.getByRole("button", { name }))
        const action =
          name === "New file" ? mocks.showFileCreate : mocks.openUploadPicker
        expect(mocks.requestFiles).toHaveBeenCalledExactlyOnceWith({
          view: "list",
          navigation: "browse",
          workspaceId: null,
        })
        expect(action).toHaveBeenCalledOnce()
        expect(mocks.requestFiles.mock.invocationCallOrder[0]).toBeLessThan(
          action.mock.invocationCallOrder[0]
        )
        expect(mocks.selectFileCategory).not.toHaveBeenCalled()
      }
    )
  })

  it("shows folder descriptions on a cold Tasks entry", () => {
    mocks.mainSurface = "agent-tasks"
    mocks.categoryPending = true
    render(() => <V2FilesSidebarDirectory />)
    expect(screen.queryByText("Loading…")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Open Docs folder" })
    ).not.toHaveAttribute("aria-current")
  })

  it.each([
    ["desktop", true],
    ["mobile", false],
  ] as const)(
    "preserves %s library navigation rules while a memory graph is open",
    async (_viewport, isDesktop) => {
      mocks.isDesktop.mockReturnValue(isDesktop)
      // Desktop reaches Memories from the sidebar's folders; a phone from the
      // Library's Folders tab.
      if (!isDesktop) mocks.fileCategory = "folders"
      const view = render(() => <V2Shell chatFeed={<V2FilesSurface />} />)
      const folders = isDesktop
        ? screen.getByRole("navigation", { name: "File folders" })
        : within(screen.getByRole("main")).getByRole("group", {
            name: "File folders",
          })
      const expectMemoryList = () => {
        const heading = screen.getByRole("heading", {
          name: "Memories",
          level: 2,
        })
        expect(heading).toBeVisible()
        expect(
          screen.getAllByRole("heading", { name: "Memories" })
        ).toHaveLength(1)
        const header = heading.closest("header")!
        expect(
          within(header).getByRole("button", { name: "Back to Library" })
        ).toBeVisible()
        if (isDesktop) {
          expect(
            within(header).getByRole("button", { name: "New file" })
          ).toBeVisible()
          expect(
            within(header).getByRole("button", { name: "Upload" })
          ).toBeVisible()
        } else {
          expect(screen.queryByRole("button", { name: "Upload" })).toBeNull()
        }
        expect(screen.getByRole("heading", { name: "Subjects" })).toBeVisible()
        expect(
          screen.getByRole("region", { name: "Memories and subjects" })
        ).toBeInTheDocument()
        expect(
          within(screen.getByRole("main")).queryByRole("heading", {
            name: "Library",
            level: 1,
          })
        ).toBeNull()
      }

      await fireEvent.click(
        within(folders).getByRole("button", { name: "Open Memories folder" })
      )
      expect(mocks.filesMemoryView()).toBe("list")
      expectMemoryList()
      expect(
        screen
          .getByRole("button", { name: "Open Main Memory" })
          .querySelector(
            '[data-v2-icon="knowledge-graph"][data-v2-provided-icon="knowledge-graph-brain-network"]'
          )
      ).toHaveClass("v2-knowledge-graph-icon")
      expect(screen.getByLabelText("Subjects")).toHaveTextContent(
        "Launch planning"
      )
      expect(mocks.openMemories).not.toHaveBeenCalled()

      await fireEvent.click(
        screen.getByRole("button", { name: "Open Main Memory" })
      )
      expect(mocks.selectWorkspace).toHaveBeenCalled()
      expect(mocks.openMemories).not.toHaveBeenCalled()
      expect(
        await screen.findByRole("application", {
          name: "Memory topics overview",
        })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("heading", { name: "Main Memory", level: 2 })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Back to memories list" })
      ).toBeInTheDocument()
      if (isDesktop) {
        expect(
          screen.getByRole("navigation", { name: "File folders" })
        ).toBeVisible()
      }
      expect(screen.queryByRole("button", { name: "Upload" })).toBeNull()
      expect(
        screen.queryByRole("region", { name: "Memories and subjects" })
      ).toBeNull()

      view.unmount()
      render(() => <V2Shell chatFeed={<V2FilesSurface />} />)

      expect(
        await screen.findByRole("application", {
          name: "Memory topics overview",
        })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("heading", { name: "Main Memory", level: 2 })
      ).toBeInTheDocument()

      await fireEvent.click(
        screen.getByRole("button", { name: "Back to memories list" })
      )
      expectMemoryList()
      expect(
        screen.queryByRole("application", { name: "Memory topics overview" })
      ).toBeNull()

      await fireEvent.click(
        screen.getByRole("button", { name: "Back to Library" })
      )
      expect(mocks.filesMemoryView()).toBe("closed")
      expect(
        within(screen.getByRole("main")).getByRole("heading", {
          name: "Library",
          level: 1,
        })
      ).toBeVisible()
    }
  )

  it("keeps the mobile Files workspace selector in the header, not the app drawer", async () => {
    mocks.isDesktop.mockReturnValue(false)

    const { container } = render(() => (
      <V2Shell chatFeed={<V2FilesSurface />} />
    ))

    const header = container.querySelector<HTMLElement>(".v2-shell-header")!
    const workspace = within(header).getByText("Workspace switcher")
    const main = screen.getByRole("main")
    expect(workspace).toBeInTheDocument()
    // A phone gets the same Library as desktop: title, toolbar and tabs, with
    // no folder carousel in the Files surface.
    expect(
      within(main).getByRole("heading", { name: "Library", level: 1 })
    ).toBeVisible()
    expect(
      screen.queryByRole("region", { name: "Folders carousel" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Browse your library")).toBeNull()
    expect(
      within(main).getByRole("tablist", { name: "Library sections" })
    ).toBeVisible()
    expect(within(main).getByRole("button", { name: "New" })).toBeVisible()
    expect(screen.queryByText("DittoStorage")).not.toBeInTheDocument()
    const filterButton = screen.getByRole("button", {
      name: "Filter and sort files. Type: Any type. Agent: All agents. Source: All files. Sort: Date",
    })
    expect(
      filterButton.querySelector('[data-v2-icon="file-filter"]')
    ).toBeInTheDocument()
    expect(filterButton.querySelector("span")).toBeNull()
    await fireEvent.click(filterButton)
    const typeFilter = screen.getByRole("region", { name: "File type" })
    expect(
      within(typeFilter)
        .getAllByRole("button")
        .map((button) => button.textContent)
    ).toEqual(["Images", "Documents", "Spreadsheets", "Presentations", "PDFs"])
    const sourceFilter = screen.getByRole("region", { name: "Source" })
    expect(
      within(sourceFilter).getByRole("button", { name: "Uploaded" })
    ).toHaveAttribute("aria-pressed", "false")
    // Google Drive is offered only by a backend with the Library API.
    expect(
      within(sourceFilter).queryByRole("button", { name: "Google Drive" })
    ).toBeNull()
    expect(screen.getByRole("radio", { name: "Date" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    await fireEvent.click(filterButton)

    const profileTrigger = screen.getByRole("button", {
      name: "Open app menu",
    })
    expect(profileTrigger).toHaveAttribute("aria-haspopup", "dialog")
    await fireEvent.click(profileTrigger)

    const drawer = await screen.findByRole("dialog", { name: "App menu" })
    const drawerQueries = within(drawer)
    expect(
      drawerQueries.getByRole("link", { name: "Chats" })
    ).toBeInTheDocument()
    expect(
      drawerQueries.getByRole("button", { name: "Settings" })
    ).toBeInTheDocument()
    expect(drawerQueries.queryByText("Workspace switcher")).toBeNull()
    expect(drawerQueries.queryByRole("region", { name: "Spaces" })).toBeNull()
    expect(header).toContainElement(workspace)
    expect(
      drawerQueries.queryByRole("region", { name: "Settings sections" })
    ).toBeNull()
    expect(drawerQueries.queryByRole("button", { name: "Profile" })).toBeNull()
    expect(drawerQueries.queryByRole("button", { name: "Log out" })).toBeNull()
    await fireEvent.click(
      drawerQueries.getByRole("button", { name: "Close app menu" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "App menu" })).toBeNull()
    )
    expect(within(header).getByText("Workspace switcher")).toBe(workspace)
    expect(screen.getByRole("main")).toBe(main)
    expect(filterButton).toBeInTheDocument()
    await fireEvent.click(filterButton)
    expect(screen.getByRole("region", { name: "Source" })).toBeVisible()
  })

  // The circular folder carousel now lives above Tasks on phones; the Files
  // surface itself is the Library. Its gestures are exercised directly.
  it("tracks a mobile folder swipe continuously without scrolling its stage", async () => {
    mocks.isDesktop.mockReturnValue(false)

    const { container } = render(() => (
      <V2FilesFolderBrowser layout="carousel" />
    ))
    const rail = screen.getByRole("region", { name: "Folders carousel" })
    expect(container.querySelectorAll("[data-v2-folder-index]")).toHaveLength(7)
    expect(rail.scrollLeft).toBe(0)
    expect(
      container.querySelector('[data-v2-folder-index="4"]')
    ).toHaveAttribute("data-v2-folder-loop-layer", "front")
    expect(
      container.querySelector('[data-v2-folder-index="4"]')
    ).toHaveAttribute("data-v2-folder-slot", "0")

    await fireEvent.pointerDown(rail, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 320,
      clientY: 100,
    })
    await fireEvent.pointerMove(rail, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 260,
      clientY: 102,
    })

    const trackedPosition = Number(rail.dataset.v2CarouselPosition)
    expect(trackedPosition).toBeGreaterThan(4)
    expect(trackedPosition).toBeLessThan(5)
    expect(rail.scrollLeft).toBe(0)

    await fireEvent.pointerMove(rail, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 192,
      clientY: 103,
    })
    expect(
      container.querySelector('[data-v2-folder-index="5"]')
    ).toHaveAttribute("data-v2-folder-slot", "0")

    await fireEvent.pointerUp(rail, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 192,
      clientY: 103,
    })

    await fireEvent.keyDown(rail, { key: "ArrowLeft" })
    expect(
      container.querySelector('[data-v2-folder-index="4"]')
    ).toHaveAttribute("data-v2-folder-slot", "0")
    expect(rail.scrollLeft).toBe(0)
  })

  it("opens a folder without rotating when a tap has minor pointer drift", async () => {
    mocks.isDesktop.mockReturnValue(false)

    const { container } = render(() => (
      <V2FilesFolderBrowser layout="carousel" />
    ))
    const rail = screen.getByRole("region", { name: "Folders carousel" })
    const imagesFolder = screen.getByRole("button", {
      name: "Open Images folder",
    })
    const capturePointer = vi.fn()
    Object.defineProperty(rail, "setPointerCapture", {
      configurable: true,
      value: capturePointer,
    })
    const slots = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>("[data-v2-folder-index]")
      ).map((folder) => folder.dataset.v2FolderSlot)

    expect(slots()).toEqual(["3", "-3", "-2", "-1", "0", "1", "2"])
    expect(rail).toHaveAttribute("data-v2-carousel-position", "4.0000")

    await fireEvent.pointerDown(imagesFolder, {
      pointerId: 2,
      pointerType: "touch",
      isPrimary: true,
      clientX: 300,
      clientY: 100,
    })
    expect(capturePointer).not.toHaveBeenCalled()
    await fireEvent.pointerMove(imagesFolder, {
      pointerId: 2,
      pointerType: "touch",
      isPrimary: true,
      clientX: 278,
      clientY: 101,
    })

    expect(capturePointer).not.toHaveBeenCalled()
    expect(rail).toHaveAttribute("data-v2-carousel-position", "4.0000")

    await fireEvent.pointerUp(imagesFolder, {
      pointerId: 2,
      pointerType: "touch",
      isPrimary: true,
      clientX: 278,
      clientY: 101,
    })
    await fireEvent.click(imagesFolder)

    expect(mocks.selectFileCategory).toHaveBeenCalledWith("images")
    expect(slots()).toEqual(["3", "-3", "-2", "-1", "0", "1", "2"])
    expect(rail).toHaveAttribute("data-v2-carousel-position", "4.0000")
    expect(rail.scrollLeft).toBe(0)
  })

  it("opens a folder on the first click immediately after a swipe", async () => {
    mocks.isDesktop.mockReturnValue(false)

    render(() => <V2FilesFolderBrowser layout="carousel" />)
    const rail = screen.getByRole("region", { name: "Folders carousel" })
    const audioFolder = screen.getByRole("button", {
      name: "Open Audio folder",
    })

    await fireEvent.pointerDown(rail, {
      pointerId: 3,
      pointerType: "touch",
      isPrimary: true,
      clientX: 320,
      clientY: 100,
    })
    await fireEvent.pointerMove(rail, {
      pointerId: 3,
      pointerType: "touch",
      isPrimary: true,
      clientX: 192,
      clientY: 102,
    })
    await fireEvent.pointerUp(rail, {
      pointerId: 3,
      pointerType: "touch",
      isPrimary: true,
      clientX: 192,
      clientY: 102,
    })

    await fireEvent.pointerDown(audioFolder, {
      pointerId: 4,
      pointerType: "touch",
      isPrimary: true,
      clientX: 220,
      clientY: 100,
    })
    await fireEvent.pointerUp(audioFolder, {
      pointerId: 4,
      pointerType: "touch",
      isPrimary: true,
      clientX: 220,
      clientY: 100,
    })
    await fireEvent.click(audioFolder)

    expect(mocks.selectFileCategory).toHaveBeenCalledWith("audio")
  })

  it("keeps swipe momentum when the browser cancels the pointer", async () => {
    mocks.isDesktop.mockReturnValue(false)

    const { container } = render(() => (
      <V2FilesFolderBrowser layout="carousel" />
    ))
    const rail = screen.getByRole("region", { name: "Folders carousel" })

    expect(
      container.querySelector('[data-v2-folder-index="4"]')
    ).toHaveAttribute("data-v2-folder-slot", "0")

    await fireEvent.pointerDown(rail, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 320,
      clientY: 100,
    })
    await fireEvent.pointerMove(rail, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 192,
      clientY: 104,
    })
    await fireEvent.pointerCancel(rail, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 192,
      clientY: 104,
    })

    expect(
      container.querySelector('[data-v2-folder-index="5"]')
    ).toHaveAttribute("data-v2-folder-slot", "0")
    expect(rail).toHaveAttribute("data-v2-carousel-moving", "true")
    expect(rail.scrollLeft).toBe(0)
  })

  it("starts a routed Projects folder in the center", () => {
    mocks.isDesktop.mockReturnValue(false)
    mocks.fileCategory = "projects"
    render(() => <V2FilesFolderBrowser layout="carousel" />)
    expect(
      screen.getByRole("button", { name: "Open Projects folder" })
    ).toHaveAttribute("data-v2-folder-slot", "0")
    expect(mocks.selectFileCategory).not.toHaveBeenCalled()
  })

  it("makes every mobile folder reachable by arrow keys without navigating until clicked", async () => {
    mocks.isDesktop.mockReturnValue(false)
    render(() => <V2FilesFolderBrowser layout="carousel" />)
    const rail = screen.getByRole("region", { name: "Folders carousel" })
    const reached = new Set<string>()
    for (let index = 0; index < 7; index++) {
      const center = rail.querySelector<HTMLElement>(
        '[data-v2-folder-slot="0"]'
      )!
      reached.add(center.getAttribute("data-v2-folder-id")!)
      expect(center).not.toHaveAttribute("tabindex", "-1")
      await fireEvent.keyDown(rail, { key: "ArrowRight" })
    }
    expect(reached.size).toBe(7)
    expect(mocks.selectFileCategory).not.toHaveBeenCalled()
    await fireEvent.keyDown(rail, { key: "ArrowRight" })
    await fireEvent.keyDown(rail, { key: "ArrowRight" })
    const tasks = screen.getByRole("button", { name: "Open Tasks folder" })
    expect(tasks).toHaveAttribute("data-v2-folder-slot", "0")
    await fireEvent.click(tasks)
    expect(mocks.requestAgentTasks).toHaveBeenCalledTimes(1)
  })

  it("does not repeat the workspace selector on the desktop chat canvas", () => {
    render(() => <V2HomeSurface />)

    expect(screen.queryByText("Workspace switcher")).not.toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "What can I help with?" })
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Start with the work, not setup")
    ).not.toBeInTheDocument()
  })

  it("lets the mobile shell own the workspace selector above Chats", () => {
    mocks.isDesktop.mockReturnValue(false)

    render(() => <V2HomeSurface />)

    expect(screen.queryByText("Workspace switcher")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Dittos and chats" })
    ).not.toBeInTheDocument()
    expect(mocks.requestNewChat).toHaveBeenCalledOnce()
  })
})
