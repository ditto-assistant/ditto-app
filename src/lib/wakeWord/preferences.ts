/**
 * "Hey Ditto" wake word preference. Device-local (it controls this device's
 * microphone), off by default, shared by Settings and the controller through
 * module-level signals so a toggle applies immediately.
 */
import { createSignal } from "solid-js"
import type { WakeWordSensitivity } from "./detector"

export const WAKE_WORD_STORAGE_KEY = "ditto-wake-word"

export interface WakeWordPreference {
  enabled: boolean
  sensitivity: WakeWordSensitivity
}

const DEFAULT_PREFERENCE: WakeWordPreference = {
  enabled: false,
  sensitivity: "default",
}

export function readWakeWordPreference(): WakeWordPreference {
  try {
    const raw = localStorage.getItem(WAKE_WORD_STORAGE_KEY)
    if (!raw) return DEFAULT_PREFERENCE
    const value = JSON.parse(raw) as Partial<WakeWordPreference> | null
    return {
      enabled: value?.enabled === true,
      sensitivity:
        value?.sensitivity === "low" || value?.sensitivity === "high"
          ? value.sensitivity
          : "default",
    }
  } catch {
    return DEFAULT_PREFERENCE
  }
}

const [preference, setPreferenceSignal] = createSignal<WakeWordPreference>(
  readWakeWordPreference()
)

export const wakeWordPreference = preference

export function setWakeWordPreference(next: WakeWordPreference): void {
  setPreferenceSignal(next)
  try {
    localStorage.setItem(WAKE_WORD_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Storage is a convenience; this page still honours the choice.
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === WAKE_WORD_STORAGE_KEY) {
      setPreferenceSignal(readWakeWordPreference())
    }
  })
}

export type WakeWordStatus =
  | { kind: "off" }
  | { kind: "starting" }
  | { kind: "listening" }
  | { kind: "paused"; reason: "live" | "hidden" }
  | {
      kind: "error"
      // "update-desktop": an older Ditto Desktop blocks WebAssembly.
      reason: "permission" | "unsupported" | "update-desktop" | "failed"
    }

const [status, setStatus] = createSignal<WakeWordStatus>({ kind: "off" })
export const wakeWordStatus = status
export const setWakeWordStatus = setStatus

/** Latest window score (0-1) while listening, for the Settings level meter. */
const [score, setScore] = createSignal(0)
export const wakeWordScore = score
export const setWakeWordScore = setScore
