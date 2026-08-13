import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import MemoriesSurface from "./MemoriesSurface"

const mocks = vi.hoisted(() => ({
  activeTab: "subjects" as "map" | "subjects" | "insights",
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
  SubjectBrowser: (props: { listChrome?: JSX.Element }) => (
    <div>
      {props.listChrome}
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
    mocks.activeTab = "subjects"
    vi.clearAllMocks()
  })

  it("opens the active graph's memories without a separate graph picker", async () => {
    render(() => <MemoriesSurface />)

    expect(
      screen.getByRole("button", { name: "Back to files" })
    ).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Memories" })).toBeVisible()
    expect(screen.getByText("Subject browser")).toBeVisible()
    expect(
      screen.queryByRole("heading", { name: "Knowledge graphs" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Your Graph" })
    ).not.toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Back to files" }))
    expect(mocks.openFiles).toHaveBeenCalledWith({ workspaceId: null })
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
