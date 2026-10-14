vi.unmock("@/lib/toast")
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast, toastNotificationId } from "./toast"
import {
  dismissV2NotificationPeek,
  getV2Notification,
  isV2NotificationActionPending,
  markV2NotificationSeen,
  replaceV2ServerNotifications,
  resetV2NotificationsForTest,
  runV2NotificationAction,
  setV2NotificationPeekPaused,
  setV2NotificationScope,
  upsertV2Notification,
  v2NotificationPeek,
  v2NotificationPeekQueue,
  v2Notifications,
  v2UnreadNotificationCount,
} from "@/components/v2/v2Notifications"

beforeEach(() => {
  localStorage.clear()
  resetV2NotificationsForTest()
  setV2NotificationScope("alice")
  vi.useFakeTimers()
})
afterEach(() => {
  resetV2NotificationsForTest()
  vi.useRealTimers()
  localStorage.clear()
})

describe("drawer feedback lifecycle", () => {
  it("expires receipts while preserving important history", () => {
    toast.success("Copied", { duration: 100 })
    toast.error("Couldn't save", { duration: 100 })
    expect(v2NotificationPeek()?.title).toBe("Copied")
    expect(v2UnreadNotificationCount()).toBe(1)
    vi.advanceTimersByTime(100)
    expect(v2NotificationPeek()?.title).toBe("Couldn't save")
    expect(v2Notifications()).toHaveLength(1)
    vi.advanceTimersByTime(100)
    expect(v2NotificationPeek()).toBeUndefined()
    expect(v2Notifications()[0].title).toBe("Couldn't save")
  })

  it("updates loading in place, including metadata without a text change", () => {
    const id = toast.loading("Upload", { progress: 10, duration: 50 })
    toast.loading("Upload", { id, progress: 90, duration: 50 })
    expect(v2Notifications()).toHaveLength(1)
    expect(v2NotificationPeek()?.feedback?.progress).toBe(90)
    vi.advanceTimersByTime(50)
    expect(v2Notifications()).toHaveLength(1)
    toast.success("Upload", { id, duration: 100 })
    expect(v2NotificationPeek()?.feedback?.status).toBe("success")
    expect(v2NotificationPeekQueue()).toHaveLength(1)
    vi.advanceTimersByTime(100)
    expect(v2Notifications()).toHaveLength(0)
  })

  it("keeps default loading feedback until the operation finishes", () => {
    const id = toast.loading("Drafting a workflow", {
      cancel: { label: "Cancel", onClick: vi.fn() },
    })
    const key = toastNotificationId(id)
    expect(v2NotificationPeek()?.feedback?.duration).toBe(Infinity)
    vi.advanceTimersByTime(60_000)
    expect(v2NotificationPeek()?.id).toBe(key)
    expect(v2NotificationPeek()?.feedback?.actions?.[0].label).toBe("Cancel")

    toast.success("Workflow drafted", { id })
    expect(v2NotificationPeek()?.id).toBe(key)
    expect(v2NotificationPeek()?.feedback?.status).toBe("success")
    expect(v2Notifications()).toHaveLength(0)
    vi.advanceTimersByTime(2999)
    expect(v2NotificationPeek()?.id).toBe(key)
    vi.advanceTimersByTime(1)
    expect(v2NotificationPeek()).toBeUndefined()
  })

  it("honors explicit loading preview durations", () => {
    const id = toast.loading("Working", { duration: 250 })
    vi.advanceTimersByTime(249)
    expect(v2NotificationPeek()?.id).toBe(toastNotificationId(id))
    vi.advanceTimersByTime(1)
    expect(v2NotificationPeek()).toBeUndefined()
    expect(getV2Notification(toastNotificationId(id))?.feedback?.status).toBe(
      "loading"
    )
  })

  it("pauses expiry while interacting and resumes the remaining time", () => {
    toast.info("Saved", { duration: 1000 })
    vi.advanceTimersByTime(400)
    setV2NotificationPeekPaused(true)
    vi.advanceTimersByTime(10000)
    expect(v2NotificationPeek()).toBeDefined()
    setV2NotificationPeekPaused(false)
    vi.advanceTimersByTime(599)
    expect(v2NotificationPeek()).toBeDefined()
    vi.advanceTimersByTime(1)
    expect(v2NotificationPeek()).toBeUndefined()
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
    const first = runV2NotificationAction(key, "action")
    await runV2NotificationAction(key, "action")
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(isV2NotificationActionPending(key, "action")).toBe(true)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    reject(new Error("offline"))
    await first
    expect(isV2NotificationActionPending(key, "action")).toBe(false)
    expect(v2NotificationPeek()?.id).toBe(key)
    warn.mockRestore()
  })

  it("preserves the undo lifetime and removes its callback on expiry", async () => {
    const onClick = vi.fn()
    const id = toast.success("Archived", {
      duration: 8000,
      action: { label: "Undo", onClick },
    })
    vi.advanceTimersByTime(8000)
    await runV2NotificationAction(toastNotificationId(id), "action")
    expect(onClick).not.toHaveBeenCalled()
  })

  it("keeps read and resolved state independent", () => {
    replaceV2ServerNotifications([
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
    expect(v2UnreadNotificationCount()).toBe(0)
    expect(v2Notifications()[0].done).toBeUndefined()
    expect(v2Notifications()[0].approvalId).toBe("a")
    expect(v2NotificationPeek()).toBeUndefined()
  })

  it("clears callbacks and pending arrivals across accounts, retaining only scoped safe history", async () => {
    const onClick = vi.fn()
    const id = toast.error("Alice failed", {
      action: { label: "Retry", onClick },
    })
    markV2NotificationSeen(toastNotificationId(id))
    setV2NotificationScope("bob")
    expect(v2Notifications()).toHaveLength(0)
    expect(v2NotificationPeek()).toBeUndefined()
    await runV2NotificationAction(toastNotificationId(id), "action")
    toast.success("Late Alice result", { id })
    expect(onClick).not.toHaveBeenCalled()
    expect(v2Notifications()).toHaveLength(0)
    setV2NotificationScope("alice")
    expect(v2Notifications()[0].title).toBe("Alice failed")
    expect(v2Notifications()[0].feedback?.actions).toBeUndefined()
    expect(v2UnreadNotificationCount()).toBe(0)
    expect(v2NotificationPeek()).toBeUndefined()
  })

  it("does not resurrect a promise result after account switching", async () => {
    let resolve!: (value: string) => void
    toast.promise(
      new Promise<string>((done) => {
        resolve = done
      }),
      { loading: "Working", success: "Done" }
    )
    setV2NotificationScope("bob")
    resolve("done")
    await vi.runAllTimersAsync()
    expect(v2Notifications()).toHaveLength(0)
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
    expect(v2Notifications()).toHaveLength(0)
    expect(getV2Notification(toastNotificationId(id!))?.title).toBe("Done")
  })

  it("clears a single id or all compatibility receipts without deleting server events", () => {
    const a = toast.info("A")
    const b = toast.info("B")
    upsertV2Notification({
      id: "srv:keep",
      serverId: "keep",
      kind: "friend",
      title: "Friend",
      body: "",
      timestamp: 1,
    })
    toast.dismiss(a)
    expect(getV2Notification(toastNotificationId(a))).toBeUndefined()
    expect(getV2Notification(toastNotificationId(b))?.title).toBe("B")
    expect(v2Notifications()).toHaveLength(1)
    toast.dismiss()
    expect(getV2Notification(toastNotificationId(b))).toBeUndefined()
    expect(v2Notifications().map((entry) => entry.id)).toEqual(["srv:keep"])
    dismissV2NotificationPeek()
  })
})
