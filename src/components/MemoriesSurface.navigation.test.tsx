import {
  registerSurfaceLeaveGuard,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import { createMemo, Loading, Show } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"
import MemoriesSurface from "./MemoriesSurface"
import {
  activeSubjectData,
  requestSubjectView,
  setActiveSubject,
  setMemoriesTab,
} from "@/hooks/useHomeScreen"

const mocks = vi.hoisted(() => ({
  activeSubject: null as null | { id: string; name: string },
  activeKgId: "" as string | undefined,
  activeTab: "subjects" as "map" | "subjects" | "insights",
  desktop: false,
  subjectsRequest: null as Promise<string> | null,
  memoryCount: 1,
  totalSubjects: 1,
  openFiles: vi.fn(),
  openMainAgent: vi.fn(),
  openMemories: vi.fn(),
  openSettings: vi.fn(),
  refetch: vi.fn(),
  selectWorkspace: vi.fn(),
  setActiveSubject: vi.fn(),
  setMemoriesTab: vi.fn(),
  track: vi.fn(),
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/components/memories/AboutYouView", () => ({
  default: () => <div>About you view</div>,
}))

vi.mock("@/components/memories/AtlasPipeline", () => ({
  default: () => <div>Atlas pipeline</div>,
}))

vi.mock("@/components/memories/InsightsView", () => ({
  default: () => <div>Insights view</div>,
}))

vi.mock("@/components/memories/MemoryGraphOverview", () => ({
  default: () => <div>Memory map</div>,
}))

vi.mock("@/components/SidebarErrorBoundary", () => ({
  SidebarErrorBoundary: (props: { children: unknown }) => props.children,
}))

vi.mock("@/components/SubjectSurface", () => {
  const SubjectList = () => {
    if (!mocks.subjectsRequest) return <div>Subjects loaded</div>
    const subjects = createMemo(() => mocks.subjectsRequest!)
    return <div>{subjects()}</div>
  }
  return {
    SubjectBrowser: (props: { onBack?: () => void }) => (
      <div>
        <div>Subject browser</div>
        <Show when={activeSubjectData()} fallback={<SubjectList />}>
          <button type="button" onClick={props.onBack}>
            All memories
          </button>
        </Show>
      </div>
    ),
  }
})

vi.mock("@/components/shell/ProfileMenu", () => ({
  default: () => <button type="button">Profile</button>,
}))

vi.mock("@/components/ui/ErrorState", () => ({
  default: () => <div>Memory error</div>,
}))

vi.mock("@/components/memories/decisions/DecisionsView", () => ({
  default: () => <div>Decisions view</div>,
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.activeKgId,
}))

vi.mock("@/hooks/useAtlasStatus", () => ({
  useAtlasStatus: () => ({
    isError: () => false,
    isLoading: () => false,
    refetch: mocks.refetch,
    status: () => ({ edgeCount: 0, totalSubjects: mocks.totalSubjects }),
  }),
}))

vi.mock("@/hooks/useMemoryCount", () => ({
  useMemoryCount: () => ({
    count: mocks.memoryCount,
    loading: false,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      displayName: "Alan Gothard",
      email: "alan@example.com",
    }),
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.desktop,
}))

const mainGraph = {
  alias: "main",
  kgID: "",
  isMain: true,
  appID: "",
  canRead: true,
  canWrite: true,
  name: "",
  owned: false,
}

const teamGraph = {
  ...mainGraph,
  alias: "@team",
  kgID: "app_team_user",
  isMain: false,
  appID: "team",
  name: "Team Graph",
  owned: true,
}

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => mainGraph,
    error: () => null,
    isPending: () => false,
    selectWorkspace: mocks.selectWorkspace,
    workspaces: () => [mainGraph, teamGraph],
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openFiles: mocks.openFiles,
    openMainAgent: mocks.openMainAgent,
    openMemories: mocks.openMemories,
    openSettings: mocks.openSettings,
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

describe("MemoriesSurface V2 navigation", () => {
  afterEach(() => {
    mocks.activeSubject = null
    mocks.activeKgId = ""
    setMemoriesTab("subjects")
    setActiveSubject(null)
    mocks.subjectsRequest = null
    mocks.desktop = false
    mocks.memoryCount = 1
    mocks.totalSubjects = 1
    mocks.openMemories.mockReset()
    setTestFlags({})
    vi.clearAllMocks()
  })

  it("offers About you from the memories list only with the memory_facts flag", async () => {
    setMemoriesTab("subjects")
    const first = render(() => <MemoriesSurface />)
    expect(screen.queryByRole("button", { name: "About you" })).toBeNull()
    first.unmount()

    setTestFlags({ memory_facts: true })
    render(() => <MemoriesSurface />)
    await fireEvent.click(screen.getByRole("button", { name: "About you" }))
    expect(mocks.openMemories).toHaveBeenCalledWith("facts")
  })

  it("offers Decisions only in a space", async () => {
    setMemoriesTab("subjects")
    const personal = render(() => <MemoriesSurface />)
    expect(screen.queryByRole("button", { name: "Decisions" })).toBeNull()
    personal.unmount()

    mocks.activeKgId = "app_team_user"
    render(() => <MemoriesSurface />)
    await fireEvent.click(screen.getByRole("button", { name: "Decisions" }))
    expect(mocks.openMemories).toHaveBeenCalledWith("decisions")
  })

  it("leaves Decisions when no space is active", () => {
    setMemoriesTab("decisions")
    render(() => <MemoriesSurface />)
    expect(mocks.openMemories).toHaveBeenCalledWith("subjects")
  })

  it("shows Decisions without the subject graph, and Back returns to Memories", async () => {
    mocks.activeKgId = "app_team_user"
    mocks.totalSubjects = 0
    mocks.memoryCount = 0
    setMemoriesTab("decisions")
    render(() => <MemoriesSurface />)

    expect(
      screen.getByRole("heading", { name: "Decisions" })
    ).toBeInTheDocument()
    expect(await screen.findByText("Decisions view")).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Back to memories" })
    )
    expect(mocks.openMemories).toHaveBeenCalledWith("subjects")
  })

  it("shows About you without the subject graph, and Back returns to Memories", async () => {
    setTestFlags({ memory_facts: true })
    mocks.totalSubjects = 0
    mocks.memoryCount = 0
    setMemoriesTab("facts")
    render(() => <MemoriesSurface />)

    expect(
      screen.getByRole("heading", { name: "About you" })
    ).toBeInTheDocument()
    expect(screen.getByText("About you view")).toBeInTheDocument()
    expect(screen.queryByText("Atlas pipeline")).toBeNull()
    expect(mocks.openMemories).not.toHaveBeenCalled()

    await fireEvent.click(
      screen.getByRole("button", { name: "Back to memories" })
    )
    expect(mocks.openMemories).toHaveBeenCalledWith("subjects")
  })

  it("sends a remembered About you tab back to the list when the flag is off", () => {
    setMemoriesTab("facts")
    render(() => <MemoriesSurface />)
    expect(mocks.openMemories).toHaveBeenCalledWith("subjects")
  })

  it("renders the subjects browser when the subjects route has no selection", async () => {
    setMemoriesTab("subjects")
    render(() => <MemoriesSurface />)
    expect(screen.getByText("Subject browser")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Knowledge graphs" })
    ).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Back to Files" }))
    expect(mocks.openFiles).toHaveBeenCalledWith({ workspaceId: null })
  })

  it.each([true, false])(
    "returns keyboard focus to the subjects heading on desktop=%s",
    async (desktop) => {
      mocks.desktop = desktop
      requestSubjectView({ id: "library-subject", name: "Project notes" })
      render(() => <MemoriesSurface />)
      const back = screen.getByRole("button", { name: "All memories" })
      back.focus()
      await fireEvent.click(back)
      expect(activeSubjectData()).toBeNull()
      expect(screen.getByRole("heading", { name: "Memories" })).toHaveFocus()
      expect(screen.getByText("Subject browser")).toBeInTheDocument()
    }
  )

  it("keeps the return heading connected and focused while the subjects query suspends", async () => {
    let resolveSubjects!: (value: string) => void
    mocks.subjectsRequest = new Promise((resolve) => {
      resolveSubjects = resolve
    })
    requestSubjectView({ id: "library-subject", name: "Project notes" })
    render(() => (
      <Loading fallback={<div>Entire surface loading</div>}>
        <MemoriesSurface />
      </Loading>
    ))
    const heading = screen.getByRole("heading", { name: "Memories" })
    const back = screen.getByRole("button", { name: "All memories" })
    back.focus()
    await fireEvent.click(back)
    expect(heading).toBeInTheDocument()
    expect(heading).toHaveFocus()
    expect(screen.queryByText("Entire surface loading")).toBeNull()
    resolveSubjects("Subjects ready")
    expect(await screen.findByText("Subjects ready")).toBeInTheDocument()
    expect(heading).toHaveFocus()
  })

  it("renders a requested subject instead of the graph directory", () => {
    requestSubjectView({ id: "library-subject", name: "Project notes" })
    render(() => <MemoriesSurface />)
    expect(screen.getByText("Subject browser")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Knowledge graphs" })
    ).not.toBeInTheDocument()
  })

  // DITTO-2129: the link names the tab it opens.
  it("links the memory view to Spaces & sharing by that name", async () => {
    setMemoriesTab("map")
    render(() => <MemoriesSurface />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Spaces & sharing" })
    )

    expect(mocks.openSettings).toHaveBeenCalledWith("groups")
  })

  it("returns from Graph to Memories instead of Files", async () => {
    setMemoriesTab("map")
    render(() => <MemoriesSurface />)

    expect(screen.getByRole("heading", { name: "Graph" })).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open graph" })
    ).not.toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Back to memories" })
    )

    expect(mocks.openMemories).toHaveBeenCalledWith("subjects")
    expect(mocks.openFiles).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    "keeps map Back navigation and focus together when a guard allows=%s",
    async (allowed) => {
      setMemoriesTab("map")
      mocks.openMemories.mockImplementation((tab) =>
        runAfterSurfaceLeave(() => setMemoriesTab(tab))
      )
      let approve!: (value: boolean) => void
      const decision = new Promise<boolean>((resolve) => {
        approve = resolve
      })
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => decision,
      })
      try {
        render(() => <MemoriesSurface />)
        const back = screen.getByRole("button", { name: "Back to memories" })
        back.focus()
        await fireEvent.click(back)
        expect(back).toHaveFocus()
        expect(
          screen.getByRole("heading", { name: "Graph" })
        ).toBeInTheDocument()
        approve(allowed)
        await decision
        if (allowed) {
          await waitFor(() =>
            expect(
              screen.getByRole("heading", { name: "Memories" })
            ).toHaveFocus()
          )
        } else {
          expect(back).toHaveFocus()
          expect(
            screen.getByRole("heading", { name: "Graph" })
          ).toBeInTheDocument()
        }
      } finally {
        unregister()
      }
    }
  )

  it("mounts the graph while saved memories await their first subjects", async () => {
    setMemoriesTab("map")
    mocks.totalSubjects = 0
    mocks.memoryCount = 704
    render(() => <MemoriesSurface />)

    expect(await screen.findByText("Memory map")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Start a chat" })
    ).not.toBeInTheDocument()
  })

  it("offers a first chat when the graph has no saved memories", () => {
    setMemoriesTab("map")
    mocks.totalSubjects = 0
    mocks.memoryCount = 0
    render(() => <MemoriesSurface />)

    expect(
      screen.getByRole("button", { name: "Start a chat" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Memory map")).not.toBeInTheDocument()
  })
})
