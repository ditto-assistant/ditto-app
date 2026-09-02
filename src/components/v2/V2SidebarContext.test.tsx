import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2SidebarContext, { V2SettingsSidebarContext } from "./V2SidebarContext"

const mocks = vi.hoisted(() => ({
  surface: "friends",
  onNavigate: vi.fn(),
  requestFiles: vi.fn(),
  requestMemories: vi.fn(),
  requestFriends: vi.fn(),
  requestSearch: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  settingsTab: "storage",
  settingsTabAccessor: undefined as (() => string) | undefined,
  memoriesTab: "map",
  subjectsFilter: "all",
  setSubjectsFilter: vi.fn(),
  showFriendsView: vi.fn(),
  showFileArtifact: vi.fn(),
  showFilesCreate: vi.fn(),
  showFilesList: vi.fn(),
  selectFilesCategory: vi.fn(),
  selectFilesSource: vi.fn(),
  fileCategory: "docs",
  fileSource: "all",
  fileSort: "date",
  selectInlineSettingsTab: vi.fn(),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openFiles: mocks.requestFiles,
    openMemories: mocks.requestMemories,
    friendsView: () => "contacts",
    searchQuery: () => "",
    searchFilter: () => "all",
    searchFocusRequest: () => 0,
    setSearchQuery: vi.fn(),
    setSearchFilter: vi.fn(),
    openFriends: (view?: string) => {
      if (view) mocks.showFriendsView(view)
      mocks.requestFriends()
    },
    openSearch: mocks.requestSearch,
    openSettings: (tab?: string) => {
      if (tab) mocks.setSettingsSurfaceTab(tab)
      mocks.requestSettings()
    },
  }),
}))

vi.mock("@/api/friends", () => ({
  friendDisplayName: (person: { displayName?: string }) =>
    person.displayName || "Ditto user",
  friendshipCounterpart: (friendship: { person: unknown }) => friendship.person,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.surface,
  memoriesTab: () => mocks.memoriesTab,
  setSubjectsFilter: mocks.setSubjectsFilter,
  settingsSurfaceTab: () => mocks.settingsTabAccessor?.() ?? mocks.settingsTab,
  subjectsFilter: () => mocks.subjectsFilter,
}))

vi.mock("@/hooks/useAtlasStatus", () => ({
  useAtlasStatus: () => ({
    pendingCount: () => 4,
  }),
}))

vi.mock("@/components/SubjectSurface", () => ({
  V2SubjectDirectory: () => (
    <div aria-label="Memory subjects">
      <button type="button" aria-label="View memory subject: Project planning">
        Project planning
      </button>
    </div>
  ),
}))

vi.mock("@/components/memories/AtlasPipeline", () => ({
  default: () => <div role="status">Atlas synced</div>,
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({
    data: {
      features: {
        apps: true,
        companies: true,
        dedicated_graphs: true,
      },
    },
    isLoading: false,
    isPending: false,
  }),
  // The Search rail gates on gen_ui through this. Without the export the mock
  // throws on render, before any assertion in this file gets to run.
  useFeature: (key: string) => () => key === "gen_ui",
}))

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => ({
    data: [
      {
        id: 1,
        person: { displayName: "Avery Lee", username: "avery" },
      },
    ],
    isError: false,
    isLoading: false,
    isPending: false,
  }),
  useFriendRequests: () => ({
    data: [{ id: 2, person: { displayName: "Jordan" } }],
    isError: false,
    isLoading: false,
    isPending: false,
  }),
}))

const artifact = {
  id: "artifact-1",
  agentId: "main",
  title: "Project brief",
  path: "Project brief.md",
  artifactType: "document",
  fileType: "md",
}

vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  useAgentArtifactsInfinite: () => ({
    data: { pages: [{ items: [artifact] }] },
    isError: false,
    isLoading: false,
    isPending: false,
  }),
  useAgentProjects: () => ({
    data: [],
    isError: false,
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useHippiusStorage", () => ({
  useHippiusStorage: () => ({
    data: { configured: false, enabled: false },
    isError: false,
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [] }),
}))

vi.mock("./V2FriendsSurface", () => ({
  V2FriendsSidebarDirectory: () => <div>Full friends directory</div>,
}))

vi.mock("./V2FilesSurface", () => ({
  V2FilesSidebarDirectory: () => (
    <nav aria-label="File folders">Files folders</nav>
  ),
}))

vi.mock("./v2FilesState", () => ({
  V2_FILE_CATEGORIES: [
    { id: "docs", label: "Docs" },
    { id: "projects", label: "Projects" },
    { id: "images", label: "Images" },
    { id: "audio", label: "Audio" },
  ],
  V2_FILE_SOURCE_FILTERS: [
    { id: "generated", label: "Generated" },
    { id: "shared-with-ditto", label: "Shared with Ditto" },
    { id: "shared-with-me", label: "Shared with me" },
  ],
  V2_FILE_SORT_OPTIONS: [
    { id: "name", label: "A–Z" },
    { id: "date", label: "Date" },
    { id: "size", label: "Size" },
  ],
  loadV2ProjectEntrypoint: vi.fn(),
  v2ArtifactFiltersForCategory: () => ({ compact: true }),
  v2ArtifactMatchesCategory: () => true,
}))

vi.mock("./V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    view: () => "list",
    category: () => mocks.fileCategory,
    sourceFilter: () => mocks.fileSource,
    agentFilter: () => null,
    sort: () => mocks.fileSort,
    sourceFilterLabel: () =>
      ({
        generated: "Generated",
        "shared-with-ditto": "Shared with Ditto",
        "shared-with-me": "Shared with me",
      })[mocks.fileSource] ?? "",
    agentFilterLabel: () => "All agents",
    agentOptions: () => [{ id: "main", label: "Main Agent" }],
    selectedArtifact: () => null,
    query: () => "",
    setQuery: vi.fn(),
    artifacts: () => [artifact],
    projects: () => [],
    categoryLabel: () => "Docs",
    categoryPending: () => false,
    categoryError: () => false,
    categoryEmpty: () => false,
    openingProject: () => null,
    projectError: () => "",
    storageDetail: () => "Not connected",
    storageStatus: () => "DittoStorage not connected",
    createPending: () => false,
    showList: mocks.showFilesList,
    showCreate: mocks.showFilesCreate,
    selectCategory: (category: string) => {
      mocks.fileCategory = category
      mocks.selectFilesCategory(category)
    },
    selectSourceFilter: (source: string) => {
      mocks.fileSource = source
      mocks.selectFilesSource(source)
    },
    selectAgentFilter: vi.fn(),
    selectSort: (sort: string) => {
      mocks.fileSort = sort
    },
    openArtifact: mocks.showFileArtifact,
    openProject: vi.fn(),
    createDocument: vi.fn(),
    openUploadPicker: vi.fn(),
  }),
}))

vi.mock("./V2ThreadList", () => ({
  default: () => <div>Chats context</div>,
}))

vi.mock("./V2SearchHistorySidebar", () => ({
  default: () => <div>Search history rail</div>,
}))

vi.mock("@/components/agent-tasks/AgentTasksSidebarRail", () => ({
  AgentTasksSidebarRail: () => <div>Tasks rail</div>,
}))

describe("V2SidebarContext", () => {
  afterEach(() => {
    mocks.surface = "friends"
    mocks.settingsTab = "storage"
    mocks.settingsTabAccessor = undefined
    mocks.memoriesTab = "map"
    mocks.subjectsFilter = "all"
    mocks.fileCategory = "docs"
    mocks.fileSource = "all"
    mocks.fileSort = "date"
    vi.clearAllMocks()
  })

  it.each(["search", "memories"])(
    "does not duplicate the %s browser surface in a sidebar",
    (surface) => {
      mocks.surface = surface

      render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

      expect(screen.queryByRole("region", { name: /sidebar/i })).toBeNull()
      expect(screen.queryByText("Chats context")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("searchbox", { name: "Search Ditto" })
      ).not.toBeInTheDocument()
    }
  )

  // The Search rail is not empty any more: it lists prior searches. That is a
  // history list, not a second copy of the result browser the test above
  // guards against, so both properties hold at once.
  it("puts the search history rail on Search only", () => {
    mocks.surface = "search"
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)
    expect(screen.getByText("Search history rail")).toBeInTheDocument()

    cleanup()
    mocks.surface = "memories"
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)
    expect(screen.queryByText("Search history rail")).not.toBeInTheDocument()
  })

  it("puts the agent-tasks rail in the desktop sidebar only", () => {
    mocks.surface = "agent-tasks"

    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)
    expect(screen.getByText("Tasks rail")).toBeInTheDocument()
    expect(screen.queryByText("Chats context")).not.toBeInTheDocument()

    cleanup()
    render(() => <V2SidebarContext onNavigate={mocks.onNavigate} />)
    expect(screen.queryByText("Tasks rail")).not.toBeInTheDocument()
  })

  it("puts the Files folder directory in the desktop sidebar", () => {
    mocks.surface = "files"

    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("navigation", { name: "File folders" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Chats context")).not.toBeInTheDocument()
  })

  it("puts the complete Friends directory in the desktop sidebar", () => {
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("region", { name: "Friends sidebar" })
    ).toBeInTheDocument()
    expect(screen.getByText("Full friends directory")).toBeInTheDocument()
    expect(screen.queryByText("Avery Lee")).not.toBeInTheDocument()
  })

  it("gives Settings a navigable sidebar instead of an empty dead end", async () => {
    mocks.surface = "settings"
    render(() => <V2SidebarContext onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Chats context")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Storage" })).toHaveAttribute(
      "aria-current",
      "page"
    )

    await fireEvent.click(screen.getByRole("button", { name: /^Account/ }))
    await fireEvent.click(screen.getByRole("button", { name: "Interface" }))

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("preferences")
    expect(mocks.requestSettings).toHaveBeenCalledOnce()
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
  })

  it("keeps workspace context stable when restoring the active settings row", async () => {
    const scrollIntoView = vi.fn()
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    })
    mocks.surface = "settings"

    render(() => <V2SidebarContext onNavigate={mocks.onNavigate} />)
    await Promise.resolve()

    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" })
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: originalScrollIntoView,
    })
  })

  it("progressively discloses settings groups without changing the main surface", async () => {
    mocks.surface = "new-chat"
    render(() => (
      <V2SettingsSidebarContext
        onSelectTab={mocks.selectInlineSettingsTab}
        showActiveState={false}
      />
    ))

    expect(screen.getByRole("button", { name: "Storage" })).not.toHaveAttribute(
      "aria-current"
    )
    expect(screen.getByRole("button", { name: "Apps" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Memory" })).toBeNull()

    await fireEvent.click(
      screen.getByRole("button", { name: /^Organizations/ })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Memory" }))

    expect(mocks.selectInlineSettingsTab).toHaveBeenCalledWith("memory")
    expect(mocks.requestSettings).not.toHaveBeenCalled()
    expect(mocks.onNavigate).not.toHaveBeenCalled()
    expect(mocks.surface).toBe("new-chat")
  })

  it("lets every Settings drawer open and close independently", async () => {
    mocks.settingsTab = "apps"
    render(() => <V2SettingsSidebarContext />)

    const connections = screen.getByRole("button", { name: "Connections" })
    const organizations = screen.getByRole("button", {
      name: "Organizations",
    })

    expect(connections).toHaveAttribute("aria-expanded", "true")
    expect(organizations).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("button", { name: "Apps" })).toBeVisible()

    await fireEvent.click(connections)
    expect(connections).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("button", { name: "Apps" })).toBeNull()

    await fireEvent.click(organizations)
    await fireEvent.click(connections)
    expect(organizations).toHaveAttribute("aria-expanded", "true")
    expect(connections).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("button", { name: "Memory" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Apps" })).toBeVisible()

    await fireEvent.click(organizations)
    expect(organizations).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("button", { name: "Memory" })).toBeNull()
    expect(screen.getByRole("button", { name: "Apps" })).toBeVisible()
  })

  it("reopens the active drawer when the Settings route changes", async () => {
    const [settingsTab, setSettingsTab] = createSignal("general")
    mocks.settingsTabAccessor = settingsTab
    render(() => <V2SettingsSidebarContext />)

    const account = screen
      .getAllByRole("button", { name: "Account" })
      .find((button) => button.hasAttribute("aria-controls"))!

    await fireEvent.click(account)
    expect(account).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("button", { name: "Interface" })).toBeNull()

    setSettingsTab("preferences")
    await Promise.resolve()

    expect(account).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("button", { name: "Interface" })).toHaveAttribute(
      "aria-current",
      "page"
    )
  })
})
