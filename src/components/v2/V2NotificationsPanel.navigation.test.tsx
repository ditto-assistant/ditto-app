/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  resetV2NotificationsForTest,
  upsertV2Notification,
} from "@/components/v2/v2Notifications"
import { V2NotificationList } from "./V2NotificationsPanel"

const mocks = vi.hoisted(() => ({
  requestAgentTask: vi.fn(),
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: mocks.requestAgentTask,
}))

describe("V2 notification navigation", () => {
  afterEach(() => {
    resetV2NotificationsForTest()
    vi.clearAllMocks()
  })

  it("opens the exact task in-app instead of relying on browser history", async () => {
    const taskTarget = {
      jobId: "sim-job-001",
      userId: "sim-user-001",
      kgID: "",
    }
    upsertV2Notification({
      id: "srv:sim-notif-1",
      kind: "agent_job",
      title: "Refactor the parser",
      body: "Your task finished.",
      timestamp: Date.now(),
      taskTarget,
      href: "/agents?job=sim-job-001",
    })
    render(() => <V2NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /Refactor the parser/ })
    )

    expect(mocks.requestAgentTask).toHaveBeenCalledWith(taskTarget)
  })
})
