import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2SearchSurface from "./V2SearchSurface"

const mocks = vi.hoisted(() => ({
  query: "",
  filter: "all",
  setSearchQuery: vi.fn((value: string) => {
    mocks.query = value
  }),
  setSearchFilter: vi.fn((value: string) => {
    mocks.filter = value
  }),
  setFriendsSearchQuery: vi.fn(),
  openFriends: vi.fn(),
  openSearch: vi.fn(),
  openThread: vi.fn(),
  openSettings: vi.fn(),
  openArtifact: vi.fn(),
  memorySearch: vi.fn(),
  memoryClear: vi.fn(),
}))

// The Search panel always spawns a Ditto turn; stubbing the hook keeps these
// tests on surface behavior instead of auth/network, and leaving it "idle" with
// no card exercises the provisional-card path that renders the instant hits.
vi.mock("@/hooks/useSearchCardAnswer", () => ({
  useSearchCardAnswer: () => ({
    card: () => null,
    status: () => "idle",
    error: () => "",
    sessionID: () => null,
    ask: vi.fn(),
    clear: vi.fn(),
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    searchQuery: () => mocks.query,
    searchFilter: () => mocks.filter,
    searchFocusRequest: () => 0,
    setSearchQuery: mocks.setSearchQuery,
    setSearchFilter: mocks.setSearchFilter,
    setFriendsSearchQuery: mocks.setFriendsSearchQuery,
    openFriends: mocks.openFriends,
    openSearch: mocks.openSearch,
    openThread: mocks.openThread,
    openSettings: mocks.openSettings,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => [
      {
        id: "thread-1",
        title: "Quarterly plan",
        type: "chat",
        status: "active",
        updatedAt: "2026-08-14T10:00:00Z",
      },
    ],
  }),
}))

vi.mock("@/hooks/useFriends", () => ({
  useUserSearch: () => ({
    isPending: false,
    isLoading: false,
    data: [],
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  useAgentArtifactsInfinite: () => ({
    isPending: false,
    isLoading: false,
    data: { pages: [{ items: [] }] },
  }),
}))

vi.mock("@/components/v2/V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({ openArtifact: mocks.openArtifact }),
}))

vi.mock("@/hooks/useUnifiedMemorySearch", () => ({
  useUnifiedMemorySearch: () => ({
    subjects: [],
    memories: [],
    isSearching: false,
    search: mocks.memorySearch,
    clear: mocks.memoryClear,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSubjectView: vi.fn(),
}))

vi.mock("@/hooks/useMemoryNodeViewer", () => ({
  setPendingMemory: vi.fn(),
}))

describe("V2 search surface", () => {
  afterEach(() => {
    mocks.query = ""
    mocks.filter = "all"
    vi.clearAllMocks()
  })

  it("renders one retained search field and every useful scope", () => {
    render(() => <V2SearchSurface />)

    expect(screen.getByRole("heading", { name: "Find anything" })).toBeVisible()
    expect(
      screen.getAllByRole("searchbox", { name: "Search Ditto" })
    ).toHaveLength(1)
    expect(screen.queryByRole("button", { name: "Back to chats" })).toBeNull()

    for (const label of [
      "All",
      "Chats",
      "People",
      "Files",
      "Memories",
      "Settings",
    ]) {
      expect(screen.getByRole("button", { name: label })).toBeVisible()
    }
  })

  it("retains the staged term and writes input changes to the coordinator", () => {
    mocks.query = "quarterly plan"
    render(() => <V2SearchSurface />)

    const input = screen.getByRole("searchbox", { name: "Search Ditto" })
    expect(input).toHaveValue("quarterly plan")
    fireEvent.input(input, { target: { value: "new query" } })
    expect(mocks.setSearchQuery).toHaveBeenCalledWith("new query")
  })

  it("filters in place and opens matching chat results", () => {
    mocks.query = "quarterly"
    render(() => <V2SearchSurface />)

    fireEvent.click(screen.getByRole("button", { name: "Chats" }))
    expect(mocks.setSearchFilter).toHaveBeenCalledWith("chats")

    fireEvent.click(screen.getByRole("button", { name: /Quarterly plan/i }))
    expect(mocks.openThread).toHaveBeenCalledWith("thread-1")
  })
})
