import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import { handleNotificationEvent } from "./useNotifications"

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  warning: vi.fn(),
}))

vi.mock("sonner-solid", () => ({ toast }))

beforeEach(() => {
  vi.clearAllMocks()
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
