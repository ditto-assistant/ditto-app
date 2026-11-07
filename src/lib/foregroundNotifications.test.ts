import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  native: true,
  ios: false,
  physical: true,
  toast: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.native,
  isNativeIOSPlatform: () => mocks.ios,
}))

vi.mock("@/lib/activityIslandDevice", () => ({
  activityIslandPresentationMode: () =>
    mocks.physical ? "physical" : "software",
}))

vi.mock("@/lib/toast", () => ({
  toast: Object.assign(mocks.toast, {
    warning: mocks.warning,
    error: mocks.error,
  }),
}))

import {
  presentForegroundNotification,
  resetForegroundNotificationsForTest,
  setNativeNotificationAppActive,
  socketNotificationPresentsInForeground,
  suppressForegroundNotification,
} from "./foregroundNotifications"
import { setVisibleNotificationThread } from "./notificationPresence"
import {
  getNotification,
  resetNotificationsForTest,
  notificationPeek as notificationPeekSignal,
  notificationList as notificationListSignal,
} from "@/components/notifications/notificationList"

// The store commits on Solid's schedule (it cannot flush from inside a
// mutation's action), so synchronous assertions flush first.
const notificationList = () => (flush(), notificationListSignal())
const notificationPeek = () => (flush(), notificationPeekSignal())
afterEach(() => resetNotificationsForTest())

describe("foreground native notification policy", () => {
  beforeEach(() => {
    resetForegroundNotificationsForTest()
    setVisibleNotificationThread("", "")
    mocks.native = true
    mocks.ios = false
    mocks.physical = true
    vi.clearAllMocks()
  })

  it.each(["web", "android", "ios"])(
    "suppresses the visible chat on %s, including delivery after navigating away",
    (platform) => {
      mocks.native = platform !== "web"
      mocks.ios = platform === "ios"
      setVisibleNotificationThread("graph-a", "main")
      const completion = {
        id: "visible-turn",
        kind: "turn_completed",
        title: "Ditto replied",
        body: "Ready",
        graphId: "graph-a",
        sessionId: "main",
      }
      expect(presentForegroundNotification(completion)).toBe(false)
      expect(notificationList()).toHaveLength(0)
      setVisibleNotificationThread("", "")
      expect(presentForegroundNotification(completion)).toBe(false)
    }
  )

  it("shows a markdown result as a short plain line, and never an empty body", () => {
    presentForegroundNotification({
      id: "n-markdown",
      kind: "workflow_alert",
      title: "This week's dinners",
      body:
        "### Dinners\n- **Mon:** Sheet-pan chicken\n" + "- more\n".repeat(80),
    })
    const shown = getNotification("srv:n-markdown")!.body
    expect(shown.startsWith("Dinners Mon: Sheet-pan chicken")).toBe(true)
    expect(shown.length).toBeLessThanOrEqual(181)
    presentForegroundNotification({
      id: "n-fence",
      kind: "workflow_alert",
      title: "Result",
      body: "```json\n{}\n```",
    })
    expect(getNotification("srv:n-fence")!.body).not.toBe("")
  })

  it("renders during foreground startup before lifecycle state resolves", () => {
    expect(
      presentForegroundNotification({
        id: "n-startup",
        kind: "workflow_alert",
        title: "Approval needed",
        body: "Review the pending task.",
      })
    ).toBe(true)
    expect(notificationList()).toHaveLength(1)
  })

  it("consumes a watched Main reply stamped with the canonical graph id", () => {
    mocks.native = false
    setVisibleNotificationThread("", "main", "user-1")
    // The backend names Personal Main `user_memories_<uid>` (DITTO-2156).
    expect(
      presentForegroundNotification({
        id: "canonical-main",
        kind: "turn_completed",
        title: "Ditto replied",
        body: "Ready",
        graphId: "user_memories_user-1",
        sessionId: "main",
      })
    ).toBe(false)
    expect(notificationList()).toHaveLength(0)
  })

  it("keeps a hidden web tab's completion eligible instead of treating it as witnessed", () => {
    mocks.native = false
    setVisibleNotificationThread("", "main")
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")
    try {
      expect(
        presentForegroundNotification({
          id: "hidden-web",
          kind: "turn_completed",
          title: "Reply",
          body: "Ready",
          graphId: "",
          sessionId: "main",
        })
      ).toBe(true)
      expect(notificationList()).toHaveLength(1)
    } finally {
      visibility.mockRestore()
    }
  })

  it("keeps a backgrounded socket alert eligible for foreground redelivery", () => {
    setNativeNotificationAppActive(false)
    expect(
      presentForegroundNotification({
        id: "n-background",
        kind: "agent_job_completed",
        title: "Task finished",
        body: "Ready when you are.",
      })
    ).toBe(false)
    expect(notificationList()).toHaveLength(0)

    setNativeNotificationAppActive(true)
    expect(
      presentForegroundNotification({
        id: "n-background",
        kind: "agent_job_completed",
        title: "Task finished",
        body: "Ready when you are.",
      })
    ).toBe(true)
    expect(notificationList()).toHaveLength(1)
  })

  it("deduplicates a background alert when native delivery already showed it", () => {
    setNativeNotificationAppActive(false)
    suppressForegroundNotification("n-native-background")
    setNativeNotificationAppActive(true)

    expect(
      presentForegroundNotification({
        id: "n-native-background",
        kind: "agent_job_failed",
        title: "Task failed",
        body: "Open Ditto for details.",
      })
    ).toBe(false)
    expect(notificationList()).toHaveLength(0)
  })

  it("renders once in-app while active and deduplicates FCM against WebSocket", () => {
    setNativeNotificationAppActive(true)
    const notification = {
      id: "n-active",
      kind: "agent_job_completed",
      title: "Task finished",
      body: "Ready when you are.",
    }

    expect(presentForegroundNotification(notification)).toBe(true)
    expect(presentForegroundNotification(notification)).toBe(false)
    expect(notificationList()).toHaveLength(1)
  })
})

it.each([true, false])(
  "uses the same drawer with or without a physical island (%s)",
  (physical) => {
    resetForegroundNotificationsForTest()
    vi.clearAllMocks()
    mocks.ios = true
    mocks.physical = physical
    presentForegroundNotification({
      id: "hardware",
      kind: "test",
      title: "Ready",
      body: "Done",
    })
    expect(notificationPeek()?.title).toBe("Ready")
  }
)

describe("socketNotificationPresentsInForeground", () => {
  it.each([
    "billing_low_balance",
    "auto_topup_started",
    "auto_topup_succeeded",
    "auto_topup_needs_attention",
  ])("leaves %s presentation to the app-wide billing handler", (kind) => {
    expect(socketNotificationPresentsInForeground(kind)).toBe(false)
  })
  it("never pops an error entry: its own device already showed the toast", () => {
    expect(socketNotificationPresentsInForeground("error")).toBe(false)
    expect(socketNotificationPresentsInForeground("file_shared")).toBe(false)
    expect(socketNotificationPresentsInForeground("friend_request")).toBe(false)
    expect(socketNotificationPresentsInForeground("agent_job_failed")).toBe(
      true
    )
  })
})
