import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2ActivityIsland from "./V2ActivityIsland"
import {
  resetV2NotificationsForTest,
  upsertV2Notification,
  v2NotificationsPopoverOpen,
} from "./v2Notifications"

// The bell serves two independent flags, so the mock must distinguish them —
// a single shared accessor would make "gen_ui off" and "notifications off"
// indistinguishable and hide the notifications-only path entirely.
const mocks = vi.hoisted(() => ({
  flags: { gen_ui: true, notifications: false } as Record<string, boolean>,
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () => mocks.flags[key] ?? false,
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

afterEach(() => {
  resetV2NotificationsForTest()
  mocks.flags = { gen_ui: true, notifications: false }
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

  // Replaces #2359's "renders nothing without the gen_ui flag": the bell now
  // serves two flags, so the old single-accessor mock could not tell "gen_ui
  // off" from "notifications off". Both must be off for it to disappear.
  it("renders nothing when both flags are off", () => {
    mocks.flags = { gen_ui: false, notifications: false }
    const { container } = render(() => <V2ActivityIsland />)
    expect(container.querySelector("button")).toBeNull()
  })

  // The durable inbox is a feature in its own right: someone can have it
  // without ever being in the Gen UI experiment, and the bell is their ONLY
  // way to reach it.
  it("shows the bell for a notifications-only user", () => {
    mocks.flags = { gen_ui: false, notifications: true }
    render(() => <V2ActivityIsland />)
    expect(
      screen.getByRole("button", { name: "Notifications" })
    ).toBeInTheDocument()
  })
})
