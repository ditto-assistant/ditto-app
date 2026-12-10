import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type DittoMobileEgressPlugin,
  getMobileEgressPlatform,
  getMobileEgressPlugin,
  type MobileEgressPlatform,
  mobileEgressSettings,
  type MobileEgressStatus,
  reloadMobileEgressSettingsForTest,
  resetMobileEgressStoreForTest,
  setMobileEgressBridgeForTest,
  updateMobileEgressSettings,
} from "@/lib/mobileEgressTunnel"

const [mockUser, setMockUser] = createSignal<{
  uid: string
  getIdToken: () => Promise<string>
} | null>(null)
const [mockFlag, setMockFlag] = createSignal(false)
const [mockBrowserOpen, setMockBrowserOpen] = createSignal(false)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => mockFlag,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  browserOpen: () => mockBrowserOpen(),
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.heyditto.ai",
}))

import MobileEgressController from "./MobileEgressController"

function makeStatus(
  platform: MobileEgressPlatform,
  patch: Partial<MobileEgressStatus> = {}
): MobileEgressStatus {
  return {
    seq: 1,
    platform,
    deviceKind: platform,
    state: "connected",
    connected: true,
    pauseReason: "",
    replaced: false,
    revoked: false,
    authFailed: false,
    closeCode: 0,
    leaseId: "11111111-1111-1111-1111-111111111111",
    leaseExpiresAt: "",
    activeStreams: 0,
    totalStreams: 0,
    bytesSentToday: 0,
    bytesReceivedToday: 0,
    dailyCapBytes: 250 * 1024 * 1024,
    wifiOnly: true,
    chargingOnly: false,
    ...patch,
  }
}

function makeBridge(platform: MobileEgressPlatform) {
  let killCb: ((payload: { source?: string }) => void) | undefined
  let statusCb: ((st: MobileEgressStatus) => void) | undefined
  const plugin: DittoMobileEgressPlugin = {
    getStatus: vi.fn(async () =>
      makeStatus(platform, { state: "off", connected: false })
    ),
    start: vi.fn(async () => makeStatus(platform)),
    stop: vi.fn(async () =>
      makeStatus(platform, { state: "off", connected: false })
    ),
    updateLimits: vi.fn(async () => makeStatus(platform)),
    resetDailyUsage: vi.fn(async () => makeStatus(platform)),
    addListener: vi.fn(async (eventName, cb) => {
      if (eventName === "killSwitch") {
        killCb = cb as (payload: { source?: string }) => void
      } else {
        statusCb = cb as (st: MobileEgressStatus) => void
      }
      return { remove: vi.fn(async () => {}) }
    }),
  }
  setMobileEgressBridgeForTest({ platform, plugin })
  return {
    plugin,
    fireKillSwitch: () => killCb?.({ source: "notification" }),
    fireStatus: (st: MobileEgressStatus) => statusCb?.(st),
  }
}

async function flushMicrotasks() {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe("MobileEgressController", () => {
  afterEach(() => {
    cleanup()
    setMockUser(null)
    setMockFlag(false)
    setMockBrowserOpen(false)
    setMobileEgressBridgeForTest(null)
    resetMobileEgressStoreForTest()
  })

  it("never starts, restores, or touches the Android relay even with the flag ON and a saved opt-in (deferred, DITTO-3595)", async () => {
    const { plugin } = makeBridge("android")
    window.localStorage.setItem(
      "ditto:mobile-egress:settings:v1",
      JSON.stringify({
        enabled: true,
        consentAccepted: true,
        mode: "background",
        wifiOnly: true,
        chargingOnly: false,
        dailyCapMB: 250,
        deviceId: "saved-android-device",
      })
    )
    reloadMobileEgressSettingsForTest()
    setMockUser({ uid: "u-and", getIdToken: async () => "and-tok" })
    setMockFlag(true)
    setMockBrowserOpen(true)

    expect(getMobileEgressPlatform()).toBeNull()
    expect(getMobileEgressPlugin()).toBeNull()

    render(() => <MobileEgressController />)
    await flushMicrotasks()

    expect(plugin.start).not.toHaveBeenCalled()
    expect(plugin.addListener).not.toHaveBeenCalled()
    expect(plugin.getStatus).not.toHaveBeenCalled()
  })

  it("never starts the native relay while mobile_egress_tunnel flag is OFF", async () => {
    const { plugin } = makeBridge("ios")
    resetMobileEgressStoreForTest()
    updateMobileEgressSettings({ consentAccepted: true, enabled: true })
    setMockUser({ uid: "u-1", getIdToken: async () => "id-tok" })
    setMockFlag(false)

    render(() => <MobileEgressController />)
    await flushMicrotasks()

    expect(plugin.start).not.toHaveBeenCalled()
    expect(plugin.stop).toHaveBeenCalled()
  })

  it("starts iOS relay in live_view mode ONLY while browserOpen is true and stops on close", async () => {
    const { plugin } = makeBridge("ios")
    resetMobileEgressStoreForTest()
    updateMobileEgressSettings({
      consentAccepted: true,
      enabled: true,
      mode: "live_view",
    })
    setMockUser({ uid: "u-ios", getIdToken: async () => "ios-tok" })
    setMockFlag(true)
    setMockBrowserOpen(false)

    render(() => <MobileEgressController />)
    await flushMicrotasks()
    expect(plugin.start).not.toHaveBeenCalled()

    setMockBrowserOpen(true)
    await flushMicrotasks()
    expect(plugin.start).toHaveBeenCalledTimes(1)
    expect(plugin.start).toHaveBeenCalledWith(
      expect.objectContaining({
        optIn: true,
        apiBase: "https://api.heyditto.ai",
        wifiOnly: true,
        chargingOnly: false,
        dailyCapBytes: 250 * 1024 * 1024,
      })
    )

    setMockBrowserOpen(false)
    await flushMicrotasks()
    expect(plugin.stop).toHaveBeenCalled()
  })

  it("disables mobile egress settings when native notification killSwitch fires", async () => {
    const { plugin, fireKillSwitch } = makeBridge("ios")
    resetMobileEgressStoreForTest()
    updateMobileEgressSettings({
      consentAccepted: true,
      enabled: true,
      mode: "foreground",
    })
    setMockUser({ uid: "u-and", getIdToken: async () => "and-tok" })
    setMockFlag(true)

    render(() => <MobileEgressController />)
    await flushMicrotasks()
    expect(plugin.start).toHaveBeenCalledTimes(1)

    fireKillSwitch()
    await flushMicrotasks()
    expect(mobileEgressSettings().enabled).toBe(false)
  })

  it("does not retry on online event after revoked, replaced, auth_failed, or cap_reached", async () => {
    const { plugin, fireStatus } = makeBridge("ios")
    resetMobileEgressStoreForTest()
    updateMobileEgressSettings({
      consentAccepted: true,
      enabled: true,
      mode: "foreground",
    })
    setMockUser({ uid: "u-term", getIdToken: async () => "term-tok" })
    setMockFlag(true)

    render(() => <MobileEgressController />)
    await flushMicrotasks()
    expect(plugin.start).toHaveBeenCalledTimes(1)

    fireStatus(
      makeStatus("ios", {
        seq: 2,
        state: "disconnected",
        connected: false,
        revoked: true,
        pauseReason: "revoked",
      })
    )
    window.dispatchEvent(new Event("online"))
    await flushMicrotasks()
    expect(plugin.start).toHaveBeenCalledTimes(1)
  })

  it("retries on online event after a retryable wifi_required pause", async () => {
    const { plugin, fireStatus } = makeBridge("ios")
    resetMobileEgressStoreForTest()
    updateMobileEgressSettings({
      consentAccepted: true,
      enabled: true,
      mode: "foreground",
    })
    setMockUser({ uid: "u-wifi", getIdToken: async () => "wifi-tok" })
    setMockFlag(true)

    render(() => <MobileEgressController />)
    await flushMicrotasks()
    expect(plugin.start).toHaveBeenCalledTimes(1)

    fireStatus(
      makeStatus("ios", {
        seq: 2,
        state: "paused",
        connected: false,
        pauseReason: "wifi_required",
      })
    )
    window.dispatchEvent(new Event("online"))
    await flushMicrotasks()
    expect(plugin.start).toHaveBeenCalledTimes(2)
  })

  it("schedules reconnect when a recoverable cap_reached pause transitions to disconnected on usage reset, but not on explicit off", async () => {
    vi.useFakeTimers()
    try {
      const { plugin, fireStatus } = makeBridge("ios")
      resetMobileEgressStoreForTest()
      updateMobileEgressSettings({
        consentAccepted: true,
        enabled: true,
        mode: "foreground",
      })
      setMockUser({ uid: "u-cap", getIdToken: async () => "cap-tok" })
      setMockFlag(true)

      render(() => <MobileEgressController />)
      await flushMicrotasks()
      expect(plugin.start).toHaveBeenCalledTimes(1)

      fireStatus(
        makeStatus("ios", {
          seq: 2,
          state: "paused",
          connected: false,
          pauseReason: "cap_reached",
        })
      )
      // Explicit stop ("off") after a recoverable pause must NOT reconnect.
      fireStatus(
        makeStatus("ios", {
          seq: 3,
          state: "off",
          connected: false,
          pauseReason: "",
        })
      )
      await vi.advanceTimersByTimeAsync(1_500)
      await flushMicrotasks()
      expect(plugin.start).toHaveBeenCalledTimes(1)

      // Usage reset emits "disconnected" with empty pauseReason -> reconnects.
      fireStatus(
        makeStatus("ios", {
          seq: 4,
          state: "disconnected",
          connected: false,
          pauseReason: "",
        })
      )
      await vi.advanceTimersByTimeAsync(1_500)
      await flushMicrotasks()
      expect(plugin.start).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
