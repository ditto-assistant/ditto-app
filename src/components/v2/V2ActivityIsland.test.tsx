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
