vi.unmock("@/lib/toast")
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { notify } from "./notify"
import { toastNotificationId } from "./toast"
import {
  getNotification,
  notificationList,
  notificationPeek,
  resetNotificationsForTest,
  setNotificationScope,
  unreadNotificationCount,
} from "@/components/notifications/notificationList"

beforeEach(() => {
  localStorage.clear()
  setNotificationScope("user-1")
  flush()
})
afterEach(() => {
  resetNotificationsForTest()
  flush()
  localStorage.clear()
})

describe("notify", () => {
  it("defaults to a transient drawer receipt without an unread badge", () => {
    notify({ title: "Copied" })
    flush()
    expect(notificationPeek()?.title).toBe("Copied")
    expect(notificationPeek()?.feedback?.retention).toBe("transient")
    expect(unreadNotificationCount()).toBe(0)
  })
  it.each(["notification", "both"] as const)(
    "keeps %s events in drawer history",
    (surface) => {
      notify({ surface, title: "Report ready", body: "Open it." })
      flush()
      expect(notificationList()).toHaveLength(1)
      expect(notificationPeek()?.feedback?.retention).toBe("history")
      expect(unreadNotificationCount()).toBe(1)
    }
  )
  it("preserves severity and actions on a stable local row", () => {
    notify({ id: "job-7", surface: "notification", title: "Running" })
    notify({
      id: "job-7",
      surface: "notification",
      severity: "critical",
      title: "Failed",
      body: "Try again",
      action: { label: "Retry", onClick: () => {} },
    })
    flush()
    expect(notificationList()).toHaveLength(1)
    expect(notificationList()[0]).toMatchObject({
      id: "feedback:notify:job-7",
      body: "Try again",
      severity: "critical",
      feedback: { actions: [{ label: "Retry" }] },
    })
  })
  it("gives unrelated events separate identities", () => {
    const first = notify({ title: "One" })
    const second = notify({ title: "Two" })
    flush()
    expect(first).not.toBe(second)
    expect(getNotification(toastNotificationId(first))?.title).toBe("One")
    expect(getNotification(toastNotificationId(second))?.title).toBe("Two")
    expect(notificationList()).toHaveLength(0)
  })
})
