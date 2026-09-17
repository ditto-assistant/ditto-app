import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  activityIslandNotifications,
  resetActivityIslandNotificationsForTests,
} from "@/lib/activityIslandNotifications"
import {
  resetForegroundNotificationsForTest,
  setNativeNotificationAppActive,
} from "@/lib/foregroundNotifications"
import { handleNotificationEvent } from "./useNotifications"

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    error: vi.fn(),
    warning: vi.fn(),
  })
)

vi.mock("sonner-solid", () => ({ toast }))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => true,
  isNativeIOSPlatform: () => true,
}))

vi.mock("@/lib/queryClient", () => ({
  queryClient: {
    invalidateQueries: vi.fn(),
    setQueriesData: vi.fn(),
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  resetActivityIslandNotificationsForTests()
  resetForegroundNotificationsForTest()
  setNativeNotificationAppActive(true)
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
