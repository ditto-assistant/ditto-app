import { createSignal, flush, Show } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { markWelcomeOnScreen } from "@/components/onboarding/conversationalOnboardingState"
import UpdateNotification from "./UpdateNotification"

const mocks = vi.hoisted(() => ({
  state: {
    status: "idle",
    currentVersion: "2.1.0",
    needsRefresh: false,
    justUpdated: false,
  },
  upsert: vi.fn(),
  remove: vi.fn(),
  scope: vi.fn(),
  notes: new Set<string>(["2.1.0", "2.2.0"]),
}))
vi.mock("@/components/WhatsNew/versionsList", () => ({
  get VERSION_COMPONENTS_BY_VERSION() {
    return Object.fromEntries([...mocks.notes].map((v) => [v, () => null]))
  },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "reader" }) }),
}))
vi.mock("@/lib/updateService", () => ({
  getUpdateState: () => mocks.state,
  updateApplying: () => false,
  updateApplyError: () => undefined,
  UPDATE_READY: "update-ready",
  UPDATE_ERROR: "update-error",
  UPDATE_COMPLETED: "update-completed",
}))
vi.mock("@/components/notifications/notificationList", () => ({
  setNotificationScope: mocks.scope,
  upsertNotification: mocks.upsert,
  removeNotification: mocks.remove,
}))

beforeEach(() => {
  Object.assign(mocks.state, {
    status: "idle",
    currentVersion: "2.1.0",
    needsRefresh: false,
    justUpdated: false,
  })
  mocks.notes = new Set(["2.1.0", "2.2.0"])
  localStorage.clear()
  vi.clearAllMocks()
})
afterEach(cleanup)

describe("update notifications", () => {
  // DITTO-2769: an update notice never covers Ditto's welcome or consent.
  it("holds a waiting update while the welcome is on screen, then publishes it", () => {
    Object.assign(mocks.state, { needsRefresh: true })
    const [welcome, setWelcome] = createSignal(true)
    const Welcome = () => {
      markWelcomeOnScreen()
      return null
    }
    render(() => (
      <>
        <Show when={welcome()}>
          <Welcome />
        </Show>
        <UpdateNotification />
      </>
    ))
    flush()
    expect(mocks.upsert).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: "app-update:pending" })
    )
    setWelcome(false)
    flush()
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "app-update:pending",
        action: "apply_update",
      })
    )
  })

  it("holds the 'Ditto updated' notice over the welcome too", () => {
    Object.assign(mocks.state, { justUpdated: true, currentVersion: "2.2.0" })
    const [welcome, setWelcome] = createSignal(true)
    const Welcome = () => {
      markWelcomeOnScreen()
      return null
    }
    render(() => (
      <>
        <Show when={welcome()}>
          <Welcome />
        </Show>
        <UpdateNotification />
      </>
    ))
    flush()
    expect(mocks.upsert).not.toHaveBeenCalled()
    // One published before the welcome appeared is taken down, too.
    expect(mocks.remove).toHaveBeenCalledWith("app-updated:2.2.0")
    expect(mocks.remove).toHaveBeenCalledWith("release-notes-ready:2.2.0")
    setWelcome(false)
    flush()
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ id: "app-updated:2.2.0" })
    )
  })

  it("still publishes an update the server requires over the welcome", () => {
    Object.assign(mocks.state, { status: "outdated", needsRefresh: true })
    const Welcome = () => {
      markWelcomeOnScreen()
      return null
    }
    render(() => (
      <>
        <Welcome />
        <UpdateNotification />
      </>
    ))
    flush()
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "app-update:pending",
        severity: "critical",
      })
    )
  })

  it("clears an earlier pending update on an ordinary same-version load", () => {
    render(() => <UpdateNotification />)
    flush()
    expect(mocks.remove).toHaveBeenCalledWith("app-update:pending")
    flush()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it("keeps a genuinely pending update even when the installed version just changed", () => {
    Object.assign(mocks.state, { justUpdated: true, needsRefresh: true })
    render(() => <UpdateNotification />)
    flush()
    expect(mocks.remove).not.toHaveBeenCalled()
    flush()
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "app-update:pending",
        action: "apply_update",
      })
    )
  })

  it("publishes ready and required updates to one actionable row without a separate popup", () => {
    const { container } = render(() => <UpdateNotification />)
    window.dispatchEvent(
      new CustomEvent("update-ready", {
        detail: { ...mocks.state, status: "update-ready", needsRefresh: true },
      })
    )
    flush()
    expect(mocks.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "app-update:pending",
        action: "apply_update",
        severity: "info",
        feedback: expect.objectContaining({
          dismissible: true,
          retention: "history",
        }),
      })
    )
    window.dispatchEvent(
      new CustomEvent("update-error", {
        detail: { outdated: true },
      })
    )
    flush()
    expect(mocks.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "app-update:pending",
        action: "apply_update",
        severity: "critical",
        body: "Drafts are saved.",
        feedback: expect.objectContaining({
          dismissible: false,
          duration: Infinity,
        }),
      })
    )
    flush()
    expect(container).toBeEmptyDOMElement()
  })

  it("handles initialization after the host mounted and identifies the installed release", () => {
    render(() => <UpdateNotification />)
    window.dispatchEvent(
      new CustomEvent("update-completed", {
        detail: { ...mocks.state, currentVersion: "2.2.0", justUpdated: true },
      })
    )
    flush()
    expect(mocks.remove).toHaveBeenCalledWith("app-update:pending")
    flush()
    expect(mocks.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "app-updated:2.2.0",
        releaseNotesVersion: "2.2.0",
        title: "Ditto updated",
      })
    )
    flush()
    expect(mocks.upsert).toHaveBeenCalledTimes(1)
  })

  it("rehydrates an update already detected before mounting", () => {
    mocks.state.justUpdated = true
    render(() => <UpdateNotification />)
    flush()
    expect(mocks.scope).toHaveBeenCalledWith("reader")
    flush()
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "app-updated:2.1.0",
        releaseNotesVersion: "2.1.0",
      })
    )
  })

  it("removes event listeners when the host unmounts", () => {
    const { unmount } = render(() => <UpdateNotification />)
    unmount()
    window.dispatchEvent(
      new CustomEvent("update-ready", {
        detail: { ...mocks.state, needsRefresh: true },
      })
    )
    flush()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it("holds the notes offer when a release ships before its notes", () => {
    mocks.notes = new Set()
    render(() => <UpdateNotification />)
    window.dispatchEvent(
      new CustomEvent("update-completed", {
        detail: { ...mocks.state, currentVersion: "2.3.0", justUpdated: true },
      })
    )
    flush()
    const updated = mocks.upsert.mock.lastCall?.[0]
    flush()
    expect(updated).toMatchObject({
      id: "app-updated:2.3.0",
      body: "You’re on version 2.3.0.",
    })
    flush()
    expect(updated).not.toHaveProperty("releaseNotesVersion")
    flush()
    expect(localStorage.getItem("whats-new-pending-version")).toBe("2.3.0")
  })

  it("offers held notes once on a later load that has them", () => {
    localStorage.setItem("whats-new-pending-version", "2.1.0")
    render(() => <UpdateNotification />)
    flush()
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "release-notes-ready:2.1.0",
        title: "Release notes are ready",
        releaseNotesVersion: "2.1.0",
      })
    )
    flush()
    expect(localStorage.getItem("whats-new-pending-version")).toBeNull()
    cleanup()
    vi.clearAllMocks()
    render(() => <UpdateNotification />)
    flush()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})
