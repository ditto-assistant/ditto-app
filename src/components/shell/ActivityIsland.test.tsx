import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import ActivityControl from "./ActivityIsland"
import { NotificationsPopover } from "../notifications/NotificationsPanel"
import { Portal } from "@solidjs/web"
import { getTopDrawerPortalRoot } from "@/lib/topDrawer"
const ActivityIsland = () => (
  <>
    <ActivityControl />
    <Portal mount={getTopDrawerPortalRoot()}>
      <NotificationsPopover />
    </Portal>
  </>
)
import {
  notificationsPopoverOpen,
  resetNotificationsForTest,
  upsertNotification,
} from "../notifications/notificationList"

const mocks = vi.hoisted(() => ({
  count: vi.fn(() => 0),
  countEnabled: undefined as (() => boolean) | undefined,
  requestAgentTasks: vi.fn(),
  runtime: "web" as "web" | "native-ios",
  presentationMode: "software" as "software" | "physical" | "resolving",
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: (enabled?: () => boolean) => {
    mocks.countEnabled = enabled
    return { count: mocks.count }
  },
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
  useCachedFeature: () => () => false,
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => undefined,
    workspaces: () => [],
    isPending: () => false,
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
  resetNotificationsForTest()
  mocks.count.mockReturnValue(0)
  mocks.requestAgentTasks.mockClear()
  mocks.runtime = "web"
  mocks.presentationMode = "software"
  vi.useRealTimers()
})
describe("ActivityIsland", () => {
  it.each([
    ["software", false],
    ["resolving", false],
    ["physical", true],
  ] as const)(
    "asks for the task count on a %s island: %s",
    (mode, expected) => {
      mocks.presentationMode = mode
      render(() => <ActivityIsland />)
      expect(mocks.countEnabled?.()).toBe(expected)
    }
  )

  it("keeps notifications in the shared header drawer and closes on Escape or outside press", async () => {
    render(() => (
      <header>
        <ActivityIsland />
      </header>
    ))
    const bell = screen.getByRole("button", { name: "Notifications" })
    await fireEvent.click(bell)
    flush()
    expect(document.getElementById("v2-top-drawer-root")).toContainElement(
      screen.getByRole("dialog", { name: "Notifications" })
    )
    await fireEvent.pointerDown(
      screen.getByRole("dialog", { name: "Notifications" })
    )
    flush()
    expect(notificationsPopoverOpen()).toBe(true)
    await fireEvent.keyDown(document, { key: "Escape" })
    flush()
    expect(notificationsPopoverOpen()).toBe(false)
    expect(bell).toHaveFocus()
    await fireEvent.click(bell)
    flush()
    await fireEvent.pointerDown(document.body)
    flush()
    expect(notificationsPopoverOpen()).toBe(false)
  })

  it("is the notification bell and toggles the popover", async () => {
    render(() => <ActivityIsland />)

    const bell = screen.getByRole("button", { name: "Notifications" })
    expect(bell).toBeEnabled()
    expect(bell).not.toHaveClass("has-count")

    await fireEvent.click(bell)
    flush()
    expect(notificationsPopoverOpen()).toBe(true)
    // The drawer's body follows its frame by one task (DITTO-2802).
    expect(await screen.findByText("You're all caught up")).toBeInTheDocument()

    await fireEvent.click(bell)
    flush()
    expect(notificationsPopoverOpen()).toBe(false)
  })

  it("shows the unread count and lists entries in the popover", async () => {
    upsertNotification({
      id: "n1",
      kind: "agent_job",
      title: "Nightly digest",
      body: "Task completed",
      timestamp: Date.now(),
    })
    flush()
    render(() => <ActivityIsland />)

    const bell = screen.getByRole("button", {
      name: "Notifications, 1 unread",
    })
    expect(bell).toHaveClass("has-count")

    await fireEvent.click(bell)
    flush()
    expect(await screen.findByText("Nightly digest")).toBeInTheDocument()
    expect(screen.getByText("Task completed")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "View all" })).toBeInTheDocument()
  })

  it("closes on Escape and returns focus to the bell", async () => {
    render(() => <ActivityIsland />)

    const bell = screen.getByRole("button", { name: "Notifications" })
    await fireEvent.click(bell)
    flush()
    expect(notificationsPopoverOpen()).toBe(true)
    expect(
      screen.getByRole("dialog", { name: "Notifications" })
    ).toBeInTheDocument()

    await fireEvent.keyDown(document, { key: "Escape" })
    flush()
    expect(notificationsPopoverOpen()).toBe(false)
    expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(bell))
  })

  it("focuses the notification drawer and offers explicit dismissal", async () => {
    render(() => <ActivityIsland />)
    const bell = screen.getByRole("button", { name: "Notifications" })
    await fireEvent.click(bell)
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Notifications" })
      ).toHaveFocus()
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Close notifications" })
    )
    flush()
    expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull()
    expect(bell).toHaveFocus()
    expect(fireEvent.keyDown(bell, { key: "Enter", repeat: true })).toBe(false)
    expect(fireEvent.keyDown(bell, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(bell, { key: " " })).toBe(true)
  })

  it("preserves an open notification drawer while Escape is composing text", async () => {
    render(() => <ActivityIsland />)
    await fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    flush()
    await fireEvent.keyDown(document, { key: "Escape", isComposing: true })
    flush()
    expect(notificationsPopoverOpen()).toBe(true)
  })

  it("ignores non-Escape keys while open", async () => {
    render(() => <ActivityIsland />)

    await fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    flush()
    await fireEvent.keyDown(document, { key: "Enter" })
    flush()
    expect(notificationsPopoverOpen()).toBe(true)
  })

  it("shows the bell with an empty feature map (gen_ui and notifications are retired)", () => {
    render(() => <ActivityIsland />)
    expect(
      screen.getByRole("button", { name: "Notifications" })
    ).toBeInTheDocument()
  })

  it("extends running work below a physical Dynamic Island", async () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"
    mocks.count.mockReturnValue(1)

    const { container } = render(() => <ActivityIsland />)

    expect(
      screen.getByRole("button", { name: "Notifications" })
    ).toBeInTheDocument()
    expect(container.querySelector(".island-anchor")).toHaveClass(
      "has-foreground-activity"
    )
    expect(container.querySelector(".island-task-activity")).toHaveAttribute(
      "data-island-presentation",
      "physical"
    )
    expect(
      container.querySelector(".island-task-compact-ink")
    ).toBeInTheDocument()
    expect(
      container.querySelector(".island-task-expanded-ink")
    ).toBeInTheDocument()
    expect(screen.getByText("Working")).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Open activity for 1 running task" })
    )
    flush()

    expect(screen.getByText("1 task running")).toBeInTheDocument()
    expect(screen.queryByText("Background work")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Collapse task activity" })
    ).toBeNull()
    expect(
      screen.getByRole("region", { name: "Running task activity" })
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Open tasks" }))
    flush()

    expect(mocks.requestAgentTasks).toHaveBeenCalledOnce()
  })

  it("returns keyboard focus when task activity collapses", async () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"
    mocks.count.mockReturnValue(1)
    render(() => <ActivityIsland />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open activity for 1 running task" })
    )
    flush()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Open tasks" })).toHaveFocus()
    )
    await fireEvent.keyDown(document, { key: "Escape" })
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open activity for 1 running task" })
      ).toHaveFocus()
    )
  })

  it("keeps the notification bell active beside an idle physical island", async () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"

    const { container } = render(() => <ActivityIsland />)

    const bell = screen.getByRole("button", { name: "Notifications" })
    expect(bell).toBeEnabled()
    expect(container.querySelector(".island-anchor")).not.toHaveClass(
      "has-foreground-activity"
    )
    expect(container.querySelector(".island-task-activity")).toBeNull()

    await fireEvent.click(bell)
    flush()
    expect(notificationsPopoverOpen()).toBe(true)
  })

  it("uses the same notification drawer on native iOS without a second overlay", async () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"
    upsertNotification({
      id: "native",
      kind: "friend",
      title: "Friend request",
      body: "Ada sent a request",
      timestamp: Date.now(),
    })
    flush()
    const { container } = render(() => <ActivityIsland />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Notifications, 1 unread" })
    )
    flush()
    expect(await screen.findByText("Friend request")).toBeInTheDocument()
    expect(container.querySelector(".v2-island-notification")).toBeNull()
    expect(
      document.querySelectorAll("#header-notifications-drawer")
    ).toHaveLength(1)
  })

  it("reopens with the list already there instead of loading it again", async () => {
    upsertNotification({
      id: "kept",
      kind: "friend",
      title: "Friend request",
      body: "Ada sent a request",
      timestamp: Date.now(),
    })
    flush()
    render(() => <ActivityIsland />)
    const bell = screen.getByRole("button", { name: "Notifications, 1 unread" })
    await fireEvent.click(bell)
    flush()
    expect(await screen.findByText("Friend request")).toBeInTheDocument()

    await fireEvent.keyDown(document, { key: "Escape" })
    flush()
    expect(notificationsPopoverOpen()).toBe(false)
    const drawer = document.getElementById("header-notifications-drawer")
    // Closed: hidden and inert, but the body stays mounted.
    expect(drawer).toHaveAttribute("data-active", "false")
    expect(drawer).toHaveAttribute("inert")
    expect(drawer?.querySelector(".notifications-list")).not.toBeNull()
    expect(screen.queryByText("Loading notifications…")).toBeNull()

    await fireEvent.click(bell)
    flush()
    // Same flush as the click: no task, no placeholder.
    expect(drawer).toHaveAttribute("data-active", "true")
    expect(screen.queryByText("Loading notifications…")).toBeNull()
    expect(screen.getByText("Friend request")).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Mark all read" })
    ).toBeInTheDocument()
  })
})
