import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2FilesSurface, { V2FilesSidebarDirectory } from "./V2FilesSurface"
import V2FriendsSurface from "./V2FriendsSurface"
import V2HomeSurface from "./V2HomeSurface"
import V2Shell from "./V2Shell"

const mocks = vi.hoisted(() => ({
  categoryPending: false,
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
  openFileArtifact: vi.fn(),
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
    setActiveThreadId: mocks.setActiveThreadId,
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
    friendsView: () => "contacts",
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
  V2SubjectDirectory: () => (
    <div aria-label="Subjects">
      <button type="button">Launch planning</button>
    </div>
  ),
}))

vi.mock("@/components/memories/MemoryMapView", () => ({
  default: () => <div role="application" aria-label="Knowledge graph viewer" />,
}))

vi.mock("./V2FilePreview", () => ({
  default: () => <div>File preview</div>,
}))

vi.mock("./V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    hasMoreFiles: () => false,
    loadingMoreFiles: () => false,
    loadMoreFiles: () => {},
    view: () => mocks.directoryView,
    previewTarget: () => mocks.previewTarget,
    category: () => "docs",
    selectedArtifact: () => null,
    query: () => "",
    setQuery: mocks.setFileQuery,
    artifacts: () => mocks.fileArtifacts,
    folderArtifacts: () => [],
    projects: () => [],
    categoryLabel: () => "Docs",
    categoryPending: () => mocks.categoryPending,
    categoryError: () => false,
    categoryEmpty: () => mocks.fileArtifacts.length === 0,
    filterDraining: () => false,
    openingProject: () => null,
    projectError: () => "",
    // Unconfigured BYOK DittoStorage now reports nothing at all.
    storageDetail: () => "",
    storageStatus: () => "",
    sourceFilter: () => "all",
    agentFilter: () => null,
    sort: () => "date",
    sourceFilterLabel: () => "",
    agentFilterLabel: () => "All agents",
    agentOptions: () => [
      { id: "main", label: "Main Agent", agentIds: ["main"] },
    ],
    agentDisplayName: () => "Main Agent",
    createPending: () => false,
    showList: vi.fn(),
    showCreate: vi.fn(),
    selectCategory: mocks.selectFileCategory,
    selectSourceFilter: vi.fn(),
    selectAgentFilter: vi.fn(),
    selectSort: vi.fn(),
    recentAccessedAt: () => 0,
    openArtifact: mocks.openFileArtifact,
    openProject: vi.fn(),
    createDocument: vi.fn(),
    openUploadPicker: vi.fn(),
  }),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    focusMainInput: mocks.focusMainInput,
    setMessage: mocks.setMessage,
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
    mocks.categoryPending = false
    vi.useRealTimers()
    mocks.searchQuery = ""
    mocks.searchFilter = "all"
    mocks.setFilesMemoryView("closed")
    mocks.fileArtifacts = []
    mocks.searchArtifacts = []
    mocks.filesReturnSurface = "new-chat"
    mocks.directoryView = "list"
    mocks.previewTarget = null
    mocks.mainSurface = "files"
    mocks.isDesktop.mockReturnValue(true)
    vi.clearAllMocks()
  })

  it("keeps the Friends directory out of the desktop main pane", () => {
    render(() => <V2FriendsSurface />)

    expect(
      screen.getByRole("heading", { name: "Friend details" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Choose a friend" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Select someone in the sidebar/)
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search friends" })
    ).not.toBeInTheDocument()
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
    const sidebarQueries = within(sidebar)
    const main = screen.getByRole("main")

    expect(
      screen.getByRole("heading", { name: "Docs", level: 1 })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Files" })
    ).not.toBeInTheDocument()
    expect(
      within(screen.getByRole("main")).getAllByRole("button", {
        name: "Create",
      })
    ).toHaveLength(1)
    expect(
      sidebarQueries.getByRole("navigation", { name: "File folders" })
    ).toBeInTheDocument()
    expect(
      sidebarQueries.getByRole("button", { name: "Open Images folder" })
    ).toBeInTheDocument()
    expect(
      sidebarQueries.getByRole("button", { name: "Open Recents folder" })
    ).toBeInTheDocument()
    const memoriesFolder = sidebarQueries.getByRole("button", {
      name: "Open Memories folder",
    })
    expect(memoriesFolder).toBeInTheDocument()
    expect(
      memoriesFolder.querySelector(
        '[data-v2-icon="memory-folder"][data-v2-provided-icon="memory-folder-brain"]'
      )
    ).toBeInTheDocument()
    const docsFolder = sidebarQueries.getByRole("button", {
      name: "Open Docs folder",
    })
    expect(docsFolder).toHaveAttribute("aria-pressed", "true")
    expect(docsFolder).toHaveAttribute("aria-current", "page")
    expect(
      docsFolder.querySelector(
        '[data-v2-icon="docs-folder"][data-v2-provided-icon="docs-folder-documents"]'
      )
    ).toBeInTheDocument()
    const projectsFolder = sidebarQueries.getByRole("button", {
      name: "Open Projects folder",
    })
    expect(
      projectsFolder.querySelector(
        '[data-v2-icon="projects-folder"][data-v2-provided-icon="projects-folder-briefcase"]'
      )
    ).toBeInTheDocument()
    expect(
      sidebarQueries.getByRole("button", { name: "Open Memories folder" })
    ).not.toHaveAttribute("aria-current")
    expect(
      within(main).queryByRole("button", { name: "Open Images folder" })
    ).toBeNull()
    expect(
      screen.queryByRole("region", { name: "Folders carousel" })
    ).not.toBeInTheDocument()
    expect(within(main).queryByRole("heading", { name: "Folders" })).toBeNull()
    expect(
      sidebarQueries.getAllByRole("button", { name: /Open .+ folder/ })
    ).toHaveLength(7)
    const fileButton = within(main).getByRole("button", {
      name: "Open Project brief",
    })
    expect(fileButton).toBeInTheDocument()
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
      name: "Search files",
    })
    await fireEvent.input(fileSearch, { target: { value: "brief" } })
    expect(mocks.setFileQuery).toHaveBeenCalledWith("brief")
    expect(
      sidebarQueries.queryByRole("searchbox", { name: "Search files" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText("Select a folder to change the files shown above.")
    ).not.toBeInTheDocument()
    expect(
      document.querySelector(".v2-storage-overview-status")
    ).not.toBeInTheDocument()
    expect(
      within(main).queryByRole("navigation", { name: "File categories" })
    ).not.toBeInTheDocument()
    // DittoStorage is BYOK; an unconfigured provider says nothing at all now,
    // so the connection row is absent rather than reading "Not connected".
    expect(within(main).queryByText("DittoStorage")).not.toBeInTheDocument()
  })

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

  it("keeps Files navigation in the desktop context pane", async () => {
    render(() => <V2Shell chatFeed={<V2FilesSurface />} />)

    const sidebar = screen.getByRole("complementary", {
      name: "Ditto navigation",
    })
    const sidebarQueries = within(sidebar)
    const main = screen.getByRole("main")

    const contextPane = sidebarQueries.getByRole("region", {
      name: "Folders navigation",
    })
    expect(
      contextPane.querySelector(".v2-desktop-context-header strong")
    ).toHaveTextContent("Folders")
    expect(
      within(contextPane).getByText("Browse by folder")
    ).toBeInTheDocument()
    expect(
      sidebarQueries.getByRole("navigation", { name: "File folders" })
    ).toBeInTheDocument()
    expect(
      sidebarQueries.queryByRole("region", { name: "Settings sections" })
    ).toBeNull()

    await fireEvent.click(
      sidebarQueries.getByRole("button", { name: "Settings" })
    )

    expect(mocks.requestSettings).toHaveBeenCalledTimes(1)
    expect(
      within(screen.getByRole("main")).getByRole("heading", {
        name: "Docs",
        level: 1,
      })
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

  it("shows folder descriptions on a cold Tasks entry", () => {
    mocks.mainSurface = "agent-tasks"
    mocks.categoryPending = true
    render(() => <V2FilesSidebarDirectory />)
    expect(screen.queryByText("Loading…")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Open Docs folder" })
    ).not.toHaveAttribute("aria-current")
  })

  it("renders graphs above subjects in the Files tray", async () => {
    const view = render(() => <V2Shell chatFeed={<V2FilesSurface />} />)

    const folders = screen.getByRole("navigation", { name: "File folders" })
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Memories folder" })
    )

    expect(
      screen.getByRole("heading", { name: "Memories", level: 1 })
    ).toBeInTheDocument()
    expect(folders).toBeInTheDocument()
    expect(
      screen.getByRole("region", { name: "Knowledge graphs and subjects" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Your Graph" })
    ).toBeInTheDocument()
    expect(
      screen
        .getByRole("button", { name: "Open Your Graph" })
        .querySelector(
          '[data-v2-icon="knowledge-graph"][data-v2-provided-icon="knowledge-graph-brain-network"]'
        )
    ).toHaveClass("v2-knowledge-graph-icon")
    expect(screen.getByLabelText("Subjects")).toHaveTextContent(
      "Launch planning"
    )
    expect(mocks.openMemories).not.toHaveBeenCalled()

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Your Graph" })
    )
    expect(mocks.selectWorkspace).toHaveBeenCalled()
    expect(mocks.openMemories).not.toHaveBeenCalled()
    expect(
      await screen.findByRole("application", {
        name: "Knowledge graph viewer",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Your Graph", level: 1 })
    ).toBeInTheDocument()
    expect(folders).toBeInTheDocument()

    view.unmount()
    render(() => <V2Shell chatFeed={<V2FilesSurface />} />)

    expect(
      await screen.findByRole("application", {
        name: "Knowledge graph viewer",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Your Graph", level: 1 })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("navigation", { name: "File folders" })
    ).toBeInTheDocument()
  })

  it("keeps the mobile Files workspace selector in the header, not the app drawer", async () => {
    mocks.isDesktop.mockReturnValue(false)

    const { container } = render(() => (
      <V2Shell chatFeed={<V2FilesSurface />} />
    ))

    const header = container.querySelector<HTMLElement>(".v2-shell-header")!
    const workspace = within(header).getByText("Workspace switcher")
    const main = screen.getByRole("main")
    expect(workspace).toBeInTheDocument()
    expect(screen.queryByText("DittoStorage")).not.toBeInTheDocument()
    const filterButton = screen.getByRole("button", {
      name: "Filter and sort files. Agent: All agents. Source: All files. Sort: Date",
    })
    expect(
      screen
        .getByRole("button", { name: "Add file" })
        .querySelector('[data-v2-icon="doc-plus"]')
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "Files or Memories" })
    ).not.toBeInTheDocument()
    expect(filterButton).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Images folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Memories folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Docs folder" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(
      screen.getByRole("region", { name: "Folders carousel" })
    ).toHaveAttribute("aria-roledescription", "carousel")
    expect(screen.queryByText("Swipe to browse")).not.toBeInTheDocument()
    expect(container.querySelectorAll("[data-v2-folder-index]")).toHaveLength(7)
    expect(
      screen
        .getAllByRole("button", { name: /Open .+ folder/ })
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual([
      "Open Recents folder",
      "Open Memories folder",
      "Open Images folder",
      "Open Audio folder",
      "Open Docs folder",
      "Open Projects folder",
      "Open Tasks folder",
    ])
    const filesHeading = screen.getByRole("heading", { name: "Docs" })
    expect(filesHeading.closest(".v2-storage-files-tray")).toBeInTheDocument()
    expect(filesHeading.parentElement?.querySelector("small")).toBeNull()
    expect(screen.queryByText("All files")).not.toBeInTheDocument()
    expect(
      filterButton.querySelector('[data-v2-icon="file-filter"]')
    ).toBeInTheDocument()
    expect(filterButton.querySelector("span")).toBeNull()
    await fireEvent.click(filterButton)
    const sourceFilter = screen.getByRole("region", { name: "Source" })
    expect(within(sourceFilter).getByText("All files")).toBeInTheDocument()
    expect(
      within(sourceFilter).getByRole("button", { name: "All files" })
    ).toHaveAttribute("aria-pressed", "true")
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
      drawerQueries.getByRole("region", { name: "Chats" })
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

  it("tracks a mobile folder swipe continuously without scrolling its stage", async () => {
    mocks.isDesktop.mockReturnValue(false)

    const { container } = render(() => (
      <V2Shell chatFeed={<V2FilesSurface />} />
    ))
    const rail = screen.getByRole("region", { name: "Folders carousel" })
    expect(container.querySelectorAll("[data-v2-folder-index]")).toHaveLength(7)
    expect(rail.scrollLeft).toBe(0)
    expect(
      container.querySelector('[data-v2-folder-index="1"]')
    ).toHaveAttribute("data-v2-folder-loop-layer", "front")
    expect(
      container.querySelector('[data-v2-folder-index="1"]')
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
    expect(trackedPosition).toBeGreaterThan(1)
    expect(trackedPosition).toBeLessThan(2)
    expect(rail.scrollLeft).toBe(0)

    await fireEvent.pointerMove(rail, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      clientX: 192,
      clientY: 103,
    })
    expect(
      container.querySelector('[data-v2-folder-index="2"]')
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
      container.querySelector('[data-v2-folder-index="1"]')
    ).toHaveAttribute("data-v2-folder-slot", "0")
    expect(rail.scrollLeft).toBe(0)
  })

  it("opens a folder without rotating when a tap has minor pointer drift", async () => {
    mocks.isDesktop.mockReturnValue(false)

    const { container } = render(() => (
      <V2Shell chatFeed={<V2FilesSurface />} />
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

    expect(slots()).toEqual(["-1", "0", "1", "2", "3", "-3", "-2"])
    expect(rail).toHaveAttribute("data-v2-carousel-position", "1.0000")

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
    expect(rail).toHaveAttribute("data-v2-carousel-position", "1.0000")

    await fireEvent.pointerUp(imagesFolder, {
      pointerId: 2,
      pointerType: "touch",
      isPrimary: true,
      clientX: 278,
      clientY: 101,
    })
    await fireEvent.click(imagesFolder)

    expect(mocks.selectFileCategory).toHaveBeenCalledWith("images")
    expect(slots()).toEqual(["-1", "0", "1", "2", "3", "-3", "-2"])
    expect(rail).toHaveAttribute("data-v2-carousel-position", "1.0000")
    expect(rail.scrollLeft).toBe(0)
  })

  it("opens a folder on the first click immediately after a swipe", async () => {
    mocks.isDesktop.mockReturnValue(false)

    render(() => <V2Shell chatFeed={<V2FilesSurface />} />)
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
      <V2Shell chatFeed={<V2FilesSurface />} />
    ))
    const rail = screen.getByRole("region", { name: "Folders carousel" })

    expect(
      container.querySelector('[data-v2-folder-index="1"]')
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
      container.querySelector('[data-v2-folder-index="2"]')
    ).toHaveAttribute("data-v2-folder-slot", "0")
    expect(rail).toHaveAttribute("data-v2-carousel-moving", "true")
    expect(rail.scrollLeft).toBe(0)
  })

  it("does not repeat the workspace selector on the desktop chat canvas", () => {
    render(() => <V2HomeSurface />)

    expect(screen.queryByText("Workspace switcher")).not.toBeInTheDocument()
    expect(screen.getByText("Start with what you need")).toBeInTheDocument()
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
