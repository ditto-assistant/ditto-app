import { render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2FilesSurface from "./V2FilesSurface"
import V2FriendsSurface from "./V2FriendsSurface"
import V2HomeSurface from "./V2HomeSurface"
import V2SearchSurface, { setV2SearchQuery } from "./V2SearchSurface"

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
  searchArtifacts: [] as Array<Record<string, unknown>>,
  setMessage: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => mocks.isDesktop,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ displayName: "Alan" }) }),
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
    openAgentTasks: mocks.requestAgentTasks,
    openFiles: mocks.requestFiles,
    openFriends: vi.fn(),
    openMainAgent: mocks.requestMainAgent,
    openNewChat: mocks.requestNewChat,
    openSearch: mocks.requestSearch,
    openSettings: mocks.requestSettings,
    openThread: mocks.requestThreadView,
  }),
}))

vi.mock("./V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    view: () => "list",
    category: () => "docs",
    selectedArtifact: () => null,
    query: () => "",
    setQuery: vi.fn(),
    artifacts: () => [],
    projects: () => [],
    categoryLabel: () => "Docs",
    categoryPending: () => false,
    categoryError: () => false,
    categoryEmpty: () => true,
    openingProject: () => null,
    projectError: () => "",
    storageDetail: () => "Not connected",
    storageStatus: () => "DittoStorage not connected",
    sourceFilter: () => "all",
    sourceFilterLabel: () => "",
    createPending: () => false,
    showList: vi.fn(),
    showCreate: vi.fn(),
    selectCategory: vi.fn(),
    selectSourceFilter: vi.fn(),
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

describe("V2 desktop content ownership", () => {
  afterEach(() => {
    setV2SearchQuery("")
    mocks.searchArtifacts = []
    mocks.isDesktop.mockReturnValue(true)
    vi.clearAllMocks()
  })

  it("keeps the Friends directory out of the desktop main pane", () => {
    render(() => <V2FriendsSurface />)

    expect(screen.getByText("Friends stay in the sidebar")).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search friends" })
    ).not.toBeInTheDocument()
  })

  it("keeps the Files directory out of the desktop main pane", () => {
    render(() => <V2FilesSurface />)

    expect(screen.getByText("Select a file")).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search files" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "File categories" })
    ).not.toBeInTheDocument()
  })

  it("restores the real workspace selector on the mobile Files surface", () => {
    mocks.isDesktop.mockReturnValue(false)

    render(() => <V2FilesSurface />)

    expect(screen.getByText("Workspace switcher")).toBeInTheDocument()
    expect(screen.queryByText("DittoStorage")).not.toBeInTheDocument()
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
    expect(groupSelector).toBeInTheDocument()
    expect(groupSelector.parentElement).toBe(filterButton.parentElement)
  })

  it("keeps search controls in the sidebar and results in the main pane", () => {
    render(() => <V2SearchSurface />)

    expect(screen.getByText("Search starts empty")).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search Ditto" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Cancel" })
    ).not.toBeInTheDocument()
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
    setV2SearchQuery("project")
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
