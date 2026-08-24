import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import {
  enqueueActivityIslandNotification,
  resetActivityIslandNotificationsForTests,
} from "@/lib/activityIslandNotifications"
import V2ActivityIsland from "./V2ActivityIsland"
import {
  selectV2Card,
  setV2CardAttentionCount,
  showV2Cards,
  showV2Chat,
  v2CardSurfaceView,
} from "./v2CardSurfaceState"

const mocks = vi.hoisted(() => ({
  count: vi.fn(() => 0),
  genUIEnabled: vi.fn(() => true),
  requestAgentTasks: vi.fn(),
  sessions: vi.fn<() => Session[]>(() => []),
  setActiveThreadId: vi.fn(),
  setMainSurface: vi.fn(),
  runtime: "web" as "web" | "native-ios",
  presentationMode: "software" as "software" | "physical" | "resolving",
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: mocks.count }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => mocks.genUIEnabled,
}))

vi.mock("@/lib/activityIslandDevice", () => ({
  activityIslandPresentationMode: () => mocks.presentationMode,
  getActivityIslandDeviceContext: () => ({
    runtime: mocks.runtime,
    isNative: mocks.runtime === "native-ios",
    safeAreaAware: mocks.runtime === "native-ios",
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "chat",
  setMainSurface: mocks.setMainSurface,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openAgentTasks: mocks.requestAgentTasks,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sessions: mocks.sessions,
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))

afterEach(() => {
  showV2Chat()
  setV2CardAttentionCount(0)
  mocks.count.mockReturnValue(0)
  mocks.genUIEnabled.mockReturnValue(true)
  mocks.sessions.mockReturnValue([])
  mocks.setActiveThreadId.mockClear()
  mocks.setMainSurface.mockClear()
  mocks.requestAgentTasks.mockClear()
  mocks.runtime = "web"
  mocks.presentationMode = "software"
  resetActivityIslandNotificationsForTests()
  vi.useRealTimers()
})

describe("V2ActivityIsland", () => {
  it("opens the Cards surface even when the queue is empty", async () => {
    const { container } = render(() => <V2ActivityIsland />)

    const toggle = screen.getByRole("button", { name: "Show cards" })
    expect(toggle).toBeEnabled()
    expect(toggle).not.toHaveClass("has-count")
    expect(
      container.querySelector('[data-v2-icon="card-stack-check"]')
    ).toHaveAttribute("data-v2-provided-icon", "cards-folder-stack-check")
    expect(screen.queryByText("@ditto")).not.toBeInTheDocument()
    expect(container.querySelector(".v2-island-toggle")).toBeNull()
    expect(container.querySelector(".v2-island-panel")).toBeNull()

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("cards")
    expect(toggle).toHaveAccessibleName("Show chat")
  })

  it("grows into a count pill and toggles the real card surface", async () => {
    setV2CardAttentionCount(3)
    render(() => <V2ActivityIsland />)

    const toggle = screen.getByRole("button", {
      name: "Show 3 cards available",
    })
    expect(toggle).toHaveClass("has-count")
    expect(screen.getByText("3")).toBeInTheDocument()

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("cards")
    expect(toggle).toHaveAccessibleName("Show chat")
    expect(toggle).toHaveClass("is-active")

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("chat")
  })

  it("hides the Cards control when Gen UI is disabled", () => {
    mocks.genUIEnabled.mockReturnValue(false)
    setV2CardAttentionCount(3)

    render(() => <V2ActivityIsland />)

    expect(screen.queryByRole("button")).not.toBeInTheDocument()
    expect(screen.queryByText("3")).not.toBeInTheDocument()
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
    expect(container.querySelector(".v2-card-indicator-toggle")).toBeNull()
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

  it("keeps the checked-card control while a software notification grows", async () => {
    vi.useFakeTimers()
    mocks.runtime = "native-ios"
    enqueueActivityIslandNotification({
      id: "notification-growing",
      kind: "friend_request",
      eyebrow: "Friends",
      title: "Ada sent a friend request",
      body: "Tap to review",
    })

    const { container } = render(() => <V2ActivityIsland />)
    const notification = container.querySelector(".v2-island-notification")

    expect(
      screen.getByRole("button", { name: "Show cards" })
    ).toBeInTheDocument()
    expect(notification).toHaveAttribute("data-island-phase", "growing")
    expect(screen.getByText("Ada sent a friend request")).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(2_000)

    expect(notification).toHaveAttribute("data-island-phase", "preview")
  })

  it("keeps an opened notification until the user explicitly dismisses it", async () => {
    vi.useFakeTimers()
    mocks.runtime = "native-ios"
    enqueueActivityIslandNotification({
      id: "notification-persistent",
      kind: "friend_request",
      eyebrow: "Friends",
      title: "Ada sent a friend request",
      body: "Tap to review",
      actionLabel: "Review request",
    })

    render(() => <V2ActivityIsland />)
    await fireEvent.click(
      screen.getByRole("button", { name: /Open notification/ })
    )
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
    enqueueActivityIslandNotification({
      id: "notification-timeout",
      kind: "friend_request",
      eyebrow: "Friends",
      title: "Ada sent a friend request",
      body: "Tap to review",
    })

    render(() => <V2ActivityIsland />)
    await vi.advanceTimersByTimeAsync(8_000)

    expect(
      screen.queryByText("Ada sent a friend request")
    ).not.toBeInTheDocument()
  })

  it("rehydrates the selected Search card as the active conversation", () => {
    mocks.sessions.mockReturnValue([
      {
        id: "search-card-1",
        type: "chat",
        title: "Search",
        status: "active",
        pinned: false,
        metadata: { searchCard: { version: 1, state: "active" } },
        createdAt: "2026-08-21T00:00:00.000Z",
        updatedAt: "2026-08-21T00:00:00.000Z",
      },
    ])
    showV2Cards()
    selectV2Card("search-card-1")

    render(() => <V2ActivityIsland />)

    expect(mocks.setMainSurface).toHaveBeenCalledWith("chat")
    expect(mocks.setActiveThreadId).toHaveBeenCalledWith("search-card-1")
  })
})
