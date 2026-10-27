import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import ActivityControl from "./V2ActivityIsland"
import { V2NotificationsPopover } from "./V2NotificationsPanel"
import { Portal } from "@solidjs/web"
import { getTopDrawerPortalRoot } from "@/lib/topDrawer"
const V2ActivityIsland = () => (
  <>
    <ActivityControl />
    <Portal mount={getTopDrawerPortalRoot()}>
      <V2NotificationsPopover />
    </Portal>
  </>
)
import {
  resetV2NotificationsForTest,
  upsertV2Notification,
  v2NotificationsPopoverOpen,
} from "./v2Notifications"

const mocks = vi.hoisted(() => ({
  flags: { gen_ui: true, notifications: false } as Record<string, boolean>,
  count: vi.fn(() => 0),
  requestAgentTasks: vi.fn(),
  runtime: "web" as "web" | "native-ios",
  presentationMode: "software" as "software" | "physical" | "resolving",
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: mocks.count }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () => mocks.flags[key] ?? false,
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
  resetV2NotificationsForTest()
  mocks.flags = { gen_ui: true, notifications: false }
  mocks.count.mockReturnValue(0)
  mocks.requestAgentTasks.mockClear()
  mocks.runtime = "web"
  mocks.presentationMode = "software"
  vi.useRealTimers()
})
describe("V2ActivityIsland", () => {
  it("keeps notifications in the shared header drawer and closes on Escape or outside press", async () => {
    render(() => (
      <header>
        <V2ActivityIsland />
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
    expect(v2NotificationsPopoverOpen()).toBe(true)
    await fireEvent.keyDown(document, { key: "Escape" })
    flush()
    expect(v2NotificationsPopoverOpen()).toBe(false)
    expect(bell).toHaveFocus()
    await fireEvent.click(bell)
    flush()
    await fireEvent.pointerDown(document.body)
    flush()
    expect(v2NotificationsPopoverOpen()).toBe(false)
  })

  it("is the notification bell and toggles the popover", async () => {
    render(() => <V2ActivityIsland />)

    const bell = screen.getByRole("button", { name: "Notifications" })
    expect(bell).toBeEnabled()
    expect(bell).not.toHaveClass("has-count")

    await fireEvent.click(bell)
    flush()
    expect(v2NotificationsPopoverOpen()).toBe(true)
    expect(screen.getByText("You're all caught up")).toBeInTheDocument()

    await fireEvent.click(bell)
    flush()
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
    flush()
    render(() => <V2ActivityIsland />)

    const bell = screen.getByRole("button", {
      name: "Notifications, 1 unread",
    })
    expect(bell).toHaveClass("has-count")

    await fireEvent.click(bell)
    flush()
    expect(screen.getByText("Nightly digest")).toBeInTheDocument()
    expect(screen.getByText("Task completed")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "View all" })).toBeInTheDocument()
  })

  it("closes on Escape and returns focus to the bell", async () => {
    render(() => <V2ActivityIsland />)

    const bell = screen.getByRole("button", { name: "Notifications" })
    await fireEvent.click(bell)
    flush()
    expect(v2NotificationsPopoverOpen()).toBe(true)
    expect(
      screen.getByRole("dialog", { name: "Notifications" })
    ).toBeInTheDocument()

    await fireEvent.keyDown(document, { key: "Escape" })
    flush()
    expect(v2NotificationsPopoverOpen()).toBe(false)
    expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(bell))
  })

  it("focuses the notification drawer and offers explicit dismissal", async () => {
    render(() => <V2ActivityIsland />)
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
  })

  it("preserves an open notification drawer while Escape is composing text", async () => {
    render(() => <V2ActivityIsland />)
    await fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    flush()
    await fireEvent.keyDown(document, { key: "Escape", isComposing: true })
    flush()
    expect(v2NotificationsPopoverOpen()).toBe(true)
  })

  it("ignores non-Escape keys while open", async () => {
    render(() => <V2ActivityIsland />)

    await fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    flush()
    await fireEvent.keyDown(document, { key: "Enter" })
    flush()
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
    render(() => <V2ActivityIsland />)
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

    const { container } = render(() => <V2ActivityIsland />)

    const bell = screen.getByRole("button", { name: "Notifications" })
    expect(bell).toBeEnabled()
    expect(container.querySelector(".v2-island-anchor")).not.toHaveClass(
      "has-foreground-activity"
    )
    expect(container.querySelector(".v2-island-task-activity")).toBeNull()

    await fireEvent.click(bell)
    flush()
    expect(v2NotificationsPopoverOpen()).toBe(true)
  })

  it("uses the same notification drawer on native iOS without a second overlay", async () => {
    mocks.runtime = "native-ios"
    mocks.presentationMode = "physical"
    upsertV2Notification({
      id: "native",
      kind: "friend",
      title: "Friend request",
      body: "Ada sent a request",
      timestamp: Date.now(),
    })
    flush()
    const { container } = render(() => <V2ActivityIsland />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Notifications, 1 unread" })
    )
    flush()
    expect(screen.getByText("Friend request")).toBeInTheDocument()
    expect(container.querySelector(".v2-island-notification")).toBeNull()
    expect(
      document.querySelectorAll("#v2-header-notifications-drawer")
    ).toHaveLength(1)
  })
})
