import { beforeEach, describe, expect, it, vi } from "vitest"
import { resetActivityIslandPresentationForTests } from "@/lib/activityIslandDevice"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  activityIslandNotifications,
  resetActivityIslandNotificationsForTests,
} from "@/lib/activityIslandNotifications"
import {
  resetForegroundNotificationsForTest,
  setNativeNotificationAppActive,
} from "@/lib/foregroundNotifications"
import { fileNotifications, handleNotificationEvent } from "./useNotifications"
import { setVisibleNotificationThread } from "@/lib/notificationPresence"

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    error: vi.fn(),
    warning: vi.fn(),
  })
)

vi.mock("sonner-solid", () => ({ toast }))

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
  resetActivityIslandNotificationsForTests()
  resetForegroundNotificationsForTest()
  setNativeNotificationAppActive(true)
  setVisibleNotificationThread("", "")
})

describe("friend request notifications", () => {
  it("shows a realtime friend request in the liquid island", () => {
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

    expect(activityIslandNotifications()).toEqual([
      expect.objectContaining({
        id: "friend-request-42",
        kind: "friend_request",
        eyebrow: "Friends",
        title: "Friend request",
        body: "@alan wants to be friends.",
      }),
    ])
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
    handleNotificationEvent(event)

    expect(toast.warning).toHaveBeenCalledTimes(1)
    expect(toast.warning).toHaveBeenCalledWith(
      "OpenRouter balance low",
      expect.objectContaining({
        description: "$23.50 remains. Top up OpenRouter.",
        duration: 15_000,
      })
    )
  })

  it("uses the critical toast treatment for exhausted balances", () => {
    handleNotificationEvent({
      data: {
        notificationId: "workflow-alert-critical",
        type: "workflow_alert",
        title: "OpenRouter credits exhausted",
        body: "Inference is blocked until the account is topped up.",
        severity: "critical",
      },
    } as ChatSocketEvent)

    expect(toast.error).toHaveBeenCalledWith(
      "OpenRouter credits exhausted",
      expect.objectContaining({
        description: "Inference is blocked until the account is topped up.",
        duration: 15_000,
      })
    )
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
    handleNotificationEvent({
      ...turnCompleted("turn-other-envelope-graph", "session-a"),
      graphID: "company-graph",
    })
    expect(stored("turn-other-envelope-graph")?.kgId).toBe("company-graph")
    expect(stored("turn-other-envelope-graph")?.read).toBe(false)
    expect(notificationsApi.markNotificationRead).not.toHaveBeenCalled()
  })

  it("does not surface a completion for the chat the user is watching", () => {
    setVisibleNotificationThread("", "session-a")
    handleNotificationEvent(
      turnCompleted("turn-active", "session-a"),
      "session-a"
    )

    expect(toast).not.toHaveBeenCalled()
    expect(activityIslandNotifications()).toHaveLength(0)
    // Kept in the inbox for history, but already read.
    expect(stored("turn-active")?.read).toBe(true)
    // The server counted it unread when it wrote the row, so tell it.
    expect(notificationsApi.markNotificationRead).toHaveBeenCalledWith(
      "turn-active"
    )
  })

  it("still notifies when the completion belongs to another chat", () => {
    setVisibleNotificationThread("", "session-a")
    handleNotificationEvent(
      turnCompleted("turn-other", "session-b"),
      "session-a"
    )

    // V2 owns completion badges; the legacy Files badge must stay unchanged.
    expect(stored("turn-other")?.read).toBe(false)
    expect(notificationsApi.markNotificationRead).not.toHaveBeenCalled()
  })

  it("still notifies for the active chat when the tab is hidden", () => {
    setVisibleNotificationThread("", "session-a")
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")
    try {
      handleNotificationEvent(
        turnCompleted("turn-hidden", "session-a"),
        "session-a"
      )
    } finally {
      visibility.mockRestore()
    }

    // V2 owns completion badges; the legacy Files badge must stay unchanged.
    expect(stored("turn-hidden")?.read).toBe(false)
  })

  it("notifies when no active session is known", () => {
    handleNotificationEvent(turnCompleted("turn-no-session", "session-a"))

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

    // V2 owns completion badges; the legacy Files badge must stay unchanged.
    expect(stored("file-active")?.read).toBe(false)
    expect(activityIslandNotifications()).toHaveLength(1)
  })
})
