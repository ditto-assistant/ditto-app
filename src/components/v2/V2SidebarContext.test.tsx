import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2SidebarContext from "./V2SidebarContext"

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
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openFiles: mocks.requestFiles,
    openMemories: mocks.requestMemories,
    openFriends: mocks.requestFriends,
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
  settingsSurfaceTab: () => mocks.settingsTab,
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
      <label>
        Search memories
        <input type="search" aria-label="Search memories" />
      </label>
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
  showV2FriendsView: mocks.showFriendsView,
  v2FriendsView: () => "contacts",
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
  V2_MEMORY_DESTINATIONS: [
    { id: "memories", label: "Memories" },
    { id: "graph", label: "Graphs" },
  ],
  isV2FileCategory: (destination: string) =>
    ["docs", "projects", "images", "audio"].includes(destination),
  loadV2ProjectEntrypoint: vi.fn(),
  v2ArtifactFiltersForCategory: () => ({ compact: true }),
  v2ArtifactMatchesCategory: () => true,
}))

vi.mock("./V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    view: () => "list",
    category: () => mocks.fileCategory,
    sourceFilter: () => mocks.fileSource,
    sourceFilterLabel: () =>
      ({
        generated: "Generated",
        "shared-with-ditto": "Shared with Ditto",
        "shared-with-me": "Shared with me",
      })[mocks.fileSource] ?? "",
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
    openArtifact: mocks.showFileArtifact,
    openProject: vi.fn(),
    createDocument: vi.fn(),
    openUploadPicker: vi.fn(),
  }),
}))

vi.mock("./V2ThreadList", () => ({
  default: () => <div>Chats context</div>,
}))

describe("V2SidebarContext", () => {
  afterEach(() => {
    mocks.surface = "friends"
    mocks.settingsTab = "storage"
    mocks.memoriesTab = "map"
    mocks.subjectsFilter = "all"
    mocks.fileCategory = "docs"
    mocks.fileSource = "all"
    vi.clearAllMocks()
  })

  it("populates Friends with real contacts and opens discovery", async () => {
    render(() => <V2SidebarContext onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("region", { name: "Friends sidebar" })
    ).toBeInTheDocument()
    expect(screen.getByText("Avery Lee")).toBeInTheDocument()
    expect(screen.getByText("1 request")).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Explore" }))

    expect(mocks.showFriendsView).toHaveBeenCalledWith("explore")
    expect(mocks.requestFriends).toHaveBeenCalledOnce()
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
  })

  it("populates Storage with the Files group and opens a selected artifact", async () => {
    mocks.surface = "files"
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("region", { name: "Storage sidebar" })
    ).toBeInTheDocument()
    const groupSelector = screen.getByRole("navigation", {
      name: "Files or Memories",
    })
    const filterButton = screen.getByRole("button", {
      name: "Filter files: Docs",
    })
    expect(
      screen
        .getByRole("button", { name: "Add file" })
        .querySelector('[data-v2-icon="doc-plus"]')
    ).toBeInTheDocument()
    expect(groupSelector.parentElement).toBe(filterButton.parentElement)
    expect(
      within(groupSelector).getByRole("button", { name: "Files" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByText("Docs")).toBeInTheDocument()
    expect(screen.queryByText("Projects")).not.toBeInTheDocument()
    expect(
      within(groupSelector).getByRole("button", { name: "Memories" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Graphs" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("DittoStorage not connected")).toBeInTheDocument()
    expect(
      screen.getByRole("searchbox", { name: "Search files" })
    ).toBeInTheDocument()

    await fireEvent.click(filterButton)
    expect(screen.getByText("Projects")).toBeInTheDocument()
    expect(screen.getByText("Images")).toBeInTheDocument()
    expect(screen.getByText("Audio")).toBeInTheDocument()
    expect(screen.getByText("Generated")).toBeInTheDocument()
    expect(screen.getByText("Shared with Ditto")).toBeInTheDocument()
    expect(screen.getByText("Shared with me")).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Shared with Ditto" })
    )
    expect(mocks.selectFilesSource).toHaveBeenCalledWith("shared-with-ditto")

    await fireEvent.click(screen.getByRole("radio", { name: "Projects" }))
    expect(mocks.selectFilesCategory).toHaveBeenCalledWith("projects")

    await fireEvent.click(
      within(groupSelector).getByRole("button", { name: "Memories" })
    )
    expect(mocks.requestMemories).toHaveBeenCalledWith("map")

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Project brief" })
    )

    expect(mocks.showFileArtifact).toHaveBeenCalledWith(artifact)
    expect(mocks.onNavigate).toHaveBeenCalledTimes(3)
  })

  it("populates the Memories group without loading stale file rows", () => {
    mocks.surface = "memories"
    mocks.memoriesTab = "subjects"
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("region", { name: "Storage sidebar" })
    ).toBeInTheDocument()
    const groupSelector = screen.getByRole("navigation", {
      name: "Files or Memories",
    })
    expect(
      within(groupSelector).getByRole("button", { name: "Memories" })
    ).toHaveAttribute("aria-pressed", "true")
    const filterButton = screen.getByRole("button", {
      name: "Filter memories: All",
    })
    expect(groupSelector.parentElement).toBe(filterButton.parentElement)
    expect(
      screen.getByRole("button", { name: "Open graph" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open graph" })
    ).toHaveTextContent("Graph")
    expect(screen.getByRole("status")).toHaveTextContent("Atlas synced")
    expect(
      screen.getByRole("searchbox", { name: "Search memories" })
    ).toBeInTheDocument()
    expect(screen.getByText("Project planning")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Graphs" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search files" })
    ).not.toBeInTheDocument()

    expect(
      screen.queryByRole("button", { name: "Open Project brief" })
    ).not.toBeInTheDocument()

    fireEvent.click(filterButton)
    expect(screen.getByRole("radio", { name: /Ingesting/ })).toBeInTheDocument()
  })

  it("removes directory switchers from the Graph destination", () => {
    mocks.surface = "memories"
    mocks.memoriesTab = "map"
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

    expect(
      screen.queryByRole("navigation", { name: "Files or Memories" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Filter memories: All" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search memories" })
    ).not.toBeInTheDocument()
  })

  it("puts the complete Friends directory in the desktop sidebar", () => {
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("region", { name: "Friends sidebar" })
    ).toBeInTheDocument()
    expect(screen.getByText("Full friends directory")).toBeInTheDocument()
    expect(screen.queryByText("Avery Lee")).not.toBeInTheDocument()
  })

  it("puts search controls in the desktop sidebar", () => {
    mocks.surface = "search"
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("searchbox", { name: "Search Ditto" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "All" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Chats" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "People" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Files" })).toBeInTheDocument()
  })

  it("gives Settings a navigable sidebar instead of an empty dead end", async () => {
    mocks.surface = "settings"
    render(() => <V2SidebarContext onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("region", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Storage" })).toHaveAttribute(
      "aria-current",
      "page"
    )

    await fireEvent.click(screen.getByRole("button", { name: "Interface" }))

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("preferences")
    expect(mocks.requestSettings).toHaveBeenCalledOnce()
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
  })
})
