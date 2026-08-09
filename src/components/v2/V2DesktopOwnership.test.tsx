import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2FilesSurface from "./V2FilesSurface"
import V2FriendsSurface from "./V2FriendsSurface"
import V2HomeSurface from "./V2HomeSurface"
import V2SearchSurface from "./V2SearchSurface"
import V2Shell from "./V2Shell"

const mocks = vi.hoisted(() => ({
  createArtifact: vi.fn(),
  focusMainInput: vi.fn(),
  isDesktop: vi.fn(() => true),
  requestAgentTasks: vi.fn(),
  requestFiles: vi.fn(),
  requestMainAgent: vi.fn(),
  requestNewChat: vi.fn(),
  requestSearch: vi.fn(),
  requestSettings: vi.fn(),
  requestThreadView: vi.fn(),
  setActiveThreadId: vi.fn(),
  setFilesSurfaceSelection: vi.fn(),
  openFileArtifact: vi.fn(),
  fileArtifacts: [] as Array<Record<string, unknown>>,
  searchArtifacts: [] as Array<Record<string, unknown>>,
  searchQuery: "",
  searchFilter: "all",
  setMessage: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => mocks.isDesktop,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ displayName: "Alan", email: "alan@example.com" }),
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
    sessions: () => [],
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
    useAgentArtifactsInfinite: () => ({
      ...emptyQuery(),
      data: { pages: [{ items: mocks.searchArtifacts }] },
    }),
    useAgentProjects: () => ({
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

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "files",
  memoriesTab: () => "subjects",
  requestAgentTasks: mocks.requestAgentTasks,
  requestFiles: mocks.requestFiles,
  requestMainAgent: mocks.requestMainAgent,
  requestNewChat: mocks.requestNewChat,
  requestSearch: mocks.requestSearch,
  requestSettings: mocks.requestSettings,
  requestThreadView: mocks.requestThreadView,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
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
    openMemories: vi.fn(),
    openNewChat: mocks.requestNewChat,
    openSearch: mocks.requestSearch,
    openSettings: mocks.requestSettings,
    openThread: mocks.requestThreadView,
  }),
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    isPending: () => false,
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

vi.mock("./V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    view: () => "list",
    category: () => "docs",
    selectedArtifact: () => null,
    query: () => "",
    setQuery: vi.fn(),
    artifacts: () => mocks.fileArtifacts,
    projects: () => [],
    categoryLabel: () => "Docs",
    categoryPending: () => false,
    categoryError: () => false,
    categoryEmpty: () => mocks.fileArtifacts.length === 0,
    openingProject: () => null,
    projectError: () => "",
    storageDetail: () => "Not connected",
    storageStatus: () => "DittoStorage not connected",
    sourceFilter: () => "all",
    sort: () => "date",
    sourceFilterLabel: () => "",
    createPending: () => false,
    showList: vi.fn(),
    showCreate: vi.fn(),
    selectCategory: vi.fn(),
    selectSourceFilter: vi.fn(),
    selectSort: vi.fn(),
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
    mocks.searchQuery = ""
    mocks.searchFilter = "all"
    mocks.fileArtifacts = []
    mocks.searchArtifacts = []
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

    expect(
      screen.getByRole("heading", { name: "Files and folders" })
    ).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Create" })).toHaveLength(2)
    expect(
      screen.getByRole("button", { name: "Open Images folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Recents folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Memories folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Docs folder" })
    ).toHaveAttribute("aria-pressed", "true")
    const main = screen.getByRole("main")
    const fileButton = within(main).getByRole("button", {
      name: "Open Project brief",
    })
    expect(fileButton).toBeInTheDocument()
    await fireEvent.click(fileButton)
    expect(mocks.openFileArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ id: "artifact-1" })
    )
    expect(
      within(main).queryByRole("searchbox", { name: "Search files" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search files" })
    ).not.toBeInTheDocument()
    expect(
      within(main).queryByRole("navigation", { name: "File categories" })
    ).not.toBeInTheDocument()
    expect(
      within(main).getByText("Optional Hippius storage")
    ).toBeInTheDocument()
  })

  it("restores the real workspace selector on the mobile Files surface", async () => {
    mocks.isDesktop.mockReturnValue(false)

    const { container } = render(() => (
      <V2Shell chatFeed={<V2FilesSurface />} />
    ))

    expect(screen.getByText("Workspace switcher")).toBeInTheDocument()
    expect(screen.queryByText("DittoStorage")).not.toBeInTheDocument()
    const filterButton = screen.getByRole("button", {
      name: "Filter and sort files. Source: All files. Sort: Date",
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
    expect(container.querySelectorAll("[data-v2-folder-copy]")).toHaveLength(18)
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
    ])
    const filesHeading = screen.getByRole("heading", { name: "Docs" })
    expect(filesHeading.closest(".v2-storage-files-tray")).toBeInTheDocument()
    expect(screen.getByText("All files")).toBeInTheDocument()

    const profileTrigger = screen.getByRole("button", {
      name: "Open profile menu",
    })
    expect(profileTrigger).toHaveAttribute("aria-haspopup", "dialog")
    await fireEvent.click(profileTrigger)

    const drawer = await screen.findByRole("dialog", {
      name: "Account and workspace sidebar",
    })
    const drawerQueries = within(drawer)
    expect(
      drawerQueries.getByRole("button", { name: "Open Account settings" })
    ).toBeInTheDocument()
    expect(drawerQueries.getByText("Workspace switcher")).toBeInTheDocument()
    expect(
      drawerQueries.getByRole("region", { name: "Chats" })
    ).toBeInTheDocument()
    expect(
      drawerQueries.getByRole("button", {
        name: "Open usage. Balance $2.50",
      })
    ).toBeInTheDocument()
    expect(drawerQueries.queryByRole("button", { name: "Profile" })).toBeNull()
    expect(drawerQueries.queryByRole("button", { name: "Log out" })).toBeNull()
  })

  it("keeps search controls in the sidebar and results in the main pane", () => {
    render(() => <V2SearchSurface />)

    const idleSearch = screen.getByRole("region", { name: "Search Ditto" })
    expect(
      within(idleSearch).getByText(
        "Find chats, Friends, and files available in this workspace."
      )
    ).toBeInTheDocument()
    expect(
      idleSearch.querySelector('[data-v2-icon="search"]')
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search Ditto" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Cancel" })
    ).not.toBeInTheDocument()
  })

  it("uses the shared icon language for the mobile Search back action", () => {
    mocks.isDesktop.mockReturnValue(false)

    render(() => <V2SearchSurface />)

    expect(
      screen
        .getByRole("button", { name: "Back to chats" })
        .querySelector('[data-v2-icon="back"]')
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
  })

  it("opens a V2 file result through the shared Files directory", async () => {
    mocks.searchArtifacts = [
      {
        id: "artifact-1",
        agentId: "main",
        title: "Project brief",
        path: "Project brief.md",
        artifactType: "document",
        fileType: "md",
      },
    ]
    mocks.searchQuery = "project"
    render(() => <V2SearchSurface />)

    await screen.findByText("Project brief")
    await screen.getByText("Project brief").click()

    expect(mocks.openFileArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ id: "artifact-1" })
    )
    expect(mocks.setFilesSurfaceSelection).not.toHaveBeenCalled()
  })

  it("does not repeat the workspace selector on the desktop chat canvas", () => {
    render(() => <V2HomeSurface />)

    expect(screen.queryByText("Workspace switcher")).not.toBeInTheDocument()
    expect(screen.getByText("What should Ditto work on?")).toBeInTheDocument()
    expect(
      screen.queryByText("Start with the work, not setup")
    ).not.toBeInTheDocument()
  })
})
