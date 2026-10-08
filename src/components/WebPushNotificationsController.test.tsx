import { render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  nativeNotificationPermission,
  refreshNativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/lib/nativeNotificationPermission"
import { WEB_PUSH_CLICK_MESSAGE, WEB_PUSH_CLICK_PARAM } from "@/lib/webPush"
import WebPushNotificationsController from "./WebPushNotificationsController"

const [uid, setUID] = createSignal("qa")
const mocks = vi.hoisted(() => ({
  supported: true,
  getToken: vi.fn(),
  deleteToken: vi.fn(),
  registerDevice: vi.fn(),
  handleTap: vi.fn(),
}))

vi.mock("@/lib/webPush", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/webPush")>()),
  isWebPushSupported: () => mocks.supported,
  getWebPushToken: mocks.getToken,
  deleteWebPushToken: mocks.deleteToken,
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => false }))
vi.mock("@/api/nativeNotifications", () => ({
  registerNativeNotificationDevice: mocks.registerDevice,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (uid() ? { uid: uid() } : null) }),
}))
vi.mock("@/hooks/useNotificationInbox", () => ({
  refreshNotificationInbox: vi.fn(),
}))
vi.mock("@/hooks/useNotificationTapRouter", () => ({
  useNotificationTapRouter: () => ({ handleNotificationTap: mocks.handleTap }),
}))
vi.mock("@/lib/deviceId", () => ({
  APP_VERSION: "9.9.9",
  getDeviceID: () => "device-1",
}))

const serviceWorker = new EventTarget()
let browserPermission: NotificationPermission = "granted"

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.supported = true
  mocks.getToken.mockResolvedValue("web-token")
  mocks.deleteToken.mockResolvedValue(undefined)
  mocks.registerDevice.mockResolvedValue(undefined)
  setUID("qa")
  browserPermission = "granted"
  vi.stubGlobal("Notification", {
    get permission() {
      return browserPermission
    },
    requestPermission: vi.fn(async () => {
      browserPermission = "granted"
      return browserPermission
    }),
  })
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: serviceWorker,
  })
  await refreshNativeNotificationPermission()
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, "", "/")
})

const mount = () => render(() => <WebPushNotificationsController />)

describe("installed web app push", () => {
  it("registers the FCM web token as a web device once signed in and allowed", async () => {
    mount()
    await waitFor(() =>
      expect(mocks.registerDevice).toHaveBeenCalledWith("device-1", {
        token: "web-token",
        platform: "web",
        appVersion: "9.9.9",
      })
    )
    expect(mocks.registerDevice).toHaveBeenCalledTimes(1)
  })

  it("waits for permission, then registers after the user allows it", async () => {
    browserPermission = "default"
    await refreshNativeNotificationPermission()
    mount()
    await Promise.resolve()
    expect(nativeNotificationPermission()).toBe("prompt")
    expect(mocks.getToken).not.toHaveBeenCalled()

    expect(await requestNativeNotificationPermission()).toBe("granted")
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(1))
  })

  it("does nothing outside an installed app that supports push", async () => {
    mocks.supported = false
    await refreshNativeNotificationPermission()
    expect(nativeNotificationPermission()).toBe("unavailable")
    mount()
    await Promise.resolve()
    expect(mocks.getToken).not.toHaveBeenCalled()
  })

  it("drops the previous account's token before registering the next one", async () => {
    mount()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(1))
    expect(mocks.deleteToken).not.toHaveBeenCalled()

    mocks.getToken.mockResolvedValue("second-token")
    setUID("other")
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(2))
    expect(mocks.deleteToken).toHaveBeenCalledTimes(1)
    expect(mocks.registerDevice).toHaveBeenLastCalledWith(
      "device-1",
      expect.objectContaining({ token: "second-token", platform: "web" })
    )

    setUID("")
    await waitFor(() => expect(mocks.deleteToken).toHaveBeenCalledTimes(2))
    expect(mocks.registerDevice).toHaveBeenCalledTimes(2)
  })

  it("routes an alert tapped while a window is open", async () => {
    mount()
    const tap = {
      id: "n-1",
      title: "Task failed",
      body: "Needs attention",
      data: { notificationId: "n-1", href: "/tasks?job=job-1" },
    }
    serviceWorker.dispatchEvent(
      new MessageEvent("message", {
        data: { type: WEB_PUSH_CLICK_MESSAGE, tap },
      })
    )
    serviceWorker.dispatchEvent(
      new MessageEvent("message", { data: { type: "other" } })
    )
    expect(mocks.handleTap).toHaveBeenCalledTimes(1)
    expect(mocks.handleTap).toHaveBeenCalledWith(tap)
  })

  it("routes the tap that opened the app and removes it from the URL", async () => {
    const tap = { id: "n-2", title: "Ada", body: "Shared", data: { a: "b" } }
    window.history.replaceState(
      null,
      "",
      `/?keep=1&${WEB_PUSH_CLICK_PARAM}=${encodeURIComponent(JSON.stringify(tap))}`
    )
    mount()
    await waitFor(() => expect(mocks.handleTap).toHaveBeenCalledWith(tap))
    expect(window.location.search).toBe("?keep=1")
  })
})
