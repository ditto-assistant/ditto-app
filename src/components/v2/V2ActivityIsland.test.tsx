import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2ActivityIsland from "./V2ActivityIsland"
import {
  setV2CardAttentionCount,
  showV2Chat,
  v2CardSurfaceView,
} from "./v2CardSurfaceState"

const mocks = vi.hoisted(() => ({
  count: vi.fn(() => 0),
  genUIEnabled: vi.fn(() => true),
  requestAgentTasks: vi.fn(),
  jobs: [] as unknown[],
}))

// The deck's cards resolve files, actions and job scope through app-wide
// providers. Stubbed so this suite stays about the island.
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "__all__",
  useAgentArtifacts: () => ({
    isPending: false,
    isLoading: false,
    data: { items: [] },
  }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
  rightSidebarOpen: () => false,
  setRightPaneTab: vi.fn(),
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: mocks.count }),
  // The panel is a deck of real cards now, so the island reads the job list.
  useAgentJobsList: () => ({
    isPending: false,
    isLoading: false,
    data: { jobs: mocks.jobs },
  }),
  useAgentJobActions: () => ({
    approveJob: vi.fn(),
    cancelJob: vi.fn(),
    deleteJob: vi.fn(),
  }),
}))

// The island asks a real question when work is running, so it needs the
// composer it dispatches through.
const setMessage = vi.fn()
const handleSubmit = vi.fn(async () => ({ status: "started" as const }))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({ setMessage, handleSubmit }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => mocks.genUIEnabled,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "new-chat",
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openAgentTasks: mocks.requestAgentTasks,
    openMainAgent: vi.fn(),
  }),
}))

vi.mock("@/lib/activityIslandDevice", () => ({
  getActivityIslandDeviceContext: () => ({
    runtime: "web",
    isNative: false,
    safeAreaAware: false,
    hardwareReplica: false,
  }),
}))

afterEach(() => {
  showV2Chat()
  setV2CardAttentionCount(0)
  mocks.genUIEnabled.mockReturnValue(true)
})

describe("V2ActivityIsland", () => {
  it("renders a software activity pill without camera or sensor hardware", () => {
    const { container } = render(() => <V2ActivityIsland />)

    const anchor = container.querySelector(".v2-island-anchor")
    expect(anchor).toHaveAttribute("data-device-context", "web")
    expect(anchor).toHaveAttribute("data-hardware-replica", "false")
    expect(container.querySelector(".v2-island-camera")).toBeNull()
    expect(container.querySelector(".v2-island-sensor")).toBeNull()
    expect(screen.getByText("@ditto")).toBeInTheDocument()
  })

  it("opens real activity content without invoking camera behavior", async () => {
    render(() => <V2ActivityIsland />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Ditto activity" })
    )

    // The panel opens real content, not device chrome. What that content IS
    // is covered by the deck tests below; this suite only asserts the island
    // never reaches for camera/sensor hardware.
    expect(document.getElementById("v2-island-panel")).toBeInTheDocument()
    expect(mocks.requestAgentTasks).not.toHaveBeenCalled()
  })

  it("uses @ditto to toggle the card queue without replacing the shell", async () => {
    setV2CardAttentionCount(3)
    render(() => <V2ActivityIsland />)

    const toggle = screen.getByRole("button", {
      name: "Show 3 cards needing attention",
    })
    expect(screen.getByText("3")).toBeInTheDocument()

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("cards")
    expect(toggle).toHaveAccessibleName("Show chat")

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("chat")
  })

  it("ignores card attention state when the Gen UI flag is off", () => {
    mocks.genUIEnabled.mockReturnValue(false)
    setV2CardAttentionCount(3)

    render(() => <V2ActivityIsland />)

    expect(
      screen.getByRole("button", { name: "Open Ditto activity" })
    ).toBeInTheDocument()
    expect(screen.queryByText("3")).not.toBeInTheDocument()
  })
})

describe("V2ActivityIsland panel", () => {
  it("opens a deck of real cards, not a status sentence", async () => {
    // The panel used to say "Chats is up to date" — a sentence about the
    // absence of information — behind the one piece of always-visible chrome.
    mocks.count.mockReturnValue(1)
    mocks.jobs = [
      {
        id: "j1",
        title: "Delete stale drafts",
        prompt: "Delete stale drafts",
        status: "awaiting_approval",
        createdAt: new Date().toISOString(),
        modelCalls: 0,
        totalTokens: 0,
        runtimeSeconds: 0,
        estimatedCostMillicents: 0,
      },
    ]
    render(() => <V2ActivityIsland />)
    screen.getByRole("button", { name: /activity/i }).click()
    await Promise.resolve()

    expect(document.querySelector(".v2-island-deck")).toBeTruthy()
    expect(screen.getByText(/needs approval/i)).toBeTruthy()
    expect(screen.queryByText(/is up to date/i)).toBeNull()
  })

  it("says nothing rather than filling the panel when nothing needs you", async () => {
    mocks.count.mockReturnValue(0)
    mocks.jobs = []
    render(() => <V2ActivityIsland />)
    screen.getByRole("button", { name: /activity/i }).click()
    await Promise.resolve()

    expect(document.querySelector(".v2-island-deck")).toBeNull()
    expect(screen.getByText(/Nothing needs you right now/i)).toBeTruthy()
  })
})
