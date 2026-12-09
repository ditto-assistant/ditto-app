import { type PluginListenerHandle, registerPlugin } from "@capacitor/core"
import { createSignal } from "solid-js"
import { isNativeAndroidPlatform, isNativeIOSPlatform } from "@/lib/platform"

export type MobileEgressPlatform = "ios" | "android"
export type MobileEgressMode = "live_view" | "foreground" | "background"
export type MobileEgressState =
  | "off"
  | "paused"
  | "connecting"
  | "connected"
  | "disconnected"

export interface MobileEgressStatus {
  seq: number
  platform: MobileEgressPlatform
  deviceKind: MobileEgressPlatform
  state: MobileEgressState
  connected: boolean
  pauseReason: string
  replaced: boolean
  revoked: boolean
  authFailed: boolean
  closeCode: number
  leaseId: string
  leaseExpiresAt: string
  activeStreams: number
  totalStreams: number
  bytesSentToday: number
  bytesReceivedToday: number
  dailyCapBytes: number
  wifiOnly: boolean
  chargingOnly: boolean
}

export interface MobileEgressStartOptions {
  optIn: boolean
  token: string
  apiBase: string
  deviceId: string
  deviceName?: string
  wifiOnly: boolean
  chargingOnly: boolean
  dailyCapBytes: number
  allowLocal?: boolean
}

export interface MobileEgressLimitsOptions {
  wifiOnly: boolean
  chargingOnly: boolean
  dailyCapBytes: number
}

export interface DittoMobileEgressPlugin {
  getStatus(): Promise<MobileEgressStatus>
  start(options: MobileEgressStartOptions): Promise<MobileEgressStatus>
  stop(): Promise<MobileEgressStatus>
  updateLimits(options: MobileEgressLimitsOptions): Promise<MobileEgressStatus>
  resetDailyUsage(): Promise<MobileEgressStatus>
  addListener(
    eventName: "statusChange",
    listenerFunc: (status: MobileEgressStatus) => void
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: "killSwitch",
    listenerFunc: (payload: { source?: string }) => void
  ): Promise<PluginListenerHandle>
}

export interface MobileEgressSettings {
  enabled: boolean
  consentAccepted: boolean
  mode: MobileEgressMode
  wifiOnly: boolean
  chargingOnly: boolean
  dailyCapMB: number
  deviceId: string
}

export const MOBILE_EGRESS_CAP_PRESETS_MB = [100, 250, 500, 1024] as const
export const DEFAULT_MOBILE_EGRESS_CAP_MB = 250

const SETTINGS_STORAGE_KEY = "ditto:mobile-egress:settings:v1"
const MB_BYTES = 1024 * 1024

declare global {
  interface Window {
    __dittoMobileEgressMock?: {
      platform: MobileEgressPlatform
      plugin: DittoMobileEgressPlugin
    }
  }
}

const NativeMobileEgressPlugin =
  registerPlugin<DittoMobileEgressPlugin>("DittoMobileEgress")

let testBridgeOverride: {
  platform: MobileEgressPlatform
  plugin: DittoMobileEgressPlugin
} | null = null

export function setMobileEgressBridgeForTest(
  override: {
    platform: MobileEgressPlatform
    plugin: DittoMobileEgressPlugin
  } | null
): void {
  testBridgeOverride = override
}

function resolveMobileEgressBridge(): {
  platform: MobileEgressPlatform
  plugin: DittoMobileEgressPlugin
} | null {
  // Android support is deferred pending the Play declaration (DITTO-3595).
  if (isNativeAndroidPlatform()) return null
  const override =
    testBridgeOverride ??
    (typeof window === "undefined" ? undefined : window.__dittoMobileEgressMock)
  if (override) return override.platform === "ios" ? override : null
  if (isNativeIOSPlatform()) {
    return { platform: "ios", plugin: NativeMobileEgressPlugin }
  }
  return null
}

export function getMobileEgressPlatform(): MobileEgressPlatform | null {
  return resolveMobileEgressBridge()?.platform ?? null
}

export function getMobileEgressPlugin(): DittoMobileEgressPlugin | null {
  return resolveMobileEgressBridge()?.plugin ?? null
}

export function isMobileEgressEnvOverrideEnabled(): boolean {
  try {
    return (
      import.meta.env?.DEV === true &&
      import.meta.env?.VITE_DITTO_MOBILE_EGRESS_TUNNEL === "true"
    )
  } catch {
    return false
  }
}

function generateDeviceId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID()
  }
  return `mob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function defaultModeForPlatform(
  platform: MobileEgressPlatform | null
): MobileEgressMode {
  return platform === "android" ? "background" : "live_view"
}

export function normalizeModeForPlatform(
  mode: unknown,
  platform: MobileEgressPlatform | null
): MobileEgressMode {
  if (platform === "ios") {
    return mode === "foreground" ? "foreground" : "live_view"
  }
  if (platform === "android") {
    return mode === "live_view" ? "live_view" : "background"
  }
  if (mode === "live_view" || mode === "foreground" || mode === "background") {
    return mode
  }
  return "live_view"
}

function readStoredSettings(): MobileEgressSettings {
  const platform = getMobileEgressPlatform()
  const fallback: MobileEgressSettings = {
    enabled: false,
    consentAccepted: false,
    mode: defaultModeForPlatform(platform),
    wifiOnly: true,
    chargingOnly: false,
    dailyCapMB: DEFAULT_MOBILE_EGRESS_CAP_MB,
    deviceId: generateDeviceId(),
  }
  if (typeof window === "undefined") return fallback
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY)
    if (!raw) {
      window.localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify(fallback)
      )
      return fallback
    }
    const parsed = JSON.parse(raw) as Partial<MobileEgressSettings>
    const deviceId =
      typeof parsed.deviceId === "string" && parsed.deviceId.trim().length >= 4
        ? parsed.deviceId.trim().slice(0, 64)
        : fallback.deviceId
    const cap =
      typeof parsed.dailyCapMB === "number" &&
      Number.isFinite(parsed.dailyCapMB) &&
      parsed.dailyCapMB >= 50 &&
      parsed.dailyCapMB <= 4096
        ? Math.round(parsed.dailyCapMB)
        : DEFAULT_MOBILE_EGRESS_CAP_MB
    const consentAccepted = parsed.consentAccepted === true
    const next: MobileEgressSettings = {
      // Never allow enabled=true without explicit consent.
      enabled: consentAccepted && parsed.enabled === true,
      consentAccepted,
      mode: normalizeModeForPlatform(parsed.mode, platform),
      wifiOnly: parsed.wifiOnly !== false,
      chargingOnly: parsed.chargingOnly === true,
      dailyCapMB: cap,
      deviceId,
    }
    if (deviceId === fallback.deviceId) {
      try {
        window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Keep settings in memory if storage is unavailable.
      }
    }
    return next
  } catch {
    try {
      window.localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify(fallback)
      )
    } catch {
      // Keep settings in memory if storage is unavailable.
    }
    return fallback
  }
}

const [mobileEgressSettingsSignal, setMobileEgressSettingsSignal] =
  createSignal<MobileEgressSettings>(readStoredSettings())

const [mobileEgressStatusSignal, setMobileEgressStatusSignal] = createSignal<
  MobileEgressStatus | undefined
>(undefined)

export function mobileEgressSettings(): MobileEgressSettings {
  return mobileEgressSettingsSignal()
}

export function mobileEgressStatus(): MobileEgressStatus | undefined {
  return mobileEgressStatusSignal()
}

export function setMobileEgressStatus(
  status: MobileEgressStatus | undefined
): void {
  setMobileEgressStatusSignal(status)
}

export function updateMobileEgressSettings(
  patch: Partial<MobileEgressSettings>
): MobileEgressSettings {
  const platform = getMobileEgressPlatform()
  const prev = mobileEgressSettingsSignal()
  const consentAccepted =
    patch.consentAccepted !== undefined
      ? patch.consentAccepted
      : prev.consentAccepted
  const next: MobileEgressSettings = {
    ...prev,
    ...patch,
    consentAccepted,
    enabled: consentAccepted && (patch.enabled ?? prev.enabled),
    mode: normalizeModeForPlatform(patch.mode ?? prev.mode, platform),
    wifiOnly: patch.wifiOnly ?? prev.wifiOnly,
    chargingOnly: patch.chargingOnly ?? prev.chargingOnly,
    dailyCapMB:
      typeof patch.dailyCapMB === "number" &&
      Number.isFinite(patch.dailyCapMB) &&
      patch.dailyCapMB >= 50 &&
      patch.dailyCapMB <= 4096
        ? Math.round(patch.dailyCapMB)
        : prev.dailyCapMB,
  }
  setMobileEgressSettingsSignal(next)
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next))
    }
  } catch {
    // Keep settings in memory if storage is unavailable.
  }
  return next
}

export function reloadMobileEgressSettingsForTest(): MobileEgressSettings {
  const next = readStoredSettings()
  setMobileEgressSettingsSignal(next)
  return next
}

export function resetMobileEgressStoreForTest(): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(SETTINGS_STORAGE_KEY)
    }
  } catch {
    // Ignore storage error.
  }
  setMobileEgressSettingsSignal(readStoredSettings())
  setMobileEgressStatusSignal(undefined)
}

export function dailyCapBytesFor(settings: MobileEgressSettings): number {
  return settings.dailyCapMB * MB_BYTES
}

export function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB"
  const mb = bytes / MB_BYTES
  if (mb < 10) return `${mb.toFixed(1)} MB`
  return `${Math.round(mb)} MB`
}

export function buildDefaultStatus(
  platform: MobileEgressPlatform,
  settings: MobileEgressSettings
): MobileEgressStatus {
  return {
    seq: 0,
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
    dailyCapBytes: dailyCapBytesFor(settings),
    wifiOnly: settings.wifiOnly,
    chargingOnly: settings.chargingOnly,
  }
}
