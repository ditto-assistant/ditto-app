import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  activityIslandNotifications,
  resetActivityIslandNotificationsForTests,
} from "@/lib/activityIslandNotifications"
import { handleNotificationEvent } from "./useNotifications"

vi.mock("sonner-solid", () => ({ toast: vi.fn() }))

vi.mock("@/lib/platform", () => ({
  isNativeIOSPlatform: () => true,
}))

vi.mock("@/lib/queryClient", () => ({
  queryClient: {
    invalidateQueries: vi.fn(),
    setQueriesData: vi.fn(),
  },
}))

describe("friend request notifications", () => {
  beforeEach(() => {
    resetActivityIslandNotificationsForTests()
  })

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
