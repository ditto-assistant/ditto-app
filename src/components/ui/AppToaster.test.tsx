import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AppToaster } from "./AppToaster"
import { toast } from "@/lib/toast"
import {
  acquireTopDrawerDialog,
  getTopDrawerPortalRoot,
  observeTopDrawerGeometry,
} from "@/lib/topDrawer"
import {
  enqueueNotificationPeek,
  notificationList,
  notificationPeek,
  resetNotificationsForTest,
  setNotificationRuntime,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { publishChatAgentNames } from "@/components/notifications/notificationSenders"

vi.unmock("@/lib/toast")
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
)
vi.mock("@/components/notifications/NotificationsPanel", () => ({
  NotificationActionLabel: (props: {
    label: string
    pendingLabel?: string
    pending: boolean
  }) => (
    <span>
      {props.pending ? (props.pendingLabel ?? "Processing…") : props.label}
    </span>
  ),
  NotificationApprovalActions: () => null,
  ApprovalCardLink: () => null,
  NotificationsPopover: () => null,
}))
vi.mock("@/components/WhatsNew/WhatsNew", () => ({ default: () => null }))
vi.mock("@/lib/updateService", () => ({
  applyUpdate: vi.fn(),
  updateApplying: () => false,
  updateApplyError: () => undefined,
}))

afterEach(() => {
  cleanup()
  resetNotificationsForTest()
  publishChatAgentNames(new Map())
  vi.useRealTimers()
})

describe("shared top notification drawer", () => {
  it("announces an approval with who asked for it", async () => {
    render(() => <AppToaster />)
    upsertNotification({
      id: "srv:n1",
      kind: "tool_approval",
      title: "Approval needed: Delete page",
      body: "Claude Code asked to use it.",
      severity: "warning",
      approvalId: "approval-1",
      timestamp: Date.now(),
    })
    enqueueNotificationPeek("srv:n1")
    flush()
    const said = await screen.findByRole("status")
    expect(said.textContent).toContain("Delete page")
    expect(said.textContent).toContain("Claude Code asked to use it.")
  })

  it("keeps a closed workflow request neutral even with stale runtime content", async () => {
    render(() => <AppToaster />)
    setNotificationRuntime("srv:resolved", {
      content: {
        title: "Approve now",
        description: "Waiting for your approval",
      },
    })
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
    enqueueNotificationPeek("srv:resolved")
    flush()
    expect(await screen.findByText("Workflow run")).toBeVisible()
    expect(screen.getByText("Weekly report")).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Dismiss: Workflow run" })
    ).toBeVisible()
    expect(screen.queryByText("Approve now")).toBeNull()
    expect(screen.queryByText("Waiting for your approval")).toBeNull()
  })

  it("says which agent replied", async () => {
    publishChatAgentNames(new Map([["planner", "Trip Planner"]]))
    render(() => <AppToaster />)
    upsertNotification({
      id: "srv:reply",
      serverId: "reply",
      kind: "system",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "Plan my week",
      thread: { graphId: "", sessionId: "planner" },
      timestamp: Date.now(),
    })
    flush()
    expect(await screen.findByText("Trip Planner replied")).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Dismiss: Trip Planner replied" })
    ).toBeInTheDocument()
  })

  it.each([
    ["carbon", "light", "#ffffff"],
    ["carbon", "dark", "#111111"],
    ["vermilion", "dark", "#ef765a"],
  ])(
    "keeps %s %s theme paint out of header geometry",
    (theme, mode, headerPaint) => {
      const root = getTopDrawerPortalRoot()
      root.style.setProperty("--app-surface", "stale-header-color")
      root.style.setProperty("--ditto-action", "stale-action-color")
      const header = document.createElement("header")
      header.className = "shell-header"
      header.dataset.dittoTheme = theme
      header.dataset.dittoMode = mode
      header.style.setProperty("--app-surface", headerPaint)
      header.getBoundingClientRect = () =>
        ({ left: 16, bottom: 76, width: 358 }) as DOMRect
      document.body.append(header)
      const stop = observeTopDrawerGeometry()
      try {
        expect(root).toHaveClass("portal-scope")
        expect(root.style.getPropertyValue("--app-surface")).toBe("")
        expect(root.style.getPropertyValue("--ditto-action")).toBe("")
        expect(root.style.getPropertyValue("--drawer-left")).toBe("16px")
        expect(root.style.getPropertyValue("--drawer-top")).toBe("75px")
        expect(root.style.getPropertyValue("--drawer-width")).toBe("358px")
      } finally {
        stop()
        header.remove()
      }
    }
  )

  it("renders receipts in the top drawer without moving input focus", async () => {
    render(() => (
      <>
        <input aria-label="Message" />
        <AppToaster />
      </>
    ))
    const input = screen.getByRole("textbox", { name: "Message" })
    input.focus()
    toast.success("Copied")
    flush()
    expect(await screen.findByText("Copied")).toBeInTheDocument()
    expect(input).toHaveFocus()
    expect(
      document.querySelector("#v2-top-drawer-root .top-drawer-peek")
    ).not.toBeNull()
    expect(document.querySelector("[data-sonner-toaster]")).toBeNull()
    expect(screen.queryByRole("button", { name: "Dismiss: Copied" })).toBeNull()
    toast.dismiss()
    flush()
    expect(notificationPeek()).toBeUndefined()
    expect(notificationList()).toHaveLength(0)
  })

  it("preserves an action and runs it once", async () => {
    const action = vi.fn()
    render(() => <AppToaster />)
    toast.error("Could not save", {
      action: { label: "Try again", onClick: action },
    })
    flush()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Try again" })
    )
    flush()
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1))
  })

  it("queues passive receipts behind decisions", async () => {
    render(() => <AppToaster />)
    const release = acquireTopDrawerDialog()
    toast.success("Saved")
    flush()
    expect(screen.queryByText("Saved")).toBeNull()
    release()
    expect(await screen.findByText("Saved")).toBeInTheDocument()
  })

  it("keeps the timer paused while keyboard focus remains after pointer exit", () => {
    vi.useFakeTimers()
    render(() => <AppToaster />)
    toast.success("Saved with focus", {
      duration: 1000,
      action: { label: "Undo", onClick: vi.fn() },
    })
    flush()
    const drawer = screen.getByRole("region", { name: "Notification" })
    const action = screen.getByRole("button", {
      name: "Undo",
    })
    fireEvent.pointerEnter(drawer)
    flush()
    action.focus()
    flush()
    fireEvent.pointerLeave(drawer)
    flush()
    vi.advanceTimersByTime(1500)
    flush()
    expect(screen.getByText("Saved with focus")).toBeInTheDocument()
    action.blur()
    flush()
    vi.advanceTimersByTime(1500)
    flush()
    expect(notificationPeek()).toBeUndefined()
  })

  it("updates loading feedback in the same drawer", async () => {
    render(() => <AppToaster />)
    const id = toast.loading("Importing", { id: "import" })
    expect(await screen.findByText("Importing")).toBeInTheDocument()
    toast.success("Import complete", { id })
    flush()
    expect(await screen.findByText("Import complete")).toBeInTheDocument()
    expect(screen.queryByText("Importing")).toBeNull()
    expect(document.querySelectorAll(".top-drawer-peek")).toHaveLength(1)
  })
})
