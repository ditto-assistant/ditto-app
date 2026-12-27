import { createSignal, flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import UpdateNotification from "./UpdateNotification"

const [applyingSignal, setApplyingSignal] = createSignal(false)
const [applyErrorSignal, setApplyErrorSignal] = createSignal<
  string | undefined
>(undefined)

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
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "reader" }) }),
}))
vi.mock("@/lib/updateService", () => ({
  getUpdateState: () => mocks.state,
  updateApplying: () => applyingSignal(),
  updateApplyError: () => applyErrorSignal(),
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
  setApplyingSignal(false)
  setApplyErrorSignal(undefined)
  localStorage.clear()
  vi.clearAllMocks()
})
afterEach(cleanup)

describe("update notifications", () => {
  it.each(["update-error", "update-ready"])(
    "accepts %s published while a fallback component is created",
    (eventName) => {
      const PublishFromFallback = () => {
        window.dispatchEvent(
          new CustomEvent(eventName, {
            detail: {
              ...mocks.state,
              status: "outdated",
              needsRefresh: true,
              outdated: true,
            },
          })
        )
        return null
      }
      render(() => (
        <>
          <UpdateNotification />
          <PublishFromFallback />
        </>
      ))
      flush()
      expect(mocks.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "app-update:pending",
          title: "Update required",
          feedback: expect.objectContaining({ dismissible: false }),
        })
      )
    }
  )

  it("clears an earlier pending update on an ordinary same-version load", () => {
    render(() => <UpdateNotification />)
    flush()
    expect(mocks.scope).toHaveBeenCalledWith("reader")
    expect(mocks.remove).toHaveBeenCalledWith("app-update:pending")
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it("never publishes routine update-available or post-update notices and clears legacy pending notes", () => {
    Object.assign(mocks.state, { justUpdated: true, needsRefresh: true })
    localStorage.setItem("whats-new-pending-version", "2.1.0")
    render(() => <UpdateNotification />)
    flush()

    window.dispatchEvent(
      new CustomEvent("update-ready", {
        detail: { ...mocks.state, status: "update-ready", needsRefresh: true },
      })
    )
    window.dispatchEvent(
      new CustomEvent("update-completed", {
        detail: { ...mocks.state, currentVersion: "2.2.0", justUpdated: true },
      })
    )
    flush()

    expect(mocks.remove).toHaveBeenCalledWith("app-update:pending")
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(localStorage.getItem("whats-new-pending-version")).toBeNull()
  })

  it("still publishes critical required updates for stale-chunk recovery", () => {
    const { container } = render(() => <UpdateNotification />)
    window.dispatchEvent(
      new CustomEvent("update-ready", {
        detail: { ...mocks.state, status: "update-ready", needsRefresh: true },
      })
    )
    flush()
    expect(mocks.upsert).not.toHaveBeenCalled()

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
        title: "Update required",
        severity: "critical",
        body: "Drafts are saved.",
        feedback: expect.objectContaining({
          dismissible: false,
          duration: Infinity,
        }),
      })
    )
    expect(container).toBeEmptyDOMElement()
  })

  it("publishes active and failed update activation states", () => {
    render(() => <UpdateNotification />)
    flush()
    expect(mocks.upsert).not.toHaveBeenCalled()

    setApplyingSignal(true)
    flush()
    expect(mocks.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "app-update:pending",
        action: "apply_update",
        title: "Updating Ditto",
        body: "Drafts are kept. Ditto will reload when ready.",
        feedback: expect.objectContaining({
          status: "loading",
          dismissible: false,
        }),
      })
    )

    setApplyingSignal(false)
    setApplyErrorSignal("Couldn't restart.")
    flush()
    expect(mocks.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "app-update:pending",
        action: "apply_update",
        title: "Update didn’t finish",
        body: "Couldn't restart.",
        feedback: expect.objectContaining({
          status: "error",
          dismissible: true,
        }),
      })
    )
  })

  it("removes event listeners when unmounted", () => {
    const { unmount } = render(() => <UpdateNotification />)
    flush()
    unmount()

    window.dispatchEvent(
      new CustomEvent("update-error", {
        detail: { outdated: true },
      })
    )
    flush()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})
