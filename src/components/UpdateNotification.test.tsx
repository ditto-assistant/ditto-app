import { createSignal, flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { VersionNotes } from "@/components/WhatsNew/versions/schema"
import UpdateNotification from "./UpdateNotification"

const [appUpdatesPref, setAppUpdatesPref] = createSignal(false)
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
  notes: new Map<string, VersionNotes>(),
  loadNotes: vi.fn<(version: string) => Promise<VersionNotes | null>>(),
}))

const sampleNotes = (
  title: string,
  description: string,
  extraTitle?: string
): VersionNotes => ({
  sections: [
    {
      title: "Highlights",
      features: [
        { type: "improved", title, description },
        ...(extraTitle
          ? [{ type: "new" as const, title: extraTitle, description: "More." }]
          : []),
      ],
    },
  ],
})

vi.mock("@/components/WhatsNew/versionsList", () => ({
  get VERSION_COMPONENTS_BY_VERSION() {
    return Object.fromEntries(
      [...mocks.notes.keys()].map((v) => [v, () => null])
    )
  },
  loadVersionNotes: (version: string) => mocks.loadNotes(version),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "reader" }) }),
}))
vi.mock("@/hooks/useNotificationInbox", () => ({
  PREF_APP_UPDATES: "app_updates",
  useNotificationPreferences: () => ({
    isEnabled: (kind: string) =>
      kind === "app_updates" ? appUpdatesPref() : true,
  }),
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

const flushAsync = async () => {
  flush()
  await Promise.resolve()
  await Promise.resolve()
  flush()
}

beforeEach(() => {
  Object.assign(mocks.state, {
    status: "idle",
    currentVersion: "2.1.0",
    needsRefresh: false,
    justUpdated: false,
  })
  setApplyingSignal(false)
  setApplyErrorSignal(undefined)
  setAppUpdatesPref(false)
  mocks.notes = new Map([
    [
      "2.1.0",
      sampleNotes(
        "Faster memory search",
        "Search results appear as you type. Older queries stay cached."
      ),
    ],
    [
      "2.2.0",
      sampleNotes(
        "Merge encrypted Spaces safely",
        "Ditto keeps encrypted Spaces encrypted through every merge."
      ),
    ],
  ])
  mocks.loadNotes.mockImplementation(
    async (version) => mocks.notes.get(version) ?? null
  )
  localStorage.clear()
  vi.clearAllMocks()
})
afterEach(cleanup)

describe("update notifications", () => {
  it.each(["update-error", "update-ready"])(
    "accepts %s published while a fallback component is created",
    async (eventName) => {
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
      await flushAsync()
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
    expect(mocks.remove).toHaveBeenCalledWith("app-update:pending")
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it("suppresses routine update-available and post-update notices by default", async () => {
    Object.assign(mocks.state, { justUpdated: true, needsRefresh: true })
    localStorage.setItem("whats-new-pending-version", "2.1.0")
    render(() => <UpdateNotification />)
    await flushAsync()

    window.dispatchEvent(
      new CustomEvent("update-ready", {
        detail: { ...mocks.state, status: "update-ready", needsRefresh: true },
      })
    )
    await flushAsync()

    expect(mocks.remove).toHaveBeenCalledWith("app-update:pending")
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.loadNotes).not.toHaveBeenCalled()
    // Off-by-default must not consume a pending release-notes marker while
    // preferences may still be loading.
    expect(localStorage.getItem("whats-new-pending-version")).toBe("2.1.0")
  })

  it("still publishes critical required updates even when app updates are off", () => {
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

  it("shows the What's New blurb on update-completed when opted in", async () => {
    setAppUpdatesPref(true)
    render(() => <UpdateNotification />)
    window.dispatchEvent(
      new CustomEvent("update-completed", {
        detail: { ...mocks.state, currentVersion: "2.2.0", justUpdated: true },
      })
    )
    await flushAsync()

    expect(mocks.remove).toHaveBeenCalledWith("app-update:pending")
    expect(mocks.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "app-updated:2.2.0",
        releaseNotesVersion: "2.2.0",
        title: "Ditto updated",
        body: "Merge encrypted Spaces safely: Ditto keeps encrypted Spaces encrypted through every merge.",
      })
    )
    expect(mocks.upsert).toHaveBeenCalledTimes(1)
  })

  it("rehydrates an update detected before mount once the opt-in preference resolves", async () => {
    mocks.state.justUpdated = true
    render(() => <UpdateNotification />)
    await flushAsync()
    expect(mocks.scope).toHaveBeenCalledWith("reader")
    expect(mocks.upsert).not.toHaveBeenCalled()

    setAppUpdatesPref(true)
    await flushAsync()
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "app-updated:2.1.0",
        releaseNotesVersion: "2.1.0",
        body: "Faster memory search: Search results appear as you type.",
      })
    )
  })

  it("skips pre-reload update-available even when opted in", async () => {
    setAppUpdatesPref(true)
    render(() => <UpdateNotification />)
    window.dispatchEvent(
      new CustomEvent("update-ready", {
        detail: { ...mocks.state, status: "update-ready", needsRefresh: true },
      })
    )
    await flushAsync()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it("removes event listeners and cancels in-flight blurb loads when unmounted", async () => {
    let resolveNotes: ((value: VersionNotes | null) => void) | undefined
    mocks.loadNotes.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveNotes = resolve
        })
    )
    setAppUpdatesPref(true)
    mocks.state.justUpdated = true
    const { unmount } = render(() => <UpdateNotification />)
    flush()
    unmount()

    resolveNotes?.(sampleNotes("Late", "Should never publish."))
    await flushAsync()

    window.dispatchEvent(
      new CustomEvent("update-error", {
        detail: { outdated: true },
      })
    )
    flush()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it("holds the notes offer without a generic notice when a release ships before its notes", async () => {
    setAppUpdatesPref(true)
    mocks.notes = new Map()
    render(() => <UpdateNotification />)
    window.dispatchEvent(
      new CustomEvent("update-completed", {
        detail: { ...mocks.state, currentVersion: "2.3.0", justUpdated: true },
      })
    )
    await flushAsync()

    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(localStorage.getItem("whats-new-pending-version")).toBe("2.3.0")
  })

  it("offers held notes once with their What's New blurb on a later load", async () => {
    setAppUpdatesPref(true)
    localStorage.setItem("whats-new-pending-version", "2.1.0")
    render(() => <UpdateNotification />)
    await flushAsync()

    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "release-notes-ready:2.1.0",
        title: "Release notes are ready",
        body: "Faster memory search: Search results appear as you type.",
        releaseNotesVersion: "2.1.0",
      })
    )
    expect(localStorage.getItem("whats-new-pending-version")).toBeNull()

    cleanup()
    vi.clearAllMocks()
    render(() => <UpdateNotification />)
    await flushAsync()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it("does not reload or re-upsert an active release-notes offer when applying or error state changes", async () => {
    setAppUpdatesPref(true)
    mocks.state.justUpdated = true
    render(() => <UpdateNotification />)
    await flushAsync()

    expect(mocks.loadNotes).toHaveBeenCalledTimes(1)
    expect(mocks.upsert).toHaveBeenCalledTimes(1)
    expect(mocks.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "app-updated:2.1.0" })
    )

    setApplyingSignal(true)
    await flushAsync()
    setApplyingSignal(false)
    setApplyErrorSignal("Couldn't restart.")
    await flushAsync()

    expect(mocks.loadNotes).toHaveBeenCalledTimes(1)
    const updatedCalls = mocks.upsert.mock.calls.filter(
      ([entry]) => entry.id === "app-updated:2.1.0"
    )
    expect(updatedCalls).toHaveLength(1)
  })

  it("keeps the pending version intact when loading release notes fails", async () => {
    setAppUpdatesPref(true)
    localStorage.setItem("whats-new-pending-version", "2.1.0")
    mocks.loadNotes.mockRejectedValueOnce(new Error("chunk failed"))
    render(() => <UpdateNotification />)
    await flushAsync()

    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(localStorage.getItem("whats-new-pending-version")).toBe("2.1.0")
  })
})
