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

const mocks = vi.hoisted(() => ({
  genUIEnabled: vi.fn(() => true),
  runtime: "web" as "web" | "native-ios",
  presentationMode: "software" as "software" | "physical" | "resolving",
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
afterEach(() => {
  resetV2NotificationsForTest()
  mocks.genUIEnabled.mockReturnValue(true)
  mocks.runtime = "web"
  mocks.presentationMode = "software"
  resetActivityIslandNotificationsForTests()
  vi.useRealTimers()
})

describe("V2ActivityIsland", () => {
  it("is the notification bell and toggles the popover", async () => {
    render(() => <V2ActivityIsland />)

    const bell = screen.getByRole("button", { name: "Notifications" })
    expect(bell).toBeEnabled()
    expect(bell).not.toHaveClass("has-count")

    await fireEvent.click(bell)
    expect(v2NotificationsPopoverOpen()).toBe(true)
    // The empty state invites rather than dead-ends.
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

  it("renders nothing without the gen_ui flag", () => {
    mocks.genUIEnabled.mockReturnValue(false)
    const { container } = render(() => <V2ActivityIsland />)
    expect(container.querySelector("button")).toBeNull()
  })

  it("reveals a native iOS notification and runs its contextual action", async () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"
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
})
