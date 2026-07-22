import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2SidebarContext from "./V2SidebarContext"

const mocks = vi.hoisted(() => ({
  surface: "friends",
  onNavigate: vi.fn(),
  requestFiles: vi.fn(),
  requestFriends: vi.fn(),
  requestSearch: vi.fn(),
  showFriendsView: vi.fn(),
  showFileArtifact: vi.fn(),
  showFilesCreate: vi.fn(),
  showFilesList: vi.fn(),
}))

vi.mock("@/api/friends", () => ({
  friendDisplayName: (person: { displayName?: string }) =>
    person.displayName || "Ditto user",
  friendshipCounterpart: (friendship: { person: unknown }) => friendship.person,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.surface,
  requestFiles: mocks.requestFiles,
  requestFriends: mocks.requestFriends,
  requestSearch: mocks.requestSearch,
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

vi.mock("./V2FilesSurface", () => ({
  showV2FileArtifact: mocks.showFileArtifact,
  showV2FilesCreate: mocks.showFilesCreate,
  showV2FilesList: mocks.showFilesList,
}))

vi.mock("./V2ThreadList", () => ({
  default: () => <div>Chats context</div>,
}))

describe("V2SidebarContext", () => {
  afterEach(() => {
    mocks.surface = "friends"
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

  it("populates Files with real sources and opens a selected artifact", async () => {
    mocks.surface = "files"
    render(() => <V2SidebarContext desktop onNavigate={mocks.onNavigate} />)

    expect(
      screen.getByRole("region", { name: "Files sidebar" })
    ).toBeInTheDocument()
    expect(screen.getByText("Personal")).toBeInTheDocument()
    expect(screen.getByText("DittoStorage not connected")).toBeInTheDocument()
    expect(
      screen.getByRole("searchbox", { name: "Search files" })
    ).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Project brief" })
    )

    expect(mocks.showFileArtifact).toHaveBeenCalledWith(artifact)
    expect(mocks.requestFiles).toHaveBeenCalledWith({ workspaceId: null })
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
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
})
