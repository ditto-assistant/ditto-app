import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resetActivityIslandPresentationForTests } from "@/lib/activityIslandDevice"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  resetForegroundNotificationsForTest,
  setNativeNotificationAppActive,
} from "@/lib/foregroundNotifications"
import { fileNotifications, handleNotificationEvent } from "./useNotifications"
import { setVisibleNotificationThread } from "@/lib/notificationPresence"

import {
  getV2Notification,
  resetV2NotificationsForTest,
  v2NotificationPeekQueue,
} from "@/components/v2/v2Notifications"

vi.mock("@/lib/platform", () => ({
  getPlatformString: () => "ios",
  isNativePlatform: () => true,
  isNativeIOSPlatform: () => true,
}))

vi.mock("@/lib/queryClient", () => ({
  queryClient: {
    invalidateQueries: vi.fn(),
    setQueriesData: vi.fn(),
  },
}))

const notificationsApi = vi.hoisted(() => ({ markNotificationRead: vi.fn() }))

vi.mock("@/api/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/notifications")>()),
  markNotificationRead: notificationsApi.markNotificationRead,
}))

beforeEach(() => {
  vi.clearAllMocks()
  notificationsApi.markNotificationRead.mockResolvedValue({})
  resetActivityIslandPresentationForTests(true)
  flush()
  resetV2NotificationsForTest()
  flush()
  resetForegroundNotificationsForTest()
  flush()
  setNativeNotificationAppActive(true)
  flush()
  setVisibleNotificationThread("", "")
  flush()
})

afterEach(() => resetV2NotificationsForTest())

describe("PAYG refill lifecycle notifications", () => {
  it("keeps an already-read billing notification in history without a popup", () => {
    handleNotificationEvent({
      type: "notification",
      data: {
        notificationId: "billing-read",
        type: "auto_topup_succeeded",
        title: "Credits added",
        body: "Charged",
        read: true,
        createdAt: "2026-10-25T21:00:00Z",
      },
    } as ChatSocketEvent)
    flush()
    expect(
      fileNotifications().find((n) => n.notificationId === "billing-read")?.read
    ).toBe(true)
    expect(v2NotificationPeekQueue()).toEqual([])
  })
  it.each([
    "billing_low_balance",
    "auto_topup_started",
    "auto_topup_succeeded",
    "auto_topup_needs_attention",
  ])("pops up %s without a mounted chat feed and ignores replay", (kind) => {
    const id = `billing-${kind}`
    const event = {
      type: "notification",
      data: {
        notificationId: id,
        type: kind,
        title: "PAYG refill",
        body: "Your card charge update",
        severity: "info",
        createdAt: "2026-10-25T21:00:00Z",
      },
    } as ChatSocketEvent
    handleNotificationEvent(event)
    handleNotificationEvent(event)
    expect(getV2Notification(`srv:${id}`)).toMatchObject({
      title: "PAYG refill",
      body: "Your card charge update",
      serverKind: kind,
    })
    expect(v2NotificationPeekQueue()).toEqual([`srv:${id}`])
    expect(
      fileNotifications().filter((n) => n.notificationId === id)
    ).toHaveLength(1)
  })
})

describe("friend request notifications", () => {
  it("shows a realtime friend request in the shared drawer", () => {
    handleNotificationEvent({
      type: "notification",
      data: {
        notificationId: "friend-request-42",
        type: "friend_request",
        actorUid: "sender-1",
        actorName: "@alan",
        title: "Friend request",
        body: "@alan wants to be friends.",
        resourceId: "42",
        createdAt: "2026-08-15T20:00:00Z",
      },
    } as ChatSocketEvent)
    flush()

    expect(getV2Notification("srv:friend-request-42")).toMatchObject({
      id: "srv:friend-request-42",
      kind: "friend",
      serverKind: "friend_request",
      title: "Friend request",
      body: "@alan wants to be friends.",
      feedback: { status: "info", retention: "history" },
    })
    expect(v2NotificationPeekQueue()).toEqual(["srv:friend-request-42"])
  })
})

describe("workflow notifications", () => {
  it("shows a detailed workflow alert without treating it as a file", () => {
    const event = {
      data: {
        notificationId: "workflow-alert-warning",
        type: "workflow_alert",
        title: "OpenRouter balance low",
        body: "$23.50 remains. Top up OpenRouter.",
        severity: "warning",
      },
    } as ChatSocketEvent

    handleNotificationEvent(event)
    flush()
    handleNotificationEvent(event)
    flush()

    expect(getV2Notification("srv:workflow-alert-warning")).toMatchObject({
      title: "OpenRouter balance low",
      body: "$23.50 remains. Top up OpenRouter.",
      severity: "warning",
      feedback: { status: "warning", duration: 15_000, retention: "history" },
    })
    expect(v2NotificationPeekQueue()).toEqual(["srv:workflow-alert-warning"])
    expect(stored("workflow-alert-warning")).toBeUndefined()
  })

  it("keeps critical severity in the shared drawer for exhausted balances", () => {
    handleNotificationEvent({
      data: {
        notificationId: "workflow-alert-critical",
        type: "workflow_alert",
        title: "OpenRouter credits exhausted",
        body: "Inference is blocked until the account is topped up.",
        severity: "critical",
      },
    } as ChatSocketEvent)
    flush()

    expect(getV2Notification("srv:workflow-alert-critical")).toMatchObject({
      title: "OpenRouter credits exhausted",
      body: "Inference is blocked until the account is topped up.",
      severity: "critical",
      feedback: { status: "error", duration: 15_000, retention: "history" },
    })
    expect(v2NotificationPeekQueue()).toEqual(["srv:workflow-alert-critical"])
  })
})

function turnCompleted(id: string, sessionId: string) {
  return {
    data: {
      notificationId: id,
      type: "turn_completed",
      title: "Ditto replied",
      body: "summarize this thread",
      agentId: sessionId,
    },
  } as ChatSocketEvent
}

function stored(id: string) {
  return fileNotifications().find((n) => n.notificationId === id)
}

describe("turn-completed notifications", () => {
  it("keeps a completion unread when its graph comes from the socket envelope", () => {
    setVisibleNotificationThread("", "session-a")
    flush()
    handleNotificationEvent({
      ...turnCompleted("turn-other-envelope-graph", "session-a"),
      graphID: "company-graph",
    })
    flush()
    expect(stored("turn-other-envelope-graph")?.kgId).toBe("company-graph")
    expect(stored("turn-other-envelope-graph")?.read).toBe(false)
    expect(notificationsApi.markNotificationRead).not.toHaveBeenCalled()
  })

  it("does not surface a completion for the chat the user is watching", () => {
    setVisibleNotificationThread("", "session-a")
    flush()
    handleNotificationEvent(
      turnCompleted("turn-active", "session-a"),
      "session-a"
    )
    flush()

    expect(v2NotificationPeekQueue()).toEqual([])
    // Kept in the inbox for history, but already read.
    expect(stored("turn-active")?.read).toBe(true)
    // The server counted it unread when it wrote the row, so tell it.
    expect(notificationsApi.markNotificationRead).toHaveBeenCalledWith(
      "turn-active"
    )
  })

  it("still notifies when the completion belongs to another chat", () => {
    setVisibleNotificationThread("", "session-a")
    flush()
    handleNotificationEvent(
      turnCompleted("turn-other", "session-b"),
      "session-a"
    )
    flush()

    // V2 owns completion badges; the legacy Files badge must stay unchanged.
    expect(stored("turn-other")?.read).toBe(false)
    expect(notificationsApi.markNotificationRead).not.toHaveBeenCalled()
  })

  it("still notifies for the active chat when the tab is hidden", () => {
    setVisibleNotificationThread("", "session-a")
    flush()
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")
    try {
      handleNotificationEvent(
        turnCompleted("turn-hidden", "session-a"),
        "session-a"
      )
      flush()
    } finally {
      visibility.mockRestore()
    }

    // V2 owns completion badges; the legacy Files badge must stay unchanged.
    expect(stored("turn-hidden")?.read).toBe(false)
  })

  it("notifies when no active session is known", () => {
    handleNotificationEvent(turnCompleted("turn-no-session", "session-a"))
    flush()

    // V2 owns completion badges; the legacy Files badge must stay unchanged.
    expect(stored("turn-no-session")?.read).toBe(false)
  })

  it("does not suppress a file share for the active chat", () => {
    handleNotificationEvent(
      {
        data: {
          notificationId: "file-active",
          type: "file_shared",
          title: "budget.csv",
          actorName: "Ada",
          agentId: "session-a",
          artifactId: "artifact-1",
        },
      } as ChatSocketEvent,
      "session-a"
    )
    flush()

    // V2 owns completion badges; the legacy Files badge must stay unchanged.
    expect(stored("file-active")?.read).toBe(false)
    expect(getV2Notification("srv:file-active")).toMatchObject({
      kind: "share",
      title: "Ada shared a file",
      body: "budget.csv",
      feedback: { status: "info", retention: "history" },
    })
    expect(v2NotificationPeekQueue()).toEqual(["srv:file-active"])
  })
})
