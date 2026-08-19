import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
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
  presentationMode: "software" as "software" | "physical" | "resolving",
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
  activityIslandPresentationMode: () => mocks.presentationMode,
  getActivityIslandDeviceContext: () => ({
    runtime: mocks.runtime,
    isNative: mocks.runtime === "native-ios",
    safeAreaAware: mocks.runtime === "native-ios",
  }),
}))

describe("V2ActivityIsland", () => {
  beforeEach(() => {
    mocks.runtime = "web"
    mocks.presentationMode = "software"
    mocks.count.mockReturnValue(0)
    resetActivityIslandNotificationsForTests()
    showV2Chat()
    setV2CardAttentionCount(0)
    mocks.genUIEnabled.mockReturnValue(true)
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("renders a software activity pill without camera or sensor hardware", () => {
    const { container } = render(() => <V2ActivityIsland />)

    const anchor = container.querySelector(".v2-island-anchor")
    expect(anchor).toHaveAttribute("data-device-context", "web")
    expect(anchor).toHaveAttribute("data-island-presentation", "software")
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

  it("extends running work below a physical Dynamic Island", async () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"
    mocks.count.mockReturnValue(1)
    setV2CardAttentionCount(3)

    const { container } = render(() => <V2ActivityIsland />)

    expect(container.querySelector(".v2-island-toggle")).toBeNull()
    expect(container.querySelector(".v2-island-anchor")).toHaveClass(
      "has-foreground-activity"
    )
    expect(container.querySelector(".v2-island-task-activity")).toHaveAttribute(
      "data-island-presentation",
      "physical"
    )
    expect(
      container.querySelector(".v2-island-physical-bridge")
    ).toBeInTheDocument()
    expect(screen.getByText("Working")).toBeInTheDocument()
    expect(screen.queryByText("3")).not.toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Open activity for 1 running task" })
    )

    expect(screen.getByText("1 task running")).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Open tasks" }))

    expect(mocks.requestAgentTasks).toHaveBeenCalledOnce()
  })

  it("leaves the physical island idle when there is no running work", () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"

    const { container } = render(() => <V2ActivityIsland />)

    expect(container.querySelector(".v2-island-toggle")).toBeNull()
    expect(container.querySelector(".v2-island-anchor")).not.toHaveClass(
      "has-foreground-activity"
    )
    expect(container.querySelector(".v2-island-task-activity")).toBeNull()
  })

  it("reveals a native iOS notification and runs its contextual action", async () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"
    mocks.count.mockReturnValue(1)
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
      "is-physical"
    )
    expect(container.querySelector(".v2-island-anchor")).not.toHaveClass(
      "has-foreground-activity"
    )
    expect(container.querySelector(".v2-island-toggle")).toBeNull()
    expect(container.querySelector(".v2-island-panel")).toBeNull()
    expect(container.querySelector(".v2-island-task-activity")).toBeNull()
    expect(container.querySelector(".v2-island-notification")).toHaveAttribute(
      "data-island-presentation",
      "physical"
    )
    expect(
      container.querySelector(".v2-island-physical-bridge")
    ).toBeInTheDocument()
    expect(screen.getByText("Project notes")).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: /Open notification/ })
    )
    await fireEvent.click(screen.getByRole("button", { name: "View file" }))

    expect(onAction).toHaveBeenCalledOnce()
    expect(screen.queryByText("Project notes")).not.toBeInTheDocument()
    expect(container.querySelector(".v2-island-anchor")).toHaveClass(
      "has-foreground-activity"
    )
    expect(
      container.querySelector(".v2-island-task-activity")
    ).toBeInTheDocument()
    expect(screen.getByText("Working")).toBeInTheDocument()
  })

  it("shows the notification preview while the ink grows, then stabilizes", async () => {
    vi.useFakeTimers()
    mocks.runtime = "native-ios"
    mocks.presentationMode = "software"
    enqueueActivityIslandNotification({
      id: "notification-growing",
      kind: "friend_request",
      eyebrow: "Friends",
      title: "Ada sent a friend request",
      body: "Tap to review",
    })

    const { container } = render(() => <V2ActivityIsland />)
    const notification = container.querySelector(".v2-island-notification")

    expect(notification).toHaveAttribute("data-island-phase", "growing")
    expect(screen.getByText("Ada sent a friend request")).toBeInTheDocument()
    expect(screen.getByText("Tap to review")).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(1_999)

    expect(notification).toHaveAttribute("data-island-phase", "growing")

    await vi.advanceTimersByTimeAsync(1)

    expect(notification).toHaveAttribute("data-island-phase", "preview")
  })

  it("keeps an opened notification until the user explicitly dismisses it", async () => {
    vi.useFakeTimers()
    mocks.runtime = "native-ios"
    mocks.presentationMode = "software"
    enqueueActivityIslandNotification({
      id: "notification-persistent",
      kind: "friend_request",
      eyebrow: "Friends",
      title: "Ada sent a friend request",
      body: "Tap to review",
      actionLabel: "Review request",
    })

    const { container } = render(() => <V2ActivityIsland />)
    await fireEvent.click(
      screen.getByRole("button", { name: /Open notification/ })
    )

    expect(container.querySelector(".v2-island-notification")).toHaveAttribute(
      "data-island-phase",
      "expanded"
    )
    expect(
      screen.getByRole("button", { name: "Dismiss notification" })
    ).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(16_000)

    expect(screen.getByText("Ada sent a friend request")).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" })
    )
    expect(
      screen.queryByText("Ada sent a friend request")
    ).not.toBeInTheDocument()
  })

  it("automatically dismisses a notification that remains a preview", async () => {
    vi.useFakeTimers()
    mocks.runtime = "native-ios"
    mocks.presentationMode = "software"
    enqueueActivityIslandNotification({
      id: "notification-timeout",
      kind: "friend_request",
      eyebrow: "Friends",
      title: "Ada sent a friend request",
      body: "Tap to review",
    })

    render(() => <V2ActivityIsland />)
    await vi.advanceTimersByTimeAsync(7_999)
    expect(screen.getByText("Ada sent a friend request")).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(1)
    expect(
      screen.queryByText("Ada sent a friend request")
    ).not.toBeInTheDocument()
  })

  it("keeps software activity state while a notification grows below it", () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "software"
    mocks.count.mockReturnValue(1)
    enqueueActivityIslandNotification({
      id: "notification-2",
      kind: "job_update",
      eyebrow: "Tasks",
      title: "A task changed",
      body: "The notification is independent of the persistent pill.",
    })

    const { container } = render(() => <V2ActivityIsland />)

    expect(screen.getByText("Working")).toBeInTheDocument()
    expect(screen.getByText("A task changed")).toBeInTheDocument()
    expect(container.querySelector(".v2-island-toggle")).toBeInTheDocument()
    expect(container.querySelector(".v2-island-physical-bridge")).toBeNull()
    expect(container.querySelector(".v2-island-notification")).toHaveAttribute(
      "data-island-presentation",
      "software"
    )
    expect(container.querySelector(".v2-island-anchor")).toHaveClass(
      "has-liquid-notification"
    )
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
