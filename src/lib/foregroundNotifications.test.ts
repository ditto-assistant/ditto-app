import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  native: true,
  ios: false,
  toast: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  island: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.native,
  isNativeIOSPlatform: () => mocks.ios,
}))

vi.mock("@/lib/activityIslandNotifications", () => ({
  enqueueActivityIslandNotification: mocks.island,
  liquidActivityIslandAlertsEnabled: () => false,
}))

vi.mock("sonner-solid", () => ({
  toast: Object.assign(mocks.toast, {
    warning: mocks.warning,
    error: mocks.error,
  }),
}))

import {
  presentForegroundNotification,
  resetForegroundNotificationsForTest,
  setNativeNotificationAppActive,
} from "./foregroundNotifications"

describe("foreground native notification policy", () => {
  beforeEach(() => {
    resetForegroundNotificationsForTest()
    mocks.native = true
    mocks.ios = false
    vi.clearAllMocks()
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
    expect(mocks.toast).toHaveBeenCalledTimes(1)
  })

  it("does not render an in-app alert while the native app is backgrounded", () => {
    setNativeNotificationAppActive(false)
    expect(
      presentForegroundNotification({
        id: "n-background",
        kind: "agent_job_completed",
        title: "Task finished",
        body: "Ready when you are.",
      })
    ).toBe(false)
    expect(mocks.toast).not.toHaveBeenCalled()

    setNativeNotificationAppActive(true)
    expect(
      presentForegroundNotification({
        id: "n-background",
        kind: "agent_job_completed",
        title: "Task finished",
        body: "Ready when you are.",
      })
    ).toBe(false)
    expect(mocks.toast).not.toHaveBeenCalled()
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
    expect(mocks.toast).toHaveBeenCalledTimes(1)
  })
})
