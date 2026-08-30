import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  enqueueActivityIslandNotification,
  resetActivityIslandNotificationsForTests,
} from "@/lib/activityIslandNotifications"
import V2ActivityIsland from "./V2ActivityIsland"
import {
  resetV2NotificationsForTest,
  upsertV2Notification,
  v2NotificationsPopoverOpen,
} from "./v2Notifications"
import {
  showV2Chat,
  v2CardReturnTarget,
  v2CardSurfaceView,
} from "./v2CardSurfaceState"
import { mainSurface, setMainSurface } from "@/hooks/useHomeScreen"

const mocks = vi.hoisted(() => ({
  flags: { gen_ui: true, notifications: false } as Record<string, boolean>,
  count: vi.fn(() => 0),
  requestAgentTasks: vi.fn(),
  runtime: "web" as "web" | "native-ios",
  presentationMode: "software" as "software" | "physical" | "resolving",
  activeThreadID: null as string | null,
  setActiveThreadId: vi.fn((threadID: string | null) => {
    mocks.activeThreadID = threadID
  }),
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: mocks.count }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () => mocks.flags[key] ?? false,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadID,
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))

// The popover's task rows can switch workspace before opening a detail. These
// bell tests exercise only visibility/focus, so keep that directory inert and
// avoid requiring the full authenticated query-provider stack.
vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => undefined,
    workspaces: () => [],
    selectWorkspace: vi.fn(),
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

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openAgentTasks: mocks.requestAgentTasks,
  }),
}))

afterEach(() => {
  resetV2NotificationsForTest()
  resetActivityIslandNotificationsForTests()
  mocks.flags = { gen_ui: true, notifications: false }
  mocks.count.mockReturnValue(0)
  mocks.requestAgentTasks.mockClear()
  mocks.runtime = "web"
  mocks.presentationMode = "software"
  vi.useRealTimers()
  mocks.activeThreadID = null
  mocks.setActiveThreadId.mockClear()
  showV2Chat()
  setMainSurface("new-chat")
})
describe("V2ActivityIsland", () => {
  it("is the notification bell and toggles the popover", async () => {
    render(() => <V2ActivityIsland />)

    const bell = screen.getByRole("button", { name: "Notifications" })
    expect(bell).toBeEnabled()
    expect(bell).not.toHaveClass("has-count")

    await fireEvent.click(bell)
    expect(v2NotificationsPopoverOpen()).toBe(true)
    expect(screen.getByText("You're all caught up")).toBeInTheDocument()

    await fireEvent.click(bell)
    expect(v2NotificationsPopoverOpen()).toBe(false)
  })

  it("shows the unread count and lists entries in the popover", async () => {
    upsertV2Notification({
      id: "n1",
      kind: "agent_job",
      title: "Nightly digest",
      body: "Task completed",
      timestamp: Date.now(),
    })
    render(() => <V2ActivityIsland />)

    const bell = screen.getByRole("button", {
      name: "Notifications, 1 unread",
    })
    expect(bell).toHaveClass("has-count")

    await fireEvent.click(bell)
    expect(screen.getByText("Nightly digest")).toBeInTheDocument()
    expect(screen.getByText("Task completed")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "View all" })).toBeInTheDocument()
  })

  it("routes View all to the full inbox and preserves its return target", async () => {
    mocks.activeThreadID = "slack-launch-week"
    setMainSurface("search")
    render(() => <V2ActivityIsland />)

    await fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    const viewAll = screen.getByRole("button", { name: "View all" })

    // A semantic, named button gives keyboard and assistive-technology users
    // the same activation contract as a pointer click.
    expect(viewAll.tagName).toBe("BUTTON")
    viewAll.focus()
    expect(document.activeElement).toBe(viewAll)
    await fireEvent.click(viewAll)

    expect(v2NotificationsPopoverOpen()).toBe(false)
    expect(v2CardSurfaceView()).toBe("cards")
    expect(mainSurface()).toBe("chat")
    expect(mocks.setActiveThreadId).toHaveBeenCalledWith(null)
    expect(v2CardReturnTarget()).toEqual({
      threadId: "slack-launch-week",
      surface: "search",
    })
  })

  // Escape handling from #2359 — kept verbatim; it does not touch the flag
  // mock, so it works unchanged against the flag-aware version below.
  it("closes on Escape and returns focus to the bell", async () => {
    render(() => <V2ActivityIsland />)

    const bell = screen.getByRole("button", { name: "Notifications" })
    await fireEvent.click(bell)
    expect(v2NotificationsPopoverOpen()).toBe(true)
    expect(
      screen.getByRole("dialog", { name: "Notifications" })
    ).toBeInTheDocument()

    await fireEvent.keyDown(document, { key: "Escape" })
    expect(v2NotificationsPopoverOpen()).toBe(false)
    expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull()
    expect(document.activeElement).toBe(bell)
  })

  it("ignores non-Escape keys while open", async () => {
    render(() => <V2ActivityIsland />)

    await fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    await fireEvent.keyDown(document, { key: "Enter" })
    expect(v2NotificationsPopoverOpen()).toBe(true)
  })

  it("renders no bell when both flags are off", () => {
    mocks.flags = { gen_ui: false, notifications: false }
    const { container } = render(() => <V2ActivityIsland />)
    expect(container.querySelector("button")).toBeNull()
  })

  it("shows the bell for a notifications-only user", () => {
    mocks.flags = { gen_ui: false, notifications: true }
    render(() => <V2ActivityIsland />)
    expect(
      screen.getByRole("button", { name: "Notifications" })
    ).toBeInTheDocument()
  })

  it("extends running work below a physical Dynamic Island", async () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"
    mocks.count.mockReturnValue(1)

    const { container } = render(() => <V2ActivityIsland />)

    expect(
      screen.getByRole("button", { name: "Notifications" })
    ).toBeInTheDocument()
    expect(container.querySelector(".v2-island-anchor")).toHaveClass(
      "has-foreground-activity"
    )
    expect(container.querySelector(".v2-island-task-activity")).toHaveAttribute(
      "data-island-presentation",
      "physical"
    )
    expect(
      container.querySelector(".v2-island-task-compact-ink")
    ).toBeInTheDocument()
    expect(
      container.querySelector(".v2-island-task-expanded-ink")
    ).toBeInTheDocument()
    expect(screen.getByText("Working")).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Open activity for 1 running task" })
    )

    expect(screen.getByText("1 task running")).toBeInTheDocument()
    expect(screen.queryByText("Background work")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Collapse task activity" })
    ).toBeNull()
    expect(
      screen.getByRole("region", { name: "Running task activity" })
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Open tasks" }))

    expect(mocks.requestAgentTasks).toHaveBeenCalledOnce()
  })

  it("keeps the notification bell active beside an idle physical island", async () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"

    const { container } = render(() => <V2ActivityIsland />)

    const bell = screen.getByRole("button", { name: "Notifications" })
    expect(bell).toBeEnabled()
    expect(container.querySelector(".v2-island-anchor")).not.toHaveClass(
      "has-foreground-activity"
    )
    expect(container.querySelector(".v2-island-task-activity")).toBeNull()

    await fireEvent.click(bell)
    expect(v2NotificationsPopoverOpen()).toBe(true)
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
    expect(container.querySelector(".v2-island-task-activity")).toBeNull()
    const bell = screen.getByRole("button", { name: "Notifications" })
    expect(bell).toBeEnabled()
    expect(container.querySelector(".v2-island-notification")).toHaveAttribute(
      "data-island-presentation",
      "physical"
    )
    expect(
      container.querySelector(".v2-island-physical-bridge")
    ).toBeInTheDocument()
    expect(screen.getByText("File shared")).toBeInTheDocument()
    expect(screen.queryByText("Ada shared a file")).toBeNull()
    expect(screen.queryByText("Project notes")).toBeNull()
    expect(container.querySelector(".v2-island-ripple-edge")).toBeNull()

    await fireEvent.click(bell)
    expect(v2NotificationsPopoverOpen()).toBe(true)
    await fireEvent.click(bell)
    expect(v2NotificationsPopoverOpen()).toBe(false)

    await fireEvent.click(
      screen.getByRole("button", { name: /Open notification/ })
    )
    expect(v2NotificationsPopoverOpen()).toBe(false)
    expect(screen.getByText("Ada shared a file")).toBeInTheDocument()
    expect(screen.getByText("Project notes")).toBeInTheDocument()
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

  it("keeps the notification control while a software notification grows", async () => {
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
      screen.getByRole("button", { name: "Notifications" })
    ).toBeInTheDocument()
    expect(notification).toHaveAttribute("data-island-phase", "growing")
    expect(screen.getByText("Friend request")).toBeInTheDocument()
    expect(screen.queryByText("Ada sent a friend request")).toBeNull()
    expect(screen.queryByText("Tap to review")).toBeNull()
    expect(container.querySelector(".v2-island-ripple-edge")).toBeNull()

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

  it("dismisses an expanded notification when tapped outside", async () => {
    mocks.runtime = "native-ios"
    enqueueActivityIslandNotification({
      id: "notification-outside-tap",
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

    const detail = screen.getByText("Tap to review")
    await fireEvent.pointerDown(detail)
    expect(screen.getByText("Ada sent a friend request")).toBeInTheDocument()

    await fireEvent.pointerDown(document.body)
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
    expect(screen.getByText("Friend request")).toBeInTheDocument()
    await vi.advanceTimersByTimeAsync(8_000)

    expect(screen.queryByText("Friend request")).not.toBeInTheDocument()
  })
})
