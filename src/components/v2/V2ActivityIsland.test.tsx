import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import V2ActivityIsland from "./V2ActivityIsland"
import {
  enqueueActivityIslandNotification,
  resetActivityIslandNotificationsForTests,
} from "@/lib/activityIslandNotifications"
import {
  setV2CardAttentionCount,
  showV2Chat,
  v2CardSurfaceView,
} from "./v2CardSurfaceState"

const mocks = vi.hoisted(() => ({
  count: vi.fn(() => 0),
  genUIEnabled: vi.fn(() => true),
  requestAgentTasks: vi.fn(),
  runtime: "web" as "web" | "native-ios",
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: mocks.count }),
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
    runtime: mocks.runtime,
    isNative: mocks.runtime === "native-ios",
    safeAreaAware: mocks.runtime === "native-ios",
    hardwareReplica: false,
  }),
}))

describe("V2ActivityIsland", () => {
  beforeEach(() => {
    mocks.runtime = "web"
    resetActivityIslandNotificationsForTests()
    showV2Chat()
    setV2CardAttentionCount(0)
    mocks.genUIEnabled.mockReturnValue(true)
    vi.clearAllMocks()
  })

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

    expect(screen.getByText("Chats is up to date")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Message Ditto" })
    ).toBeInTheDocument()
    expect(mocks.requestAgentTasks).not.toHaveBeenCalled()
  })

  it("reveals a native iOS notification and runs its contextual action", async () => {
    mocks.runtime = "native-ios"
    const onAction = vi.fn()
    enqueueActivityIslandNotification({
      id: "notification-1",
      kind: "file_shared",
      eyebrow: "Files",
      title: "Ada shared a file",
      body: "Project notes",
      actionLabel: "View file",
      onAction,
    })

    const { container } = render(() => <V2ActivityIsland />)

    expect(container.querySelector(".v2-island-anchor")).toHaveClass(
      "is-notifying"
    )
    expect(screen.getByText("Project notes")).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "View file" }))

    expect(onAction).toHaveBeenCalledOnce()
    expect(screen.queryByText("Project notes")).not.toBeInTheDocument()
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
