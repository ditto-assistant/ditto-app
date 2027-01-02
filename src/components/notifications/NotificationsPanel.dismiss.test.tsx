import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  removeNotification,
  resetNotificationsForTest,
  setNotificationScope,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { NotificationList } from "./NotificationsPanel"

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
    resetNotificationsForTest()
    flush()
    vi.clearAllMocks()
  })

  it("renders a separate, named button that is keyboard focusable", () => {
    upsertNotification({
      id: "srv:notification-1",
      serverId: "notification-1",
      kind: "system",
      title: "Report ready",
      body: "Your report is ready to review.",
      timestamp: Date.now(),
    })

    render(() => <NotificationList onDismiss={vi.fn()} />)

    const dismiss = screen.getByRole("button", {
      name: "Dismiss: Report ready",
    })
    dismiss.focus()

    expect(document.activeElement).toBe(dismiss)
    expect(dismiss.closest("li")).toHaveClass("is-dismissible")
  })

  it("names a closed workflow dismissal without repeating a stale demand", () => {
    upsertNotification({
      id: "srv:resolved",
      serverId: "resolved",
      kind: "workflow",
      serverKind: "workflow_needs_you",
      actionable: false,
      title: "Approval required",
      body: '"Weekly report" paused at step 1',
      timestamp: Date.now(),
    })

    render(() => <NotificationList onDismiss={vi.fn()} />)
    expect(screen.getByText("Workflow run")).toBeVisible()
    expect(
      screen.getByRole("button", {
        name: "Dismiss: Workflow run",
        description: "Weekly report",
      })
    ).toBeVisible()
  })

  it("distinguishes same-title dismiss buttons by their visible previews", () => {
    const previews = ["Weather in Tokyo", "Research notes"]
    for (const [index, body] of previews.entries()) {
      upsertNotification({
        id: `srv:reply-${index}`,
        serverId: `reply-${index}`,
        kind: "system",
        title: "Ditto replied",
        body,
        timestamp: Date.now() - index * 1000,
      })
    }
    render(() => <NotificationList onDismiss={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /^2 notifications/ }))
    flush()

    for (const description of previews) {
      expect(
        screen.getByRole("button", {
          name: "Dismiss: Ditto replied",
          description,
        })
      ).toBeInTheDocument()
    }
  })

  it("toggles sender and handled groups only once per Enter press", () => {
    for (const id of ["first", "second", "handled"]) {
      upsertNotification({
        id: "srv:" + id,
        serverId: id,
        kind: id === "handled" ? "tool_approval" : "system",
        title: "Ditto replied",
        body: id,
        timestamp: Date.now(),
        done: id === "handled",
      })
    }
    render(() => <NotificationList onDismiss={vi.fn()} />)
    for (const name of [/^2 notifications/, /1 approval already handled/]) {
      const group = screen.getByRole("button", { name })
      expect(fireEvent.keyDown(group, { key: "Enter" })).toBe(true)
      fireEvent.click(group)
      flush()
      expect(group).toHaveAttribute("aria-expanded", "true")
      expect(fireEvent.keyDown(group, { key: "Enter", repeat: true })).toBe(
        false
      )
      expect(fireEvent.keyDown(group, { key: " " })).toBe(true)
      fireEvent.click(group)
      flush()
      expect(group).toHaveAttribute("aria-expanded", "false")
    }
  })

  const renderHistory = (active = () => true) => {
    for (const [index, title] of ["First", "Second", "Third"].entries()) {
      // One sender each, so each has a row.
      upsertNotification({
        id: "srv:" + title,
        serverId: title,
        kind: (["friend", "share", "memory"] as const)[index],
        title,
        body: "",
        timestamp: Date.now() - index * 1000,
      })
    }
    render(() => (
      <div role="tabpanel" tabindex={0}>
        <NotificationList
          active={active()}
          onDismiss={(entry) => removeNotification(entry.id)}
        />
        <button type="button">Elsewhere</button>
      </div>
    ))
  }

  const dismissFocused = (title: string) => {
    const button = screen.getByRole("button", { name: "Dismiss: " + title })
    button.focus()
    fireEvent.click(button)
    flush()
    expect(button).not.toBeInTheDocument()
  }

  it("hands focus to the next row, previous row, then panel on dismissal", async () => {
    renderHistory()
    dismissFocused("Second")
    await new Promise(requestAnimationFrame)
    expect.soft(screen.getByText("Third").closest("button")).toHaveFocus()
    dismissFocused("Third")
    await new Promise(requestAnimationFrame)
    expect.soft(screen.getByText("First").closest("button")).toHaveFocus()
    dismissFocused("First")
    await new Promise(requestAnimationFrame)
    expect(screen.getByRole("tabpanel")).toHaveFocus()
  })

  it("blocks held Enter from opening the next row after dismissal", async () => {
    renderHistory()
    dismissFocused("First")
    await new Promise(requestAnimationFrame)
    const next = screen.getByRole("button", { name: /^Second/ })
    expect(next).toHaveFocus()
    expect(fireEvent.keyDown(next, { key: "Enter", repeat: true })).toBe(false)
    expect(fireEvent.keyDown(next, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(next, { key: " " })).toBe(true)
  })

  it("leaves focus alone when it moved after dismissal", async () => {
    renderHistory()
    dismissFocused("First")
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" })
    elsewhere.focus()
    await new Promise(requestAnimationFrame)
    expect(elsewhere).toHaveFocus()
  })

  it("abandons queued focus when the drawer closes", async () => {
    const [active, setActive] = createSignal(true)
    renderHistory(active)
    dismissFocused("First")
    setActive(false)
    flush()
    await new Promise(requestAnimationFrame)
    expect(document.body).toHaveFocus()
  })

  it("drops a queued All dismissal when the shared panel switches to Needs you", async () => {
    const [needsOnly, setNeedsOnly] = createSignal(false)
    for (const title of ["Alert", "Question"]) {
      upsertNotification({
        id: "srv:" + title,
        serverId: title,
        kind: "system",
        actionable: title === "Question",
        title,
        body: "",
        timestamp: Date.now(),
      })
    }
    render(() => (
      <div role="tabpanel" tabindex={0}>
        <NotificationList
          needsOnly={needsOnly()}
          onDismiss={(entry) => removeNotification(entry.id)}
        />
      </div>
    ))
    dismissFocused("Alert")
    setNeedsOnly(true)
    flush()
    await new Promise(requestAnimationFrame)
    expect(screen.getByText("Question")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Dismiss:/ })).toBeNull()
    expect(document.body).toHaveFocus()
  })

  it("abandons queued focus when the notification scope changes", async () => {
    renderHistory()
    dismissFocused("First")
    setNotificationScope("another")
    flush()
    await new Promise(requestAnimationFrame)
    expect(screen.getByRole("tabpanel")).not.toHaveFocus()
  })

  it("keeps timestamp clicks on the notification row, not dismiss", async () => {
    const onDismiss = vi.fn()
    upsertNotification({
      id: "srv:notification-2",
      serverId: "notification-2",
      kind: "system",
      title: "Import complete",
      body: "Your files are ready.",
      timestamp: Date.now(),
    })

    render(() => <NotificationList onDismiss={onDismiss} />)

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
    upsertNotification(entry)

    render(() => <NotificationList onDismiss={onDismiss} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Dismiss: Connection changed" })
    )

    expect(onDismiss).toHaveBeenCalledOnce()
    expect(onDismiss).toHaveBeenCalledWith(entry)
  })

  it("drops a queued dismiss when the account changed", () => {
    const onDismiss = vi.fn()
    setNotificationScope("one")
    upsertNotification({
      id: "srv:alert",
      serverId: "alert",
      kind: "system",
      title: "Report ready",
      body: "",
      timestamp: Date.now(),
    })
    render(() => <NotificationList onDismiss={onDismiss} />)
    const button = screen.getByRole("button", { name: "Dismiss: Report ready" })
    setNotificationScope("two")
    fireEvent.click(button)
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it("keeps a deferred app update in history without a destructive dismiss action", async () => {
    upsertNotification({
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

    render(() => <NotificationList onDismiss={vi.fn()} />)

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
