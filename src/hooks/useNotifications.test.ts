import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import { fileNotifications, handleNotificationEvent } from "./useNotifications"

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn() })
)

vi.mock("sonner-solid", () => ({ toast }))

const notificationsApi = vi.hoisted(() => ({ markNotificationRead: vi.fn() }))

vi.mock("@/api/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/notifications")>()),
  markNotificationRead: notificationsApi.markNotificationRead,
}))

const queryClientMock = vi.hoisted(() => ({
  setQueriesData: vi.fn(),
  invalidateQueries: vi.fn(),
}))

vi.mock("@/lib/queryClient", () => ({ queryClient: queryClientMock }))

beforeEach(() => {
  vi.clearAllMocks()
  notificationsApi.markNotificationRead.mockResolvedValue({})
})

/** The badge only moves through `setQueriesData` — see `bumpUnreadCount`. */
function unreadBumped() {
  return queryClientMock.setQueriesData.mock.calls.some(([, updater]) => {
    if (typeof updater !== "function") return false
    return (
      (updater as (old: { count: number }) => { count: number })({
        count: 0,
      }).count > 0
    )
  })
}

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
  it("does not surface a completion for the chat the user is watching", () => {
    handleNotificationEvent(
      turnCompleted("turn-active", "session-a"),
      "session-a"
    )

    expect(toast).not.toHaveBeenCalled()
    expect(unreadBumped()).toBe(false)
    // Kept in the inbox for history, but already read.
    expect(stored("turn-active")?.read).toBe(true)
    // The server counted it unread when it wrote the row, so tell it.
    expect(notificationsApi.markNotificationRead).toHaveBeenCalledWith(
      "turn-active"
    )
  })

  it("still notifies when the completion belongs to another chat", () => {
    handleNotificationEvent(
      turnCompleted("turn-other", "session-b"),
      "session-a"
    )

    expect(unreadBumped()).toBe(true)
    expect(stored("turn-other")?.read).toBe(false)
    expect(notificationsApi.markNotificationRead).not.toHaveBeenCalled()
  })

  it("still notifies for the active chat when the tab is hidden", () => {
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

    expect(unreadBumped()).toBe(true)
    expect(stored("turn-hidden")?.read).toBe(false)
  })

  it("notifies when no active session is known", () => {
    handleNotificationEvent(turnCompleted("turn-no-session", "session-a"))

    expect(unreadBumped()).toBe(true)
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

    expect(unreadBumped()).toBe(true)
    expect(stored("file-active")?.read).toBe(false)
    expect(toast).toHaveBeenCalledTimes(1)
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
    expect(toast.warning).toHaveBeenCalledWith("OpenRouter balance low", {
      description: "$23.50 remains. Top up OpenRouter.",
      duration: 15_000,
    })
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

    expect(toast.error).toHaveBeenCalledWith("OpenRouter credits exhausted", {
      description: "Inference is blocked until the account is topped up.",
      duration: 15_000,
    })
  })
})
