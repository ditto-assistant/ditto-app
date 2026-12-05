import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type DittoMobileEgressPlugin,
  type MobileEgressPlatform,
  type MobileEgressStatus,
  resetMobileEgressStoreForTest,
  setMobileEgressBridgeForTest,
  setMobileEgressStatus,
  updateMobileEgressSettings,
} from "@/lib/mobileEgressTunnel"

const [mockFlag, setMockFlag] = createSignal(false)
const [mockBrowserOpen, setMockBrowserOpen] = createSignal(false)

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => mockFlag,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  browserOpen: () => mockBrowserOpen(),
}))

import MobileEgressTunnel from "./MobileEgressTunnel"

function makeStatus(
  platform: MobileEgressPlatform,
  patch: Partial<MobileEgressStatus> = {}
): MobileEgressStatus {
  return {
    seq: 1,
    platform,
    deviceKind: platform,
    state: "off",
    connected: false,
    pauseReason: "",
    replaced: false,
    revoked: false,
    authFailed: false,
    closeCode: 0,
    leaseId: "",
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

function setupMockPlugin(
  platform: MobileEgressPlatform,
  initial?: Partial<MobileEgressStatus>
) {
  const status = makeStatus(platform, initial)
  const plugin: DittoMobileEgressPlugin = {
    getStatus: vi.fn(async () => status),
    start: vi.fn(async () =>
      makeStatus(platform, { state: "connected", connected: true })
    ),
    stop: vi.fn(async () =>
      makeStatus(platform, { state: "off", connected: false })
    ),
    updateLimits: vi.fn(async (opts) =>
      makeStatus(platform, {
        wifiOnly: opts.wifiOnly,
        chargingOnly: opts.chargingOnly,
        dailyCapBytes: opts.dailyCapBytes,
      })
    ),
    resetDailyUsage: vi.fn(async () =>
      makeStatus(platform, { bytesSentToday: 0, bytesReceivedToday: 0 })
    ),
    addListener: vi.fn(async () => ({ remove: vi.fn(async () => {}) })),
  }
  setMobileEgressBridgeForTest({ platform, plugin })
  return plugin
}

const mount = () =>
  render(() => (
    <TranslationProvider translations={{}}>
      <MobileEgressTunnel />
    </TranslationProvider>
  ))

describe("MobileEgressTunnel", () => {
  afterEach(() => {
    cleanup()
    setMockFlag(false)
    setMockBrowserOpen(false)
    setMobileEgressBridgeForTest(null)
    resetMobileEgressStoreForTest()
  })

  it("stays completely hidden when mobile_egress_tunnel flag is OFF", () => {
    setupMockPlugin("android")
    setMockFlag(false)
    mount()
    expect(screen.queryByTestId("mobile-egress-tunnel")).toBeNull()
  })

  it("stays hidden on web/desktop even when flag is ON", () => {
    setMobileEgressBridgeForTest(null)
    setMockFlag(true)
    mount()
    expect(screen.queryByTestId("mobile-egress-tunnel")).toBeNull()
  })

  it("requires explicit opt-in consent before enabling on Android and supports limits + kill switch", async () => {
    const plugin = setupMockPlugin("android", {
      bytesSentToday: 10 * 1024 * 1024,
      bytesReceivedToday: 15 * 1024 * 1024,
    })
    resetMobileEgressStoreForTest()
    setMockFlag(true)
    mount()

    expect(
      screen.getByTestId("mobile-egress-platform-badge").textContent
    ).toContain("Android")

    const masterSwitch = screen.getByRole("switch", {
      name: /Route cloud browser through this phone/i,
    })
    expect(masterSwitch.getAttribute("aria-checked")).toBe("false")

    // First toggle opens consent disclosure instead of enabling immediately.
    fireEvent.click(masterSwitch)
    expect(await screen.findByTestId("mobile-egress-consent")).toBeTruthy()
    expect(masterSwitch.getAttribute("aria-checked")).toBe("false")

    fireEvent.click(screen.getByTestId("mobile-egress-consent-confirm"))
    await waitFor(() =>
      expect(masterSwitch.getAttribute("aria-checked")).toBe("true")
    )

    // Simulate active connected state -> Kill Switch appears and disconnects cleanly.
    setMobileEgressStatus(
      makeStatus("android", {
        state: "connected",
        connected: true,
        activeStreams: 2,
        bytesSentToday: 10 * 1024 * 1024,
        bytesReceivedToday: 15 * 1024 * 1024,
      })
    )
    await waitFor(() =>
      expect(screen.getByTestId("mobile-egress-status").textContent).toContain(
        "2 active connections"
      )
    )
    expect(screen.getByTestId("mobile-egress-usage").textContent).toContain(
      "25 MB / 250 MB"
    )

    // Update daily cap preset to 500 MB.
    fireEvent.click(screen.getByTestId("mobile-egress-cap-500"))
    await waitFor(() =>
      expect(plugin.updateLimits).toHaveBeenCalledWith({
        wifiOnly: true,
        chargingOnly: false,
        dailyCapBytes: 500 * 1024 * 1024,
      })
    )

    // Trigger Kill Switch.
    fireEvent.click(screen.getByTestId("mobile-egress-kill-switch"))
    await waitFor(() => expect(plugin.stop).toHaveBeenCalled())
    await waitFor(() =>
      expect(masterSwitch.getAttribute("aria-checked")).toBe("false")
    )
  })

  it("shows iOS foreground/Live View badge and standby copy when Live View is closed", async () => {
    setupMockPlugin("ios")
    resetMobileEgressStoreForTest()
    updateMobileEgressSettings({
      consentAccepted: true,
      enabled: true,
      mode: "live_view",
    })
    setMockFlag(true)
    setMockBrowserOpen(false)
    mount()

    expect(
      screen.getByTestId("mobile-egress-platform-badge").textContent
    ).toContain("iOS · Foreground / Live View only")
    expect(screen.getByTestId("mobile-egress-status").textContent).toContain(
      "Live browser view is open"
    )

    // Opening Live View + wifi_required status shows Wi-Fi pause reason.
    setMockBrowserOpen(true)
    setMobileEgressStatus(
      makeStatus("ios", {
        state: "paused",
        connected: false,
        pauseReason: "wifi_required",
      })
    )
    await waitFor(() =>
      expect(screen.getByTestId("mobile-egress-status").textContent).toContain(
        "waiting for Wi-Fi"
      )
    )
  })
})
