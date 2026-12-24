import { createSignal, flush, Show } from "solid-js"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { markWelcomeOnScreen } from "@/components/onboarding/conversationalOnboardingState"
import {
  getNotification,
  resetNotificationsForTest,
  setNotificationScope,
  upsertNotification,
} from "@/components/notifications/notificationList"
import UpdateNotification from "@/components/UpdateNotification"
import { AppToaster } from "./AppToaster"

// DITTO-2769: an update notice never covers Ditto's welcome or consent card,
// and holding it back never removes or rewrites existing notification history.

const update = vi.hoisted(() => ({
  state: {
    status: "idle",
    currentVersion: "2.2.0",
    needsRefresh: false,
    justUpdated: false,
  },
}))

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
)
vi.mock("@/components/notifications/NotificationsPanel", () => ({
  NotificationActionLabel: (props: { label: string }) => (
    <span>{props.label}</span>
  ),
  NotificationApprovalActions: () => null,
  NotificationsPopover: () => null,
}))
vi.mock("@/components/WhatsNew/WhatsNew", () => ({ default: () => null }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "reader" }) }),
}))
vi.mock("@/lib/updateService", () => ({
  applyUpdate: vi.fn(),
  getUpdateState: () => update.state,
  updateApplying: () => false,
  updateApplyError: () => undefined,
  UPDATE_READY: "update-ready",
  UPDATE_ERROR: "update-error",
  UPDATE_COMPLETED: "update-completed",
}))

const HISTORY = "ditto:v2-notifications-history:reader"
const storedIds = (): string[] =>
  (JSON.parse(localStorage.getItem(HISTORY) ?? "[]") as { id: string }[]).map(
    (row) => row.id
  )

function Welcome() {
  markWelcomeOnScreen()
  return <p>First, a quick yes:</p>
}

beforeEach(() => {
  localStorage.clear()
  Object.assign(update.state, {
    status: "idle",
    currentVersion: "2.2.0",
    needsRefresh: false,
    justUpdated: false,
  })
})
afterEach(() => {
  cleanup()
  resetNotificationsForTest()
})

describe("update notices and Ditto's welcome", () => {
  it("keeps a notice published before the welcome, and shows it after", async () => {
    setNotificationScope("reader")
    upsertNotification({
      id: "app-updated:2.2.0",
      kind: "system",
      title: "Ditto updated",
      body: "You're on version 2.2.0.",
      timestamp: Date.now(),
      severity: "info",
      feedback: {
        status: "success",
        retention: "history",
        duration: 6000,
        dismissible: true,
      },
    })
    const [welcome, setWelcome] = createSignal(false)
    render(() => (
      <>
        <Show when={welcome()}>
          <Welcome />
        </Show>
        <AppToaster />
      </>
    ))
    expect(await screen.findByText("Ditto updated")).toBeInTheDocument()

    setWelcome(true)
    flush()
    // Not over the welcome, and not gone either.
    expect(screen.queryByText("Ditto updated")).toBeNull()
    expect(getNotification("app-updated:2.2.0")).toBeDefined()
    expect(storedIds()).toContain("app-updated:2.2.0")

    setWelcome(false)
    flush()
    expect(await screen.findByText("Ditto updated")).toBeInTheDocument()
    expect(storedIds()).toContain("app-updated:2.2.0")
  })

  it("does not publish routine update notices while preserving existing history", () => {
    const otherTab = [
      {
        id: "release-notes-ready:2.1.0",
        kind: "system",
        title: "Release notes are ready",
        body: "See what changed in 2.1.0.",
        timestamp: Date.now() - 1000,
        releaseNotesVersion: "2.1.0",
        severity: "info",
        feedback: { status: "info", retention: "history", duration: 6000 },
      },
    ]
    localStorage.setItem(HISTORY, JSON.stringify(otherTab))
    localStorage.setItem("whats-new-pending-version", "2.1.0")
    resetNotificationsForTest()
    Object.assign(update.state, { justUpdated: true })

    render(() => (
      <>
        <Welcome />
        <UpdateNotification />
        <AppToaster />
      </>
    ))
    flush()

    expect(screen.queryByText("Ditto updated")).toBeNull()
    expect(getNotification("app-updated:2.2.0")).toBeUndefined()
    expect(storedIds()).toEqual(["release-notes-ready:2.1.0"])
    expect(localStorage.getItem("whats-new-pending-version")).toBeNull()
  })

  it("still shows an update the app cannot run without", async () => {
    setNotificationScope("reader")
    upsertNotification({
      id: "app-update:pending",
      kind: "system",
      title: "Update required",
      body: "Update Ditto to keep going.",
      timestamp: Date.now(),
      action: "apply_update",
      severity: "critical",
      feedback: {
        status: "warning",
        retention: "history",
        duration: Infinity,
        dismissible: false,
      },
    })
    render(() => (
      <>
        <Welcome />
        <AppToaster />
      </>
    ))
    expect(await screen.findByText("Update required")).toBeInTheDocument()
  })
})
