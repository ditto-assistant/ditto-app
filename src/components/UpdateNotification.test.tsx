import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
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
vi.mock("@/components/v2/v2Notifications", () => ({
  setV2NotificationScope: mocks.scope,
  upsertV2Notification: mocks.upsert,
  removeV2Notification: mocks.remove,
}))

beforeEach(() => {
  Object.assign(mocks.state, {
    status: "idle",
    currentVersion: "2.1.0",
    needsRefresh: false,
    justUpdated: false,
  })
  vi.clearAllMocks()
})
afterEach(cleanup)

describe("update notifications", () => {
  it("publishes ready and required updates to one actionable row without a separate popup", () => {
    const { container } = render(() => <UpdateNotification />)
    window.dispatchEvent(
      new CustomEvent("update-ready", {
        detail: { ...mocks.state, status: "update-ready", needsRefresh: true },
      })
    )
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
    expect(container).toBeEmptyDOMElement()
  })

  it("handles initialization after the host mounted and identifies the installed release", () => {
    render(() => <UpdateNotification />)
    window.dispatchEvent(
      new CustomEvent("update-completed", {
        detail: { ...mocks.state, currentVersion: "2.2.0", justUpdated: true },
      })
    )
    expect(mocks.remove).toHaveBeenCalledWith("app-update:pending")
    expect(mocks.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "app-updated:2.2.0",
        releaseNotesVersion: "2.2.0",
        title: "Ditto updated",
      })
    )
    expect(mocks.upsert).toHaveBeenCalledTimes(1)
  })

  it("rehydrates an update already detected before mounting", () => {
    mocks.state.justUpdated = true
    render(() => <UpdateNotification />)
    expect(mocks.scope).toHaveBeenCalledWith("reader")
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
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})
