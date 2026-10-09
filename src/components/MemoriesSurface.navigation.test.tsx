import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import MemoriesSurface from "./MemoriesSurface"

const mocks = vi.hoisted(() => ({
  activeSubject: null as null | { id: string; name: string },
  activeTab: "subjects" as "map" | "subjects" | "insights",
  desktop: false,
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

vi.mock("@/components/SubjectSurface", () => ({
  SubjectBrowser: (props: {
    desktopFallback?: () => JSX.Element
    listChrome?: JSX.Element
  }) => (
    <div>
      {props.listChrome}
      {mocks.desktop && props.desktopFallback?.()}
      <div>Subject browser</div>
    </div>
  ),
}))

vi.mock("@/components/v2/V2ProfileMenu", () => ({
  default: () => <button type="button">Profile</button>,
}))

vi.mock("@/components/ui/ErrorState", () => ({
  default: () => <div>Memory error</div>,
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

vi.mock("@/hooks/useHomeScreen", () => ({
  activeSubjectData: () => mocks.activeSubject,
  memoriesTab: () => mocks.activeTab,
  setActiveSubject: mocks.setActiveSubject,
  setMemoriesTab: mocks.setMemoriesTab,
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
    mocks.activeTab = "subjects"
    mocks.desktop = false
    mocks.memoryCount = 1
    mocks.totalSubjects = 1
    vi.clearAllMocks()
  })

  it("renders Memories as a folder of unopened graph files", async () => {
    render(() => <MemoriesSurface />)

    expect(
      screen.getByRole("button", { name: "Back to Files" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "Files or Memories" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search graphs" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Knowledge graphs" })
    ).toBeInTheDocument()

    const graphButton = screen.getByRole("button", { name: "Open Main Memory" })
    expect(
      graphButton.querySelector(".v2-memory-file-thumbnail")
    ).toBeInTheDocument()
    expect(
      graphButton.querySelector(".v2-storage-folder-label")
    ).not.toBeInTheDocument()
    expect(graphButton).not.toHaveClass("v2-storage-folder")
    await fireEvent.click(graphButton)

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(mainGraph)
    expect(mocks.openMemories).toHaveBeenCalledWith("map")
  })

  it("renders a requested subject instead of the graph directory", () => {
    mocks.activeSubject = { id: "library-subject", name: "Project notes" }
    render(() => <MemoriesSurface />)
    expect(screen.getByText("Subject browser")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Knowledge graphs" })
    ).not.toBeInTheDocument()
  })

  it("uses the folder-share icon for unopened graph sharing", async () => {
    mocks.desktop = true
    render(() => <MemoriesSurface />)

    expect(screen.getByText("Main Memory")).toBeInTheDocument()
    expect(screen.getByText("Team Graph")).toBeInTheDocument()
    expect(screen.getByText("1 subject")).toBeInTheDocument()

    const shareButton = screen.getByRole("button", { name: "Share Team Graph" })
    expect(
      shareButton.querySelector('svg path[d^="M18.1574 14.171"]')
    ).toBeInTheDocument()

    await fireEvent.click(shareButton)
    expect(mocks.selectWorkspace).toHaveBeenCalledWith(teamGraph)
    expect(mocks.openSettings).toHaveBeenCalledWith("groups")
  })

  it("returns from Graph to Memories instead of Files", async () => {
    mocks.activeTab = "map"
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

  it("mounts the graph while saved memories await their first subjects", async () => {
    mocks.activeTab = "map"
    mocks.totalSubjects = 0
    mocks.memoryCount = 704
    render(() => <MemoriesSurface />)

    expect(await screen.findByText("Memory map")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Start a chat" })
    ).not.toBeInTheDocument()
  })

  it("offers a first chat when the graph has no saved memories", () => {
    mocks.activeTab = "map"
    mocks.totalSubjects = 0
    mocks.memoryCount = 0
    render(() => <MemoriesSurface />)

    expect(
      screen.getByRole("button", { name: "Start a chat" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Memory map")).not.toBeInTheDocument()
  })
})
