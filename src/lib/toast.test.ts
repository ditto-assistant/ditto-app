import { flush } from "solid-js"
vi.unmock("@/lib/toast")
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast, toastNotificationId } from "./toast"
import {
  dismissNotificationPeek,
  getNotification,
  isNotificationActionPending as isNotificationActionPendingSignal,
  markNotificationSeen,
  notificationList as notificationListSignal,
  notificationPeekQueue as notificationPeekQueueSignal,
  notificationPeek as notificationPeekSignal,
  replaceServerNotifications,
  resetNotificationsForTest,
  runNotificationAction,
  setNotificationPeekPaused,
  setNotificationScope,
  unreadNotificationCount as unreadNotificationCountSignal,
  upsertNotification,
} from "@/components/notifications/notificationList"

// The store commits on Solid's schedule (it cannot flush from inside a
// mutation's action), so synchronous assertions flush first.
const isNotificationActionPending = (id: string, actionId: string) => (
  flush(),
  isNotificationActionPendingSignal(id, actionId)
)
const notificationList = () => (flush(), notificationListSignal())
const notificationPeek = () => (flush(), notificationPeekSignal())
const notificationPeekQueue = () => (flush(), notificationPeekQueueSignal())
const unreadNotificationCount = () => (flush(), unreadNotificationCountSignal())

beforeEach(() => {
  localStorage.clear()
  resetNotificationsForTest()
  setNotificationScope("alice")
  vi.useFakeTimers()
})
afterEach(() => {
  resetNotificationsForTest()
  vi.useRealTimers()
  localStorage.clear()
})

describe("drawer feedback lifecycle", () => {
  it("expires transient receipts and error toasts while preserving important history", () => {
    toast.success("Copied", { duration: 100 })
    toast.error("Transient failure", { duration: 100 })
    toast.error("Couldn't save", { duration: 100, important: true })
    expect(notificationPeek()?.title).toBe("Copied")
    expect(unreadNotificationCount()).toBe(1)
    expect(notificationList().map((entry) => entry.title)).toEqual([
      "Couldn't save",
    ])
    vi.advanceTimersByTime(100)
    expect(notificationPeek()?.title).toBe("Transient failure")
    expect(unreadNotificationCount()).toBe(1)
    vi.advanceTimersByTime(100)
    expect(notificationPeek()?.title).toBe("Couldn't save")
    expect(notificationList()).toHaveLength(1)
    vi.advanceTimersByTime(100)
    expect(notificationPeek()).toBeUndefined()
    expect(notificationList()[0].title).toBe("Couldn't save")
  })

  it("updates loading in place, including metadata without a text change", () => {
    const id = toast.loading("Upload", { progress: 10, duration: 50 })
    toast.loading("Upload", { id, progress: 90, duration: 50 })
    expect(notificationList()).toHaveLength(1)
    expect(notificationPeek()?.feedback?.progress).toBe(90)
    vi.advanceTimersByTime(50)
    expect(notificationList()).toHaveLength(1)
    toast.success("Upload", { id, duration: 100 })
    expect(notificationPeek()?.feedback?.status).toBe("success")
    expect(notificationPeekQueue()).toHaveLength(1)
    vi.advanceTimersByTime(100)
    expect(notificationList()).toHaveLength(0)
  })

  it("keeps default loading feedback until the operation finishes", () => {
    const id = toast.loading("Drafting a workflow", {
      cancel: { label: "Cancel", onClick: vi.fn() },
    })
    const key = toastNotificationId(id)
    expect(notificationPeek()?.feedback?.duration).toBe(Infinity)
    vi.advanceTimersByTime(60_000)
    expect(notificationPeek()?.id).toBe(key)
    expect(notificationPeek()?.feedback?.actions?.[0].label).toBe("Cancel")

    toast.success("Workflow drafted", { id })
    expect(notificationPeek()?.id).toBe(key)
    expect(notificationPeek()?.feedback?.status).toBe("success")
    expect(notificationList()).toHaveLength(0)
    vi.advanceTimersByTime(2999)
    expect(notificationPeek()?.id).toBe(key)
    vi.advanceTimersByTime(1)
    expect(notificationPeek()).toBeUndefined()
  })

  it("honors explicit loading preview durations", () => {
    const id = toast.loading("Working", { duration: 250 })
    vi.advanceTimersByTime(249)
    expect(notificationPeek()?.id).toBe(toastNotificationId(id))
    vi.advanceTimersByTime(1)
    expect(notificationPeek()).toBeUndefined()
    expect(getNotification(toastNotificationId(id))?.feedback?.status).toBe(
      "loading"
    )
  })

  it("pauses expiry while interacting and resumes the remaining time", () => {
    toast.info("Saved", { duration: 1000 })
    vi.advanceTimersByTime(400)
    setNotificationPeekPaused(true)
    vi.advanceTimersByTime(10000)
    expect(notificationPeek()).toBeDefined()
    setNotificationPeekPaused(false)
    vi.advanceTimersByTime(599)
    expect(notificationPeek()).toBeDefined()
    vi.advanceTimersByTime(1)
    expect(notificationPeek()).toBeUndefined()
  })

  it("runs a pending action once and retains it when its promise rejects", async () => {
    let reject!: (error: Error) => void
    const onClick = vi.fn(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail
        })
    )
    const id = toast.error("Offline", { action: { label: "Retry", onClick } })
    const key = toastNotificationId(id)
    const first = runNotificationAction(key, "action")
    await runNotificationAction(key, "action")
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(isNotificationActionPending(key, "action")).toBe(true)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    reject(new Error("offline"))
    await first
    expect(isNotificationActionPending(key, "action")).toBe(false)
    expect(notificationPeek()?.id).toBe(key)
    warn.mockRestore()
  })

  it("preserves the undo lifetime and removes its callback on expiry", async () => {
    const onClick = vi.fn()
    const id = toast.success("Archived", {
      duration: 8000,
      action: { label: "Undo", onClick },
    })
    vi.advanceTimersByTime(8000)
    await runNotificationAction(toastNotificationId(id), "action")
    expect(onClick).not.toHaveBeenCalled()
  })

  it("keeps read and resolved state independent", () => {
    replaceServerNotifications([
      {
        id: "srv:approval",
        serverId: "approval",
        kind: "tool_approval",
        title: "Allow?",
        body: "Review",
        timestamp: 1,
        read: true,
        approvalId: "a",
      },
    ])
    expect(unreadNotificationCount()).toBe(0)
    expect(notificationList()[0].done).toBeUndefined()
    expect(notificationList()[0].approvalId).toBe("a")
    expect(notificationPeek()).toBeUndefined()
  })

  it("clears callbacks and pending arrivals across accounts, retaining only scoped safe history", async () => {
    const onClick = vi.fn()
    const id = toast.error("Alice failed", {
      important: true,
      action: { label: "Retry", onClick },
    })
    markNotificationSeen(toastNotificationId(id))
    setNotificationScope("bob")
    expect(notificationList()).toHaveLength(0)
    expect(notificationPeek()).toBeUndefined()
    await runNotificationAction(toastNotificationId(id), "action")
    toast.success("Late Alice result", { id })
    expect(onClick).not.toHaveBeenCalled()
    expect(notificationList()).toHaveLength(0)
    setNotificationScope("alice")
    expect(notificationList()[0].title).toBe("Alice failed")
    expect(notificationList()[0].feedback?.actions).toBeUndefined()
    expect(unreadNotificationCount()).toBe(0)
    expect(notificationPeek()).toBeUndefined()
  })

  it("does not resurrect a promise result after account switching", async () => {
    let resolve!: (value: string) => void
    toast.promise(
      new Promise<string>((done) => {
        resolve = done
      }),
      { loading: "Working", success: "Done" }
    )
    setNotificationScope("bob")
    resolve("done")
    await vi.runAllTimersAsync()
    expect(notificationList()).toHaveLength(0)
  })

  it("turns a promise result into the same row", async () => {
    let resolve!: (value: string) => void
    const id = toast.promise(
      new Promise<string>((done) => {
        resolve = done
      }),
      { loading: "Working", success: (value) => value }
    )
    resolve("Done")
    await vi.advanceTimersByTimeAsync(0)
    expect(notificationList()).toHaveLength(0)
    expect(getNotification(toastNotificationId(id!))?.title).toBe("Done")
  })

  it("clears a single id or all compatibility receipts without deleting server events", () => {
    const a = toast.info("A")
    const b = toast.info("B")
    upsertNotification({
      id: "srv:keep",
      serverId: "keep",
      kind: "friend",
      title: "Friend",
      body: "",
      timestamp: 1,
    })
    toast.dismiss(a)
    expect(getNotification(toastNotificationId(a))).toBeUndefined()
    expect(getNotification(toastNotificationId(b))?.title).toBe("B")
    expect(notificationList()).toHaveLength(1)
    toast.dismiss()
    expect(getNotification(toastNotificationId(b))).toBeUndefined()
    expect(notificationList().map((entry) => entry.id)).toEqual(["srv:keep"])
    dismissNotificationPeek()
  })
})
