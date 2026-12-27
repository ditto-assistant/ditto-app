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
  dismissNotificationPeek,
  getNotification,
  markAllNotificationsSeen,
  notificationList as notificationListSignal,
  notificationPeek as notificationPeekSignal,
  replaceServerNotifications,
  resetNotificationsForTest,
  setNotificationReadSync,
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

  describe("provisional copy (#2928)", () => {
    // A redacted push whose inbox row could not be read shows generic copy;
    // the socket frame for the same id still brings the sender.
    const generic = {
      id: "n-share",
      kind: "file_shared",
      title: "A file was shared with you",
      body: "Open Ditto to see it.",
      provisional: true,
    }
    const hydrated = {
      id: "n-share",
      kind: "file_shared",
      eyebrow: "Files",
      title: "Ada shared a file",
      body: "Project notes",
      actionLabel: "View",
      onAction: vi.fn(),
    }

    it("lets the real alert replace it in place", () => {
      expect(presentForegroundNotification(generic)).toBe(true)
      expect(notificationPeek()?.title).toBe("A file was shared with you")

      expect(presentForegroundNotification(hydrated)).toBe(true)

      expect(notificationList()).toHaveLength(1)
      expect(notificationPeek()).toMatchObject({
        id: "srv:n-share",
        title: "Ada shared a file",
        body: "Project notes",
      })
      expect(getNotification("srv:n-share")?.feedback?.actions).toEqual([
        { id: "open", label: "View", role: "primary" },
      ])
      // The real alert claims the id like any other.
      expect(presentForegroundNotification(hydrated)).toBe(false)
    })

    it("corrects the drawer without a new alert once the reply is on screen", () => {
      mocks.native = false
      const reply = {
        id: "n-reply",
        kind: "turn_completed",
        title: "Ada replied",
        body: "The plan is ready",
        graphId: "",
        sessionId: "main",
      }
      expect(
        presentForegroundNotification({
          ...generic,
          id: "n-reply",
          kind: "turn_completed",
        })
      ).toBe(true)
      dismissNotificationPeek("srv:n-reply", "action")
      expect(notificationPeek()).toBeUndefined()

      // The person opens the conversation before the socket frame lands.
      setVisibleNotificationThread("", "main")
      expect(presentForegroundNotification(reply)).toBe(false)

      expect(notificationPeek()).toBeUndefined()
      expect(notificationList()).toHaveLength(1)
      expect(getNotification("srv:n-reply")).toMatchObject({
        title: "Ada replied",
        body: "The plan is ready",
        thread: { graphId: "", sessionId: "main" },
      })
      // And it stays consumed after they navigate away.
      setVisibleNotificationThread("", "")
      expect(presentForegroundNotification(reply)).toBe(false)
      expect(notificationPeek()).toBeUndefined()
    })

    it("never shows twice, nor after the real alert", () => {
      expect(presentForegroundNotification(generic)).toBe(true)
      expect(presentForegroundNotification(generic)).toBe(false)

      resetForegroundNotificationsForTest()
      resetNotificationsForTest()
      expect(presentForegroundNotification(hydrated)).toBe(true)
      expect(presentForegroundNotification(generic)).toBe(false)
      expect(notificationPeek()?.title).toBe("Ada shared a file")
    })

    it("is server-backed when it names its inbox row", () => {
      // The inbox could not resolve the row, so the stand-in is all the drawer
      // has. It must still converge with the server like any other arrival.
      expect(
        presentForegroundNotification({ ...generic, serverId: "n-share" })
      ).toBe(true)
      expect(getNotification("srv:n-share")?.serverId).toBe("n-share")

      // A list asked for before the push arrived cannot hold the row.
      replaceServerNotifications([], { requestedAt: Date.now() - 60_000 })
      expect(getNotification("srv:n-share")).toBeDefined()

      // Reading it reaches the server, so other devices clear it too.
      const readSync = vi.fn()
      setNotificationReadSync(readSync)
      markAllNotificationsSeen()
      expect(readSync).toHaveBeenCalledWith(["n-share"])

      // A list asked for afterwards is authoritative: dismissed elsewhere.
      replaceServerNotifications([], { requestedAt: Date.now() + 1 })
      expect(getNotification("srv:n-share")).toBeUndefined()
    })

    it("keeps the server id an existing entry already has", () => {
      presentForegroundNotification({ ...hydrated, serverId: "row-1" })
      resetForegroundNotificationsForTest()
      presentForegroundNotification({ ...hydrated, serverId: "other" })
      expect(getNotification("srv:n-share")?.serverId).toBe("row-1")
    })

    it("stays local without a server id", () => {
      presentForegroundNotification(generic)
      expect(getNotification("srv:n-share")?.serverId).toBeUndefined()
    })

    it("keeps an existing entry's text for a real alert that upgrades nothing", () => {
      // The inbox already holds the row; a late push for it must not
      // overwrite the richer text with its own.
      expect(
        presentForegroundNotification({ ...hydrated, id: "n-inbox" })
      ).toBe(true)
      resetForegroundNotificationsForTest()
      expect(
        presentForegroundNotification({
          ...hydrated,
          id: "n-inbox",
          title: "Someone shared a file",
        })
      ).toBe(true)
      expect(getNotification("srv:n-inbox")?.title).toBe("Ada shared a file")
    })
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
