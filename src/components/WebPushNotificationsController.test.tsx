import { render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  nativeNotificationPermission,
  refreshNativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/lib/nativeNotificationPermission"
import {
  captureWebPushLaunchTap,
  WEB_PUSH_CLICK_MESSAGE,
  WEB_PUSH_CLICK_PARAM,
  WEB_PUSH_PROBE_MESSAGE,
} from "@/lib/webPush"
import WebPushNotificationsController, {
  WebPushLaunchTap,
} from "./WebPushNotificationsController"

const [uid, setUID] = createSignal("qa")
const mocks = vi.hoisted(() => ({
  supported: true,
  getToken: vi.fn(),
  deleteToken: vi.fn(),
  registerDevice: vi.fn(),
  handleTap: vi.fn(),
  openById: vi.fn(),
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
  useNotificationTapRouter: () => ({
    handleNotificationTap: mocks.handleTap,
    openNotificationById: mocks.openById,
  }),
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
  flush()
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

// Sends the worker's probe and resolves with the page's answer.
const probe = () =>
  new Promise<unknown>((resolve) => {
    const channel = new MessageChannel()
    channel.port1.onmessage = (event) => {
      channel.port1.close()
      resolve(event.data)
    }
    serviceWorker.dispatchEvent(
      new MessageEvent("message", {
        data: { type: WEB_PUSH_PROBE_MESSAGE },
        ports: [channel.port2],
      })
    )
  })

describe("installed web app push", () => {
  it("registers the FCM web token as a web device once signed in and allowed", async () => {
    mount()
    await waitFor(() =>
      expect(mocks.registerDevice).toHaveBeenCalledWith("device-1", {
        token: "web-token",
        platform: "web",
        appVersion: "9.9.9",
        mutedCategories: [],
      })
    )
    flush()
    expect(mocks.registerDevice).toHaveBeenCalledTimes(1)
  })

  it("waits for permission, then registers after the user allows it", async () => {
    browserPermission = "default"
    await refreshNativeNotificationPermission()
    mount()
    await Promise.resolve()
    flush()
    expect(nativeNotificationPermission()).toBe("prompt")
    flush()
    expect(mocks.getToken).not.toHaveBeenCalled()

    flush()
    expect(await requestNativeNotificationPermission()).toBe("granted")
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(1))
  })

  it("never registers a browser tab, but still routes taps in it", async () => {
    mocks.supported = false
    await refreshNativeNotificationPermission()
    flush()
    expect(nativeNotificationPermission()).toBe("unavailable")
    const tap = { id: "n-3", title: "Ada", body: "Shared", data: { a: "b" } }
    window.history.replaceState(null, "", `/?${WEB_PUSH_CLICK_PARAM}=${tap.id}`)
    // The worker may open a browser tab with the notification's id in the URL.
    captureWebPushLaunchTap()
    flush()
    expect(window.location.search).toBe("")
    mount()
    render(() => <WebPushLaunchTap />)
    await waitFor(() => expect(mocks.openById).toHaveBeenCalledWith("n-3"))

    const reply = await probe()
    flush()
    expect(reply).toEqual({ installed: false })
    serviceWorker.dispatchEvent(
      new MessageEvent("message", {
        data: { type: WEB_PUSH_CLICK_MESSAGE, tap },
      })
    )
    flush()
    expect(mocks.handleTap).toHaveBeenCalledTimes(1)
    flush()
    expect(mocks.handleTap).toHaveBeenCalledWith(tap)
    flush()
    expect(mocks.getToken).not.toHaveBeenCalled()
    flush()
    expect(mocks.deleteToken).not.toHaveBeenCalled()
    flush()
    expect(mocks.registerDevice).not.toHaveBeenCalled()
  })

  it("tells the worker it is the installed app when asked", async () => {
    mount()
    flush()
    expect(await probe()).toEqual({ installed: true })
  })

  it("keeps the token when auth restores on launch", async () => {
    // Every launch starts signed out until Firebase Auth restores the user.
    setUID("")
    flush()
    mount()
    await Promise.resolve()
    setUID("qa")
    flush()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(1))
    flush()
    expect(mocks.deleteToken).not.toHaveBeenCalled()
  })

  it("drops the previous account's token before registering the next one", async () => {
    mount()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(1))
    flush()
    expect(mocks.deleteToken).not.toHaveBeenCalled()

    mocks.getToken.mockResolvedValue("second-token")
    setUID("other")
    flush()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(2))
    flush()
    expect(mocks.deleteToken).toHaveBeenCalledTimes(1)
    flush()
    expect(mocks.registerDevice).toHaveBeenLastCalledWith(
      "device-1",
      expect.objectContaining({ token: "second-token", platform: "web" })
    )

    setUID("")
    flush()
    await waitFor(() => expect(mocks.deleteToken).toHaveBeenCalledTimes(2))
    flush()
    expect(mocks.registerDevice).toHaveBeenCalledTimes(2)
  })

  it("retries a failed registration when the app comes back online or into view", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.getToken.mockRejectedValueOnce(new Error("offline"))
    mount()
    await waitFor(() => expect(warn).toHaveBeenCalled())
    flush()
    expect(mocks.registerDevice).not.toHaveBeenCalled()

    // Same account and an unchanged grant: only the recovery path can retry.
    window.dispatchEvent(new Event("online"))
    flush()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(1))

    // Registered now, so neither signal registers again.
    window.dispatchEvent(new Event("online"))
    flush()
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
    document.dispatchEvent(new Event("visibilitychange"))
    await new Promise((resolve) => setTimeout(resolve, 0))
    flush()
    expect(mocks.getToken).toHaveBeenCalledTimes(2)
    flush()
    expect(mocks.registerDevice).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it("retries a failed registration when the app returns to the foreground", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.registerDevice.mockRejectedValueOnce(new Error("503"))
    mount()
    await waitFor(() => expect(warn).toHaveBeenCalled())
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
    document.dispatchEvent(new Event("visibilitychange"))
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(2))
    warn.mockRestore()
  })

  it("retries a failed registration on its own a bounded number of times", async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.registerDevice.mockRejectedValue(new Error("503"))
    try {
      mount()
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(mocks.registerDevice).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(5_000)
      flush()
      expect(mocks.registerDevice).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(30_000)
      flush()
      expect(mocks.registerDevice).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(120_000)
      flush()
      expect(mocks.registerDevice).toHaveBeenCalledTimes(4)
      await vi.advanceTimersByTimeAsync(60 * 60_000)
      flush()
      expect(mocks.registerDevice).toHaveBeenCalledTimes(4)
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  })

  it("waits for the previous account's token deletion before registering the next", async () => {
    mount()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(1))

    // Firebase keeps handing out the old token until deletion finishes.
    let finishDeletion = () => {}
    let deleted = false
    mocks.deleteToken.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishDeletion = () => {
            deleted = true
            resolve()
          }
        })
    )
    mocks.getToken.mockImplementation(async () =>
      deleted ? "fresh-token" : "web-token"
    )

    setUID("")
    flush()
    setUID("other")
    flush()
    await new Promise((resolve) => setTimeout(resolve, 0))
    flush()
    expect(mocks.deleteToken).toHaveBeenCalledTimes(1)
    flush()
    expect(mocks.registerDevice).toHaveBeenCalledTimes(1)

    finishDeletion()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(2))
    flush()
    expect(mocks.registerDevice).toHaveBeenLastCalledWith(
      "device-1",
      expect.objectContaining({ token: "fresh-token", platform: "web" })
    )
  })

  it("lets the previous account's in-flight device request land before the next registers", async () => {
    let finishRequest = () => {}
    mocks.registerDevice.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finishRequest = resolve))
    )
    mount()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(1))

    // Switch accounts while the first account's request is still on the wire.
    mocks.getToken.mockResolvedValue("fresh-token")
    setUID("")
    flush()
    setUID("other")
    flush()
    await new Promise((resolve) => setTimeout(resolve, 0))
    flush()
    expect(mocks.deleteToken).not.toHaveBeenCalled()
    flush()
    expect(mocks.registerDevice).toHaveBeenCalledTimes(1)

    finishRequest()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(2))
    flush()
    expect(mocks.deleteToken).toHaveBeenCalledTimes(1)
    flush()
    expect(mocks.registerDevice).toHaveBeenLastCalledWith(
      "device-1",
      expect.objectContaining({ token: "fresh-token", platform: "web" })
    )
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
    flush()
    expect(mocks.handleTap).toHaveBeenCalledTimes(1)
    flush()
    expect(mocks.handleTap).toHaveBeenCalledWith(tap)
  })

  it("routes the tap that opened the app and removes it from the URL", async () => {
    window.history.replaceState(
      null,
      "",
      `/?keep=1&${WEB_PUSH_CLICK_PARAM}=n-2`
    )
    // Startup takes the tap out of the URL before anything renders.
    captureWebPushLaunchTap()
    flush()
    expect(window.location.search).toBe("?keep=1")
    // The controller sits outside the router, where routing would be undone
    // by the shell's startup path hydration; the launch tap waits for it.
    mount()
    await Promise.resolve()
    flush()
    expect(mocks.openById).not.toHaveBeenCalled()
    render(() => <WebPushLaunchTap />)
    await waitFor(() => expect(mocks.openById).toHaveBeenCalledWith("n-2"))
    // Handed out once: a later mount of the signed-in shell does not replay it.
    render(() => <WebPushLaunchTap />)
    await Promise.resolve()
    flush()
    expect(mocks.openById).toHaveBeenCalledTimes(1)
    expect(mocks.handleTap).not.toHaveBeenCalled()
  })
})
