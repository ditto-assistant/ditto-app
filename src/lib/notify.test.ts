vi.unmock("@/lib/toast")
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { notify } from "./notify"
import { toastNotificationId } from "./toast"
import {
  getV2Notification,
  resetV2NotificationsForTest,
  setV2NotificationScope,
  v2NotificationPeek,
  v2Notifications,
  v2UnreadNotificationCount,
} from "@/components/v2/v2Notifications"

beforeEach(() => {
  localStorage.clear()
  setV2NotificationScope("user-1")
})
afterEach(() => {
  resetV2NotificationsForTest()
  localStorage.clear()
})

describe("notify", () => {
  it("defaults to a transient drawer receipt without an unread badge", () => {
    notify({ title: "Copied" })
    expect(v2NotificationPeek()?.title).toBe("Copied")
    expect(v2NotificationPeek()?.feedback?.retention).toBe("transient")
    expect(v2UnreadNotificationCount()).toBe(0)
  })
  it.each(["notification", "both"] as const)(
    "keeps %s events in drawer history",
    (surface) => {
      notify({ surface, title: "Report ready", body: "Open it." })
      expect(v2Notifications()).toHaveLength(1)
      expect(v2NotificationPeek()?.feedback?.retention).toBe("history")
      expect(v2UnreadNotificationCount()).toBe(1)
    }
  )
  it("preserves severity and actions on a stable local row", () => {
    notify({ id: "job-7", surface: "notification", title: "Running" })
    notify({
      id: "job-7",
      severity: "critical",
      title: "Failed",
      body: "Try again",
      action: { label: "Retry", onClick: () => {} },
    })
    expect(v2Notifications()).toHaveLength(1)
    expect(v2Notifications()[0]).toMatchObject({
      id: "feedback:notify:job-7",
      body: "Try again",
      severity: "critical",
      feedback: { actions: [{ label: "Retry" }] },
    })
  })
  it("gives unrelated events separate identities", () => {
    const first = notify({ title: "One" })
    const second = notify({ title: "Two" })
    expect(first).not.toBe(second)
    expect(getV2Notification(toastNotificationId(first))?.title).toBe("One")
    expect(getV2Notification(toastNotificationId(second))?.title).toBe("Two")
    expect(v2Notifications()).toHaveLength(0)
  })
})
