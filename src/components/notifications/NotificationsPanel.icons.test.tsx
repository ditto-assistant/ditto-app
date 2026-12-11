import { AlertTriangle, Check, CircleAlert } from "lucide-solid"
import { describe, expect, it, vi } from "vitest"
import type { Notification } from "@/components/notifications/notificationList"
import { kindIcon } from "./NotificationsPanel"

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: vi.fn(),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAgentTasks: vi.fn(),
  requestFileSuggestionReview: vi.fn(),
  requestThread: vi.fn(),
}))

const entry = (overrides: Partial<Notification>): Notification => ({
  id: "n",
  kind: "system",
  title: "Title",
  body: "Body",
  timestamp: 0,
  ...overrides,
})

describe("notification kind icons", () => {
  it("marks an unanswered Gen UI card as waiting, not finished", () => {
    const icon = kindIcon(
      entry({
        kind: "gen_ui",
        title: "Tell us what you enjoy",
        body: "Needs you",
      })
    )
    expect(icon).toBe(CircleAlert)
    expect(icon).not.toBe(Check)
    expect(icon).not.toBe(AlertTriangle)
  })

  it("keeps the finished check for successful updates", () => {
    expect(
      kindIcon(
        entry({
          feedback: {
            status: "success",
            retention: "history",
            duration: 0,
            dismissible: true,
          },
        })
      )
    ).toBe(Check)
  })
})
