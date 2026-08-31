import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2SearchSurface, {
  type ArtifactWalkState,
  MAX_ARTIFACT_PAGE_STEPS,
  quickResultDomID,
  resolveQuickSelection,
  shouldWalkArtifactPage,
} from "./V2SearchSurface"
import { requestV2SearchNavigation } from "./v2SearchComposer"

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
  openFiles: vi.fn(),
  artifacts: [] as Array<Record<string, unknown>>,
  people: [] as Array<Record<string, unknown>>,
  memorySearch: vi.fn(),
  memoryClear: vi.fn(),
  askDitto: vi.fn(),
  cancelDitto: vi.fn(),
  answerStatus: "idle",
}))

// The Search panel always spawns a Ditto turn; stubbing the hook keeps these
// tests on surface behavior instead of auth/network, and leaving it "idle" with
// no card exercises the provisional-card path that renders the instant hits.
// The recent-searches chips fetch history via solid-query; these tests render
// the surface without providers, so the hook is stubbed the same way the
// sidebar stubs its history rail.
vi.mock("@/hooks/useSearchHistory", () => ({
  useSearchHistory: () => ({
    query: { isPending: false, isError: false },
    entries: () => [],
    genUIEnabled: () => false,
  }),
}))

vi.mock("@/hooks/useSearchCardAnswer", () => ({
  useSearchCardAnswer: () => ({
    card: () => null,
    status: () => mocks.answerStatus,
    error: () => "",
    sessionID: () => null,
    steps: () => [],
    askedQuery: () => "",
    ask: mocks.askDitto,
    cancel: mocks.cancelDitto,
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
    openFiles: mocks.openFiles,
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
    data: mocks.people,
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  useAgentArtifactsInfinite: () => ({
    isPending: false,
    isLoading: false,
    data: { pages: [{ items: mocks.artifacts }] },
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
    mocks.artifacts = []
    mocks.people = []
    mocks.answerStatus = "idle"
    vi.clearAllMocks()
  })

  /**
   * File hits were keyed by path, and activation looked the artifact back up
   * by that path — so two files sharing one (or a file with none) opened the
   * wrong result, or nothing at all.
   */
  it("opens the file a hit actually points at, not the first path match", () => {
    mocks.artifacts = [
      { id: "artifact-1", title: "Older draft", path: "notes/plan.md" },
      { id: "artifact-2", title: "Current plan", path: "notes/plan.md" },
    ]

    mocks.query = "plan"
    render(() => <V2SearchSurface />)

    fireEvent.click(screen.getByRole("button", { name: /Current plan/i }))

    expect(mocks.openArtifact).toHaveBeenCalledTimes(1)
    expect(mocks.openArtifact.mock.calls[0][0]).toMatchObject({
      id: "artifact-2",
    })
    expect(mocks.openFiles).not.toHaveBeenCalled()
  })

  // Search is always "all" now. The scope picker made the user choose a bucket
  // before searching and hid matches in whichever ones they did not pick; the
  // empty state teaches the two modes instead.
  it("renders no field of its own and teaches both search modes", () => {
    render(() => <V2SearchSurface />)

    expect(screen.getByRole("heading", { name: "Find anything" })).toBeVisible()
    // The composer supplies the input; this surface contributes none.
    expect(screen.queryByRole("searchbox")).toBeNull()
    expect(screen.queryByRole("button", { name: "Back to chats" })).toBeNull()

    expect(
      screen.getByRole("heading", { name: "What are you looking for?" })
    ).toBeVisible()
    expect(screen.getByText("Type to jump")).toBeVisible()
    expect(screen.getByText("Ask Ditto")).toBeVisible()
    expect(screen.getByText(/synthesized answer from everything/)).toBeVisible()
    // The composer hint is redundant while the empty state is teaching it.
    expect(screen.queryByText("Press Enter to ask Ditto")).toBeNull()

    // No scope chips survive.
    for (const label of ["All", "Chats", "People", "Files", "Settings"]) {
      expect(screen.queryByRole("button", { name: label })).toBeNull()
    }
  })

  // The surface no longer carries its own field: the composer is the search
  // box, so two boxes on one screen — neither obviously the one to type in —
  // collapsed into one. The staged term still drives what renders here.
  it("renders no field of its own and reads the staged term", () => {
    mocks.query = "quarterly plan"
    render(() => <V2SearchSurface />)

    expect(screen.queryByRole("searchbox")).toBeNull()
    expect(screen.getByText("Quick navigation")).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: /Ask Ditto about “quarterly plan”/i,
      })
    ).toBeInTheDocument()
  })

  it("opens a matching chat result straight from the panel", () => {
    mocks.query = "quarterly"
    render(() => <V2SearchSurface />)

    fireEvent.click(screen.getByRole("button", { name: /Quarterly plan/i }))
    expect(mocks.openThread).toHaveBeenCalledWith("thread-1")
  })

  it("selects the first direct hit and keeps Ask Ditto as a separate action", () => {
    mocks.query = "quarterly"
    render(() => <V2SearchSurface />)

    const chat = screen.getByRole("button", { name: /Quarterly plan/i })
    const ask = screen.getByRole("button", {
      name: /Ask Ditto about “quarterly”/i,
    })
    expect(chat).toHaveAttribute("data-selected", "true")

    requestV2SearchNavigation("next")
    expect(ask).toHaveAttribute("data-selected", "true")

    requestV2SearchNavigation("previous")
    requestV2SearchNavigation("activate")
    expect(mocks.openThread).toHaveBeenCalledWith("thread-1")

    fireEvent.click(ask)
    expect(mocks.askDitto).toHaveBeenCalledWith("quarterly")
  })

  it("keeps punctuation-distinct result ids unique for keyboard navigation", () => {
    expect(quickResultDomID("file:a/b")).not.toBe(quickResultDomID("file:a?b"))
  })

  it("promotes a delayed direct match over the provisional Ask row", () => {
    const direct = { id: "chat:thread-1", domId: "result-thread-1" }
    const ask = { id: "ask", domId: "v2-search-ask-ditto" }

    expect(resolveQuickSelection(ask.domId, [direct, ask])).toBe(direct.domId)
    expect(resolveQuickSelection(direct.domId, [direct, ask])).toBe(
      direct.domId
    )
  })

  it("keeps people without usernames distinct by uid", () => {
    mocks.query = "maya"
    mocks.people = [
      { uid: "person-1", username: "", firstName: "Maya", lastName: "One" },
      { uid: "person-2", username: "", firstName: "Maya", lastName: "Two" },
    ]
    render(() => <V2SearchSurface />)

    const first = screen.getByRole("button", { name: /Maya One/i })
    const second = screen.getByRole("button", { name: /Maya Two/i })
    expect(first.id).not.toBe(second.id)
  })

  it("does not ask on plain Enter when there is no direct destination", () => {
    mocks.query = "no literal match"
    render(() => <V2SearchSurface />)

    requestV2SearchNavigation("activate")

    expect(mocks.askDitto).not.toHaveBeenCalled()
  })

  it("cancels a working answer when navigation unmounts Search", () => {
    mocks.query = "quarterly"
    mocks.answerStatus = "working"
    const view = render(() => <V2SearchSurface />)

    view.unmount()

    expect(mocks.cancelDitto).toHaveBeenCalledTimes(1)
  })

  // Quick navigation belongs to the TYPING phase. Once a turn is running the
  // status card owns the pane — a lingering "Ask Ditto about X" under the live
  // progress was clutter and a confusing offer to re-run the search in flight.
  // (This test used to click a quick-nav row mid-turn as its way to navigate;
  // that row is now correctly absent.)
  it("hides quick navigation while a turn is running", () => {
    mocks.query = "quarterly"
    mocks.answerStatus = "working"
    render(() => <V2SearchSurface />)

    expect(screen.queryByRole("button", { name: /Quarterly plan/i })).toBeNull()
    expect(screen.queryByText("Quick navigation")).toBeNull()
  })
})

describe("shouldWalkArtifactPage", () => {
  // A search that is live, has more pages, and has found nothing yet: every
  // guard is open, so the walk should advance.
  const walking = (
    over: Partial<ArtifactWalkState> = {}
  ): ArtifactWalkState => ({
    queryLength: 5,
    answerStatus: "idle",
    hasNextPage: true,
    isFetching: false,
    isFetchingNextPage: false,
    loadedPages: 1,
    matchCount: 0,
    ...over,
  })

  it("walks while a live search still has pages and empty slots", () => {
    expect(shouldWalkArtifactPage(walking())).toBe(true)
  })

  // The regression. In all-agents mode ONE page-step issues one request PER
  // AGENT, so an unbounded walk on an account with ~100 agents fired thousands
  // of concurrent requests (measured: 5,985 in 66s, still climbing at page 53)
  // and starved the Ditto answer stream until it failed with
  // ERR_CONNECTION_CLOSED. Drive the predicate exactly as the effect does and
  // assert it terminates. A backend that always reports another page — which is
  // what the real one did — must not keep it going.
  it("stops after a bounded number of pages even if pages never run out", () => {
    let loadedPages = 0
    let steps = 0
    while (shouldWalkArtifactPage(walking({ loadedPages }))) {
      loadedPages += 1
      steps += 1
      expect(steps).toBeLessThanOrEqual(MAX_ARTIFACT_PAGE_STEPS)
    }
    expect(steps).toBe(MAX_ARTIFACT_PAGE_STEPS)
    expect(loadedPages).toBe(MAX_ARTIFACT_PAGE_STEPS)
  })

  it("stops once the rendered list is already full", () => {
    expect(shouldWalkArtifactPage(walking({ matchCount: 12 }))).toBe(false)
  })

  // The answer stream and these requests share one connection pool, and the
  // answer is what the user pressed Enter for.
  it("yields the connection pool while Ditto is answering", () => {
    expect(shouldWalkArtifactPage(walking({ answerStatus: "working" }))).toBe(
      false
    )
    expect(shouldWalkArtifactPage(walking({ answerStatus: "ready" }))).toBe(
      true
    )
  })

  it("stays idle without a search, without pages, or mid-flight", () => {
    expect(shouldWalkArtifactPage(walking({ queryLength: 1 }))).toBe(false)
    expect(shouldWalkArtifactPage(walking({ hasNextPage: false }))).toBe(false)
    expect(shouldWalkArtifactPage(walking({ isFetching: true }))).toBe(false)
    expect(shouldWalkArtifactPage(walking({ isFetchingNextPage: true }))).toBe(
      false
    )
  })
})
