import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  resetV2NotificationsForTest,
  upsertV2Notification,
} from "@/components/v2/v2Notifications"
import { V2NotificationList } from "./V2NotificationsPanel"

const mocks = vi.hoisted(() => ({
  requestAgentTask: vi.fn(),
  requestAgentTasks: vi.fn(),
  requestThread: vi.fn(),
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: mocks.requestAgentTask,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAgentTasks: mocks.requestAgentTasks,
  requestFileSuggestionReview: vi.fn(),
  requestThread: mocks.requestThread,
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => undefined,
    isPending: () => false,
    workspaces: () => [],
    selectWorkspace: vi.fn(),
  }),
}))

describe("V2 notification dismiss action", () => {
  afterEach(() => {
    resetV2NotificationsForTest()
    flush()
    vi.clearAllMocks()
  })

  it("renders a separate, named button that is keyboard focusable", () => {
    upsertV2Notification({
      id: "srv:notification-1",
      serverId: "notification-1",
      kind: "system",
      title: "Report ready",
      body: "Your report is ready to review.",
      timestamp: Date.now(),
    })

    render(() => <V2NotificationList onDismiss={vi.fn()} />)

    const dismiss = screen.getByRole("button", {
      name: "Dismiss: Report ready",
    })
    dismiss.focus()

    expect(document.activeElement).toBe(dismiss)
    expect(dismiss.closest("li")).toHaveClass("is-dismissible")
  })

  it("keeps timestamp clicks on the notification row, not dismiss", async () => {
    const onDismiss = vi.fn()
    upsertV2Notification({
      id: "srv:notification-2",
      serverId: "notification-2",
      kind: "system",
      title: "Import complete",
      body: "Your files are ready.",
      timestamp: Date.now(),
    })

    render(() => <V2NotificationList onDismiss={onDismiss} />)

    await fireEvent.click(screen.getByText("now"))

    expect(onDismiss).not.toHaveBeenCalled()
  })

  it("dismisses only from the explicit action", async () => {
    const onDismiss = vi.fn()
    const entry = {
      id: "srv:notification-3",
      serverId: "notification-3",
      kind: "system" as const,
      title: "Connection changed",
      body: "Slack was disconnected.",
      timestamp: Date.now(),
    }
    upsertV2Notification(entry)

    render(() => <V2NotificationList onDismiss={onDismiss} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Dismiss: Connection changed" })
    )

    expect(onDismiss).toHaveBeenCalledOnce()
    expect(onDismiss).toHaveBeenCalledWith(entry)
  })

  it("keeps a deferred app update in history without a destructive dismiss action", async () => {
    upsertV2Notification({
      id: "app-update:pending",
      kind: "system",
      title: "Update available",
      body: "A new version is ready.",
      timestamp: Date.now(),
      action: "apply_update",
      feedback: {
        status: "info",
        retention: "history",
        duration: Infinity,
        dismissible: true,
      },
    })

    render(() => <V2NotificationList onDismiss={vi.fn()} />)

    expect(
      screen.queryByRole("button", { name: "Dismiss: Update available" })
    ).toBeNull()
    expect(screen.getByText("Update available").closest("li")).not.toHaveClass(
      "is-dismissible"
    )
    await fireEvent.click(screen.getByRole("button", { name: "Later" }))
    expect(screen.getByText("Update available")).toBeInTheDocument()
  })
})
