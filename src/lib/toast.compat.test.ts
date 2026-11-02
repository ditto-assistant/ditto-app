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
  const notifications =
    await import("@/components/notifications/notificationList")
  try {
    notifications.setNotificationScope("compat-user")
    const first = toast.info("First receipt")
    const second = toast.info("Second receipt")
    expect(second).not.toBe(first)
    expect(
      notifications.getNotification(toastNotificationId(first))?.title
    ).toBe("First receipt")
    expect(
      notifications.getNotification(toastNotificationId(second))?.title
    ).toBe("Second receipt")
  } finally {
    notifications.resetNotificationsForTest()
  }
})
