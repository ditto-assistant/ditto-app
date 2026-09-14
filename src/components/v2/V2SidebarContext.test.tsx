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
  requestTemporaryChats: vi.fn(),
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
  featureFlags: {
    apps: true,
    chat_connectors: true,
    companies: true,
    dedicated_graphs: true,
    notifications: true,
  } as Record<string, boolean>,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openFiles: mocks.requestFiles,
    openMemories: mocks.requestMemories,
    friendsView: () => "contacts",
    temporaryChatDraft: () => "",
    temporaryChatFocusRequest: () => 0,
    setTemporaryChatDraft: vi.fn(),
    openFriends: (view?: string) => {
      if (view) mocks.showFriendsView(view)
      mocks.requestFriends()
    },
    openTemporaryChats: mocks.requestTemporaryChats,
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
  afterEach(() => {
    mocks.surface = "friends"
    mocks.settingsTab = "storage"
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

  it("gives Settings a navigable sidebar instead of an empty dead end", async () => {
    mocks.surface = "settings"
    render(() => <V2SidebarContext onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Chats context")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Private storage" })
    ).toHaveAttribute("aria-current", "page")
    expect(
      screen.getByText("Personalize Ditto and manage your account")
    ).toBeInTheDocument()

    const personalizationButtons = screen.getAllByRole("button", {
      name: "Personalization",
    })
    await fireEvent.click(personalizationButtons[0])
    await fireEvent.click(
      screen
        .getAllByRole("button", { name: "Personalization" })
        .find((button) => !button.hasAttribute("aria-expanded"))!
    )

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("preferences")
    expect(mocks.requestSettings).toHaveBeenCalledOnce()
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
  })

  it("uses the shared connector and notification visibility policy", () => {
    mocks.surface = "settings"
    mocks.featureFlags = { chat_connectors: true }

    render(() => <V2SidebarContext />)

    expect(screen.getByRole("button", { name: "Apps" })).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Notifications" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "App development" })
    ).not.toBeInTheDocument()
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

    expect(
      screen.getByRole("button", { name: "Private storage" })
    ).not.toHaveAttribute("aria-current")
    expect(screen.getByRole("button", { name: "Apps" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull()

    await fireEvent.click(
      screen.getByRole("button", { name: "Privacy & Data" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Import" }))

    expect(mocks.selectInlineSettingsTab).toHaveBeenCalledWith("import")
    expect(mocks.requestSettings).not.toHaveBeenCalled()
    expect(mocks.onNavigate).not.toHaveBeenCalled()
    expect(mocks.surface).toBe("new-chat")
  })

  it("lets every Settings drawer open and close independently", async () => {
    mocks.settingsTab = "apps"
    render(() => <V2SettingsSidebarContext />)

    const connections = screen.getByRole("button", { name: "Connections" })
    const account = screen.getByRole("button", { name: "Account" })

    expect(connections).toHaveAttribute("aria-expanded", "true")
    expect(account).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("button", { name: "Apps" })).toBeVisible()

    await fireEvent.click(connections)
    expect(connections).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("button", { name: "Apps" })).toBeNull()

    await fireEvent.click(account)
    await fireEvent.click(connections)
    expect(account).toHaveAttribute("aria-expanded", "true")
    expect(connections).toHaveAttribute("aria-expanded", "true")
    expect(
      screen
        .getAllByRole("button", { name: "Account" })
        .some((button) => !button.hasAttribute("aria-expanded"))
    ).toBe(true)
    expect(screen.getByRole("button", { name: "Apps" })).toBeVisible()

    await fireEvent.click(account)
    expect(account).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("button", { name: "Apps" })).toBeVisible()

    await fireEvent.click(connections)
    for (const section of [
      "Personalization",
      "Account",
      "Connections",
      "Notifications",
      "Privacy & Data",
      "Plans & Usage",
      "Advanced",
    ]) {
      expect(screen.getByRole("button", { name: section })).toHaveAttribute(
        "aria-expanded",
        "false"
      )
    }
  })

  it("renders the seven Settings sections in order with safe controlled ids", () => {
    mocks.settingsTab = "apps"
    const { container } = render(() => <V2SettingsSidebarContext />)
    const sectionTriggers = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        ".v2-sidebar-settings-group-trigger"
      )
    )

    expect(
      sectionTriggers.map((trigger) => trigger.textContent?.trim())
    ).toEqual([
      "Personalization3",
      "Account7",
      "Connections8",
      "Notifications1",
      "Privacy & Data2",
      "Plans & Usage1",
      "Advanced6",
    ])
    expect(
      screen
        .getByRole("button", { name: "Privacy & Data" })
        .getAttribute("aria-controls")
    ).toBe("v2-settings-section-privacy-and-data")
    expect(
      screen
        .getByRole("button", { name: "Plans & Usage" })
        .getAttribute("aria-controls")
    ).toBe("v2-settings-section-plans-and-usage")
    expect(
      sectionTriggers.every(
        (trigger) => !trigger.getAttribute("aria-controls")?.includes("&")
      )
    ).toBe(true)
  })

  it("renders the seven Settings sections in order with safe controlled ids", () => {
    mocks.settingsTab = "apps"
    const { container } = render(() => <V2SettingsSidebarContext />)
    const sectionTriggers = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        ".v2-sidebar-settings-group-trigger"
      )
    )

    expect(
      sectionTriggers.map((trigger) => trigger.textContent?.trim())
    ).toEqual([
      "Personalization3",
      "Account7",
      "Connections8",
      "Notifications1",
      "Privacy & Data2",
      "Plans & Usage1",
      "Advanced6",
    ])
    expect(
      screen
        .getByRole("button", { name: "Privacy & Data" })
        .getAttribute("aria-controls")
    ).toBe("v2-settings-section-privacy-and-data")
    expect(
      screen
        .getByRole("button", { name: "Plans & Usage" })
        .getAttribute("aria-controls")
    ).toBe("v2-settings-section-plans-and-usage")
    expect(
      sectionTriggers.every(
        (trigger) => !trigger.getAttribute("aria-controls")?.includes("&")
      )
    ).toBe(true)
  })

  it("reopens the active drawer when the Settings route changes", async () => {
    const [settingsTab, setSettingsTab] = createSignal("apps")
    mocks.settingsTabAccessor = settingsTab
    render(() => <V2SettingsSidebarContext />)

    const connections = screen.getByRole("button", { name: "Connections" })
    const privacy = screen.getByRole("button", { name: "Privacy & Data" })

    await fireEvent.click(connections)
    expect(connections).toHaveAttribute("aria-expanded", "false")
    expect(privacy).toHaveAttribute("aria-expanded", "false")

    setSettingsTab("import")
    await Promise.resolve()

    expect(connections).toHaveAttribute("aria-expanded", "false")
    expect(privacy).toHaveAttribute("aria-expanded", "true")
  })
})
