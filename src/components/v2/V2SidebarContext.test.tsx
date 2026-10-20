import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2SidebarContext, { V2SettingsSidebarContext } from "./V2SidebarContext"

// The Workflows item's suggestion count has its own tests; it reads the
// account's suggestions, which this suite does not set up.
vi.mock("@/components/workflows/WorkflowsNavCount", () => ({
  SettingsNavCount: () => null,
}))

const mocks = vi.hoisted(() => ({
  surface: "friends",
  onNavigate: vi.fn(),
  requestFiles: vi.fn(),
  requestMemories: vi.fn(),
  requestFriends: vi.fn(),
  requestTemporaryChats: vi.fn(),
  requestSettings: vi.fn(),
  openAI: vi.fn(),
  openConnections: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  settingsTab: "general",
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
  featureFlags: {
    apps: true,
    chat_connectors: true,
    companies: true,
    dedicated_graphs: true,
    notifications: true,
  } as Record<string, boolean>,
}))

// The Library's Drive items come from their own query; these tests cover
// Ditto's files, so the Library API reads as unavailable (a 404 backend).
vi.mock("@/hooks/useLibraryItems", () => ({
  useLibraryItems: () => ({
    items: () => [],
    sources: () => [],
    available: () => false,
    isError: () => false,
    refetch: async () => {},
    driveSource: () => undefined,
    setFavorite: async () => {},
    setHidden: async () => {},
    setSourceEnabled: async () => {},
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openFiles: mocks.requestFiles,
    openMemories: mocks.requestMemories,
    friendSearchOpen: () => false,
    openFriendSearch: vi.fn(),
    closeFriendSearch: vi.fn(),
    temporaryChatDraft: () => "",
    temporaryChatFocusRequest: () => 0,
    setTemporaryChatDraft: vi.fn(),
    openFriends: (view?: string) => {
      if (view) mocks.showFriendsView(view)
      mocks.requestFriends()
    },
    openTemporaryChats: mocks.requestTemporaryChats,
    openAI: mocks.openAI,
    openConnections: mocks.openConnections,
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
  agentTasksView: () => "tasks",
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

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-user" }) }),
}))

// The Settings nav reads the flags off the query CACHE, not features.data, so
// a features reset cannot suspend the app-root boundary (#2628).
vi.mock("@tanstack/solid-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/solid-query")>()),
  useQueryClient: () => ({
    getQueryData: (key: unknown) =>
      Array.isArray(key) && key[0] === "features"
        ? { features: mocks.featureFlags }
        : undefined,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({
    get data() {
      return { features: mocks.featureFlags }
    },
    isLoading: false,
    isPending: false,
    dataUpdatedAt: 1,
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
  useRecentArtifactsInfinite: () => ({
    data: { pages: [{ items: [artifact] }] },
    isError: false,
    isLoading: false,
    isPending: false,
  }),
  useRecentProjects: () => ({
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
    hasMoreFiles: () => false,
    loadingMoreFiles: () => false,
    loadMoreFiles: () => {},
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

vi.mock("./V2ChatContactsSidebar", () => ({
  default: () => <div>Chats context</div>,
}))

vi.mock("./V2TemporaryChatsSidebar", () => ({
  default: () => <div>Temporary chats rail</div>,
}))

describe("V2SidebarContext", () => {
  it("uses the desktop shell heading rather than repeating a contextual heading", () => {
    const { container } = render(() => (
      <V2SettingsSidebarContext space="ai" desktop />
    ))
    expect(container.querySelector(".v2-sidebar-section-header")).toBeNull()
    expect(
      screen.getByRole("region", { name: "Agents & AI sections" })
    ).toBeVisible()
  })
  afterEach(() => {
    mocks.surface = "friends"
    mocks.settingsTab = "general"
    mocks.settingsTabAccessor = undefined
    mocks.memoriesTab = "map"
    mocks.subjectsFilter = "all"
    mocks.fileCategory = "docs"
    mocks.fileSource = "all"
    mocks.fileSort = "date"
    mocks.featureFlags = {
      apps: true,
      chat_connectors: true,
      companies: true,
      dedicated_graphs: true,
      notifications: true,
    }
    vi.clearAllMocks()
  })

  it.each(["temporary"])(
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

  // The Temporary rail lists this device's temporary chats. That is a list of
  // chats, not a second copy of the surface the test above guards against, so
  // both properties hold at once.
  it("puts the temporary chats rail on Temporary only", () => {
    mocks.surface = "temporary"
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)
    expect(screen.getByText("Temporary chats rail")).toBeInTheDocument()

    cleanup()
    mocks.surface = "memories"
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)
    expect(screen.queryByText("Temporary chats rail")).not.toBeInTheDocument()
  })

  it("keeps the Files folder directory available from Tasks", () => {
    mocks.surface = "agent-tasks"

    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)
    expect(
      screen.getByRole("navigation", { name: "File folders" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Chats context")).not.toBeInTheDocument()
  })

  it("puts the Files folder directory in the desktop sidebar", () => {
    mocks.surface = "files"

    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("navigation", { name: "File folders" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Chats context")).not.toBeInTheDocument()
  })

  it("can force the Chats directory on mobile from any active surface", () => {
    mocks.surface = "files"

    render(() => <V2SidebarContext forceDestination="chats" />)

    expect(screen.getByText("Chats context")).toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "File folders" })
    ).toBeNull()
  })

  it("puts the complete Friends directory in the desktop sidebar", () => {
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("region", { name: "Friends sidebar" })
    ).toBeInTheDocument()
    expect(screen.getByText("Full friends directory")).toBeInTheDocument()
    expect(screen.queryByText("Avery Lee")).not.toBeInTheDocument()
  })

  it("keeps Settings grouped and exposes one chat connections shortcut", async () => {
    mocks.surface = "settings"
    render(() => <V2SidebarContext onNavigate={mocks.onNavigate} />)
    expect(
      screen.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Chats context")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Agents & AI" })).toBeNull()
    expect(screen.getByRole("button", { name: "Connections" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Private storage" })).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Preferences" }))
    await fireEvent.click(screen.getByRole("button", { name: "Appearance" }))
    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("preferences")
    expect(mocks.requestSettings).toHaveBeenCalledOnce()
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
    await fireEvent.click(screen.getByRole("button", { name: "Connections" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Chat connections" })
    )
    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("apps")
  })

  it.each(["ai", "connections"])(
    "gives %s a focused sidebar instead of the chat directory",
    (space) => {
      mocks.surface = space
      mocks.settingsTab = space === "ai" ? "agents" : "apps"
      const { container } = render(() => <V2SidebarContext desktop />)
      expect(
        screen.getByRole("region", {
          name:
            space === "ai" ? "Agents & AI sections" : "Connections sections",
        })
      ).toBeVisible()
      expect(screen.queryByText("Chats context")).toBeNull()
      expect(
        container.querySelectorAll(
          '.v2-sidebar-settings-link[aria-current="page"]'
        )
      ).toHaveLength(1)
      expect(
        container.querySelectorAll(".v2-sidebar-settings-group-trigger")
      ).toHaveLength(0)
      expect(screen.queryByRole("button", { name: "Account" })).toBeNull()
      expect(screen.queryByRole("button", { name: "Tasks" })).toBeNull()
    }
  )

  it("routes AI configuration to AI and connection setup to Connections", async () => {
    const { unmount } = render(() => (
      <V2SettingsSidebarContext space="ai" onNavigate={mocks.onNavigate} />
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Models" }))
    expect(mocks.openAI).toHaveBeenCalledWith("models")
    expect(mocks.requestSettings).not.toHaveBeenCalled()
    unmount()
    render(() => (
      <V2SettingsSidebarContext
        space="connections"
        onNavigate={mocks.onNavigate}
      />
    ))
    await fireEvent.click(
      screen.getByRole("button", { name: "MCP servers & tools" })
    )
    expect(mocks.openConnections).toHaveBeenCalledWith("mcp")
    expect(mocks.onNavigate).toHaveBeenCalledTimes(2)
  })

  it("keeps gated connection and notification pages out of their directories", () => {
    mocks.surface = "settings"
    mocks.featureFlags = {}
    const { unmount } = render(() => <V2SidebarContext />)
    expect(screen.queryByRole("button", { name: "Notifications" })).toBeNull()
    expect(screen.queryByRole("button", { name: "App development" })).toBeNull()
    unmount()
    render(() => <V2SettingsSidebarContext space="connections" />)
    expect(screen.queryByRole("button", { name: "Apps & services" })).toBeNull()
  })

  it("restores the active tab without moving the outer workspace", async () => {
    const scrollIntoView = vi.fn()
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    })
    mocks.surface = "settings"
    render(() => <V2SidebarContext />)
    await Promise.resolve()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" })
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: originalScrollIntoView,
    })
  })

  it("discloses Settings groups locally until a page is selected", async () => {
    mocks.surface = "new-chat"
    render(() => (
      <V2SettingsSidebarContext
        onSelectTab={mocks.selectInlineSettingsTab}
        showActiveState={false}
      />
    ))
    await fireEvent.click(
      screen.getByRole("button", { name: "Data & Privacy" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Import" }))
    expect(mocks.selectInlineSettingsTab).toHaveBeenCalledWith("import")
    expect(mocks.requestSettings).not.toHaveBeenCalled()
    expect(mocks.surface).toBe("new-chat")
  })

  it("renders Settings groups with safe controlled ids", () => {
    const { container } = render(() => <V2SettingsSidebarContext />)
    const triggers = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        ".v2-sidebar-settings-group-trigger"
      )
    )
    expect(
      triggers.map((trigger) => trigger.getAttribute("aria-label"))
    ).toEqual([
      "Account",
      "Preferences",
      "Connections",
      "Data & Privacy",
      "Advanced",
      "Support",
    ])
    expect(
      screen.getByRole("button", { name: "Data & Privacy" })
    ).toHaveAttribute("aria-controls", "v2-settings-section-data-and-privacy")
  })

  it("reopens the owning group when the Settings tab changes", async () => {
    const [tab, setTab] = createSignal("general")
    mocks.settingsTabAccessor = tab
    render(() => <V2SettingsSidebarContext />)
    const account = screen
      .getAllByRole("button", { name: "Account" })
      .find((button) => button.hasAttribute("aria-expanded"))!
    const privacy = screen.getByRole("button", { name: "Data & Privacy" })
    await fireEvent.click(account)
    expect(account).toHaveAttribute("aria-expanded", "false")
    setTab("import")
    await Promise.resolve()
    expect(privacy).toHaveAttribute("aria-expanded", "true")
  })
})
