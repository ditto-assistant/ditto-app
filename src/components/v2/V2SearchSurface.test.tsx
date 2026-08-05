import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2SearchSurface from "./V2SearchSurface"

const mocks = vi.hoisted(() => ({
  fileOpen: vi.fn(),
  filter: "all",
  isDesktop: true,
  openNewChat: vi.fn(),
  openSearch: vi.fn(),
  openThread: vi.fn(),
  query: "",
  setSearchFilter: vi.fn(),
  setSearchQuery: vi.fn(),
}))

const artifact = {
  id: "artifact-1",
  agentId: "main",
  title: "Project brief",
  path: "Project brief.md",
  artifactType: "document",
  fileType: "md",
}

vi.mock("@/api/friends", () => ({
  friendDisplayName: (person: { displayName?: string }) =>
    person.displayName || "Ditto user",
}))

vi.mock("@/components/v2/V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({ openArtifact: mocks.fileOpen }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  useAgentArtifactsInfinite: () => ({
    data: { pages: [{ items: [artifact] }] },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useFriends", () => ({
  useUserSearch: () => ({
    data: [{ displayName: "Avery Lee", username: "avery" }],
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.isDesktop,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openNewChat: mocks.openNewChat,
    openSearch: mocks.openSearch,
    openThread: mocks.openThread,
    searchFilter: () => mocks.filter,
    searchFocusRequest: () => 0,
    searchQuery: () => mocks.query,
    setSearchFilter: mocks.setSearchFilter,
    setSearchQuery: mocks.setSearchQuery,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => [{ id: "thread-1", title: "Project chat", type: "ditto" }],
  }),
}))

describe("V2SearchSurface", () => {
  afterEach(() => {
    mocks.filter = "all"
    mocks.isDesktop = true
    mocks.query = ""
    vi.clearAllMocks()
  })

  it("gives desktop Search an honest idle state with real scope actions", async () => {
    render(() => <V2SearchSurface />)

    expect(
      screen.getByRole("heading", { name: "Search Ditto" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Find chats, Friends, and files available in this workspace."
      )
    ).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Search Friends" })
    )

    expect(mocks.openSearch).toHaveBeenCalledWith({
      filter: "people",
      focus: true,
    })
  })

  it("keeps every idle destination in its own readable launcher row", () => {
    render(() => <V2SearchSurface />)

    const destinations = screen.getByRole("list", {
      name: "Search destinations",
    })
    expect(within(destinations).getAllByRole("listitem")).toHaveLength(3)

    const expectedDestinations = [
      ["Search Chats", "Conversation titles and connected chats"],
      ["Search Friends", "Ditto profiles you can connect with"],
      ["Search Storage", "Files available in this workspace"],
    ] as const

    for (const [accessibleName, detail] of expectedDestinations) {
      const launcher = within(destinations).getByRole("button", {
        name: accessibleName,
      })
      expect(launcher).toHaveClass("v2-search-idle-scope")
      expect(within(launcher).getByText(detail)).toBeInTheDocument()
    }
  })

  it("shows Friends terminology while retaining the people filter id", async () => {
    mocks.isDesktop = false
    render(() => <V2SearchSurface />)

    expect(screen.getByRole("button", { name: "Friends" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "People" })).toBeNull()

    await fireEvent.click(screen.getByRole("button", { name: "Friends" }))
    expect(mocks.setSearchFilter).toHaveBeenCalledWith("people")
  })

  it("keeps real chat and file results actionable without faking a Friend route", async () => {
    mocks.query = "project"
    render(() => <V2SearchSurface />)

    const friends = screen.getByRole("region", { name: "Friends results" })
    expect(within(friends).getByText("Avery Lee").closest("button")).toBeNull()

    await fireEvent.click(screen.getByRole("button", { name: /Project chat/ }))
    expect(mocks.openThread).toHaveBeenCalledWith("thread-1")

    await fireEvent.click(screen.getByRole("button", { name: /Project brief/ }))
    expect(mocks.fileOpen).toHaveBeenCalledWith(artifact)
  })
})
