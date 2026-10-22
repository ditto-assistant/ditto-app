vi.unmock("@/lib/toast")
import { afterEach, expect, it, vi } from "vitest"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  localStorage.clear()
})

it("boots and publishes scoped receipts when randomUUID is unavailable", async () => {
  const webCrypto = globalThis.crypto
  vi.stubGlobal("crypto", {
    getRandomValues: webCrypto.getRandomValues.bind(webCrypto),
  })
  expect(globalThis.crypto.randomUUID).toBeUndefined()
  vi.resetModules()
  const { toast, toastNotificationId } = await import("./toast")
  const notifications = await import("@/components/v2/v2Notifications")
  try {
    notifications.setV2NotificationScope("compat-user")
    const first = toast.info("First receipt")
    const second = toast.info("Second receipt")
    expect(second).not.toBe(first)
    expect(
      notifications.getV2Notification(toastNotificationId(first))?.title
    ).toBe("First receipt")
    expect(
      notifications.getV2Notification(toastNotificationId(second))?.title
    ).toBe("Second receipt")
  } finally {
    notifications.resetV2NotificationsForTest()
  }
})
