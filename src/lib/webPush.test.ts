import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  captureWebPushLaunchTap,
  deleteWebPushToken,
  getWebPushToken,
  isWebPushSupported,
  takeWebPushLaunchSurface,
  takeWebPushLaunchTap,
  WEB_PUSH_CLICK_PARAM,
} from "./webPush"

const platform = vi.hoisted(() => ({ native: false, pwa: true }))
const firebase = vi.hoisted(() => ({
  calls: [] as string[],
  getToken: vi.fn(),
  deleteToken: vi.fn(),
}))
vi.mock("firebase/messaging", () => ({
  isSupported: async () => true,
  getMessaging: () => "messaging",
  getToken: firebase.getToken,
  deleteToken: firebase.deleteToken,
}))
vi.mock("@/lib/firebase", () => ({ getActiveAuth: () => ({ app: "app" }) }))
vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => platform.native,
  getPlatformInfo: () => ({ isPWA: platform.pwa }),
}))

beforeEach(() => {
  platform.native = false
  platform.pwa = true
  vi.stubGlobal("Notification", { permission: "default" })
  vi.stubGlobal("PushManager", function PushManager() {})
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: new EventTarget(),
  })
})

afterEach(() => vi.unstubAllGlobals())

describe("isWebPushSupported", () => {
  it("is on for an installed web app with push support", () => {
    expect(isWebPushSupported()).toBe(true)
  })

  it("stays off in a browser tab so an installed copy is the only one alerted", () => {
    platform.pwa = false
    expect(isWebPushSupported()).toBe(false)
  })

  it("leaves the native apps to Capacitor", () => {
    platform.native = true
    expect(isWebPushSupported()).toBe(false)
  })

  it("is off where the browser has no Push API", () => {
    vi.stubGlobal("PushManager", undefined)
    // `in` checks presence, so remove the property entirely.
    delete (window as { PushManager?: unknown }).PushManager
    expect(isWebPushSupported()).toBe(false)
  })
})

describe("deleteWebPushToken", () => {
  const registration = (subscribed: boolean) => ({
    pushManager: { getSubscription: async () => (subscribed ? {} : null) },
  })

  beforeEach(() => {
    firebase.calls.length = 0
    firebase.getToken.mockReset().mockImplementation(async () => {
      firebase.calls.push("getToken")
      return "token"
    })
    firebase.deleteToken.mockReset().mockImplementation(async () => {
      firebase.calls.push("deleteToken")
      return true
    })
  })

  it("hands Firebase this app's worker before deleting", async () => {
    const reg = registration(true)
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { ready: Promise.resolve(reg) },
    })
    await deleteWebPushToken()
    // Without the worker, Firebase registers /firebase-messaging-sw.js.
    expect(firebase.getToken).toHaveBeenCalledWith("messaging", {
      vapidKey: undefined,
      serviceWorkerRegistration: reg,
    })
    expect(firebase.calls).toEqual(["getToken", "deleteToken"])
  })

  it("does nothing when this install never subscribed", async () => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { ready: Promise.resolve(registration(false)) },
    })
    await deleteWebPushToken()
    expect(firebase.getToken).not.toHaveBeenCalled()
    expect(firebase.deleteToken).not.toHaveBeenCalled()
  })
})

describe("getWebPushToken", () => {
  it("fails instead of hanging when no service worker ever activates", async () => {
    vi.useFakeTimers()
    try {
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: { ready: new Promise(() => {}) },
      })
      const token = getWebPushToken()
      const settled = expect(token).rejects.toThrow("never became ready")
      await vi.advanceTimersByTimeAsync(10_000)
      await settled
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("captureWebPushLaunchTap", () => {
  afterEach(() => {
    takeWebPushLaunchTap()
    takeWebPushLaunchSurface()
    window.history.replaceState(null, "", "/")
  })

  const launch = (value: string) =>
    window.history.replaceState(
      null,
      "",
      `/?keep=1&${WEB_PUSH_CLICK_PARAM}=${encodeURIComponent(value)}`
    )

  it("takes the tap out of the URL and hands it out once", () => {
    const tap = { id: "n-1", title: "Ada", body: "Shared", data: { a: "b" } }
    launch(JSON.stringify(tap))
    captureWebPushLaunchTap()
    // The notification text never lingers in the address bar.
    expect(window.location.search).toBe("?keep=1")
    expect(takeWebPushLaunchTap()).toEqual(tap)
    expect(takeWebPushLaunchTap()).toBeNull()
    expect(takeWebPushLaunchSurface()).toBe(true)
    expect(takeWebPushLaunchSurface()).toBe(false)
  })

  it("drops a tap it cannot read, leaving the launch screen alone", () => {
    launch("{not json")
    captureWebPushLaunchTap()
    expect(window.location.search).toBe("?keep=1")
    expect(takeWebPushLaunchTap()).toBeNull()
    expect(takeWebPushLaunchSurface()).toBe(false)
  })

  it("does nothing for an ordinary launch", () => {
    window.history.replaceState(null, "", "/?keep=1")
    captureWebPushLaunchTap()
    expect(window.location.search).toBe("?keep=1")
    expect(takeWebPushLaunchTap()).toBeNull()
    expect(takeWebPushLaunchSurface()).toBe(false)
  })
})
