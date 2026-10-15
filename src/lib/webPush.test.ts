import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { deleteWebPushToken, isWebPushSupported } from "./webPush"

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
