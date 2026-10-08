import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isWebPushSupported } from "./webPush"

const platform = vi.hoisted(() => ({ native: false, pwa: true }))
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
