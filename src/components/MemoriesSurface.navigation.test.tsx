import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import MemoriesSurface from "./MemoriesSurface"

const mocks = vi.hoisted(() => ({
  activeTab: "subjects" as "map" | "subjects" | "insights",
  desktop: false,
  openFiles: vi.fn(),
  openMainAgent: vi.fn(),
  openMemories: vi.fn(),
  openSettings: vi.fn(),
  refetch: vi.fn(),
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

vi.mock("@/components/memories/MemoryMapView", () => ({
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

vi.mock("@/components/v2/V2FileDirectoryControls", () => ({
  V2StorageGroupSelector: () => (
    <nav aria-label="Files or Memories">
      <button type="button">Files</button>
      <button type="button" aria-pressed="true">
        Memories
      </button>
    </nav>
  ),
  V2FileCategoryTabs: () => (
    <button type="button" aria-label="Filter memories: All">
      Filter
    </button>
  ),
}))

vi.mock("@/components/v2/V2WorkspaceStrip", () => ({
  default: () => <div>Workspace switcher</div>,
}))

vi.mock("@/components/ui/ErrorState", () => ({
  default: () => <div>Memory error</div>,
}))

vi.mock("@/hooks/useAtlasStatus", () => ({
  useAtlasStatus: () => ({
    isError: () => false,
    isLoading: () => false,
    refetch: mocks.refetch,
    status: () => ({ edgeCount: 0, totalSubjects: 1 }),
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
  memoriesTab: () => mocks.activeTab,
  setActiveSubject: mocks.setActiveSubject,
  setMemoriesTab: mocks.setMemoriesTab,
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.desktop,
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

vi.mock("@/lib/v2Shell", () => ({
  isV2AppShell: () => true,
}))

describe("MemoriesSurface V2 navigation", () => {
  afterEach(() => {
    mocks.activeTab = "subjects"
    mocks.desktop = false
    vi.clearAllMocks()
  })

  it("moves from Memories into Graph without the nested switcher stack", async () => {
    render(() => <MemoriesSurface />)

    expect(
      screen.getByRole("button", { name: "Open storage settings" })
    ).toBeInTheDocument()
    const groupSelector = screen.getByRole("navigation", {
      name: "Files or Memories",
    })
    const filterButton = screen.getByRole("button", {
      name: "Filter memories: All",
    })
    expect(groupSelector.parentElement).toBe(filterButton.parentElement)
    expect(screen.getByText("Workspace switcher")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Back to files" })
    ).not.toBeInTheDocument()

    const graphButton = screen.getByRole("button", { name: "Open graph" })
    expect(graphButton).toHaveTextContent("Graph")
    await fireEvent.click(graphButton)

    expect(mocks.openMemories).toHaveBeenCalledWith("map")
  })

  it("uses the real graph as the desktop Memories overview", async () => {
    mocks.desktop = true
    render(() => <MemoriesSurface />)

    expect(
      screen.getByRole("region", { name: "Memory graph overview" })
    ).toBeInTheDocument()
    expect(screen.getByText("1 subject · 0 connections")).toBeInTheDocument()
    expect(await screen.findByText("Memory map")).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Open full graph" })
    )
    expect(mocks.openMemories).toHaveBeenCalledWith("map")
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
})
