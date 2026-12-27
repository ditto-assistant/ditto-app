import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

// Channel names are repeated from macRunnerSidecar.ts: the preload bundle must
// not import main-process code.
const CHANNEL = "desktop:mac-runner"
const EVENT_CHANNEL = "desktop:mac-runner-event"

const STATES = new Set([
  "unsupported_platform",
  "not_installed",
  "stopped",
  "starting",
  "running",
  "paused",
  "error",
])

interface MacRunnerConsentInput {
  consentVersion: string
  acknowledgedRiskIds: readonly string[]
}

interface MacRunnerPreferencesPatch {
  idleOnly?: boolean
  pauseOnBattery?: boolean
  maxVmSlots?: 1 | 2
  quietHours?: {
    enabled: boolean
    startHour: number
    endHour: number
  } | null
}

function isStatus(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const status = value as Record<string, unknown>
  return (
    typeof status.supported === "boolean" &&
    STATES.has(status.state as string) &&
    typeof status.installed === "boolean" &&
    typeof status.running === "boolean" &&
    typeof status.enabled === "boolean" &&
    typeof status.paused === "boolean" &&
    typeof status.consentValid === "boolean" &&
    typeof status.platform === "string" &&
    Boolean(status.preferences && typeof status.preferences === "object") &&
    Boolean(status.credits && typeof status.credits === "object")
  )
}

const invoke = (operation: string, ...args: unknown[]) =>
  ipcRenderer.invoke(CHANNEL, operation, ...args)

// Every operation main accepts, and nothing else (see macRunnerSidecar.ts).
export const macRunnerPreload = Object.freeze({
  status: () => invoke("status"),
  getManifest: () => invoke("get-manifest"),
  install: (consent: MacRunnerConsentInput) => invoke("install", consent),
  uninstall: () => invoke("uninstall"),
  setEnabled: (enabled: boolean, consent?: MacRunnerConsentInput) =>
    consent !== undefined
      ? invoke("set-enabled", enabled === true, consent)
      : invoke("set-enabled", enabled === true),
  setPaused: (paused: boolean) => invoke("set-paused", paused === true),
  updatePreferences: (patch: MacRunnerPreferencesPatch) =>
    invoke("update-preferences", patch),
  attest: (challenge: string) => invoke("attest", String(challenge ?? "")),
  onStatus(callback: (status: unknown) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      if (isStatus(value)) callback(value)
    }
    ipcRenderer.on(EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, listener)
  },
})
