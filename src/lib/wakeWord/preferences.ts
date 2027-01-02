/**
 * "Hey Ditto" wake word preference. Device-local (it controls this device's
 * microphone) and off by default. Each account chooses for itself: the
 * microphone never opens on a choice somebody else made on this device. Shared
 * by Settings and the controller, so a toggle applies immediately.
 */
import { createSignal } from "solid-js"
import type { WakeWordSensitivity } from "./detector"

export const WAKE_WORD_STORAGE_KEY = "ditto-wake-word"

export interface WakeWordPreference {
  enabled: boolean
  sensitivity: WakeWordSensitivity
}

type WakeWordChoices = Record<string, WakeWordPreference>

const DEFAULT_PREFERENCE: WakeWordPreference = {
  enabled: false,
  sensitivity: "default",
}

function readStored(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(WAKE_WORD_STORAGE_KEY) ?? "null"
    )
    return value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function toPreference(value: unknown): WakeWordPreference {
  const saved = (value ?? {}) as Partial<WakeWordPreference>
  return {
    enabled: saved.enabled === true,
    sensitivity:
      saved.sensitivity === "low" || saved.sensitivity === "high"
        ? saved.sensitivity
        : "default",
  }
}

const readChoices = (): WakeWordChoices =>
  Object.fromEntries(
    Object.entries(readStored().accounts ?? {}).map(([uid, value]) => [
      uid,
      toPreference(value),
    ])
  )

// The signal publishes a write on the next flush; this is current at once.
let latest = readChoices()
const [choices, setChoices] = createSignal(latest)

function save(next: WakeWordChoices): void {
  latest = next
  setChoices(next)
  try {
    localStorage.setItem(
      WAKE_WORD_STORAGE_KEY,
      JSON.stringify({ accounts: next })
    )
  } catch {
    // Storage is a convenience; this page still honours the choice.
  }
}

/** What this account chose here. Nobody signed in means off. */
export function wakeWordPreference(
  uid: string | undefined
): WakeWordPreference {
  return (uid && choices()[uid]) || DEFAULT_PREFERENCE
}

export function setWakeWordPreference(
  uid: string | undefined,
  next: WakeWordPreference
): void {
  if (uid) save({ ...latest, [uid]: next })
}

/** For an account that leaves this device. */
export function forgetWakeWordPreference(uid: string): void {
  const { [uid]: _left, ...rest } = latest
  save(rest)
}

/**
 * Gives a choice saved before choices had an owner to `uid`. Only for the one
 * account on this device: with several, nobody can tell who made it. Signing
 * out always cleared it, so it is not from someone who left.
 */
export function adoptWakeWordPreference(uid: string): void {
  const stored = readStored()
  if ("accounts" in stored || typeof stored.enabled !== "boolean") return
  save({ ...latest, [uid]: toPreference(stored) })
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === WAKE_WORD_STORAGE_KEY || event.key === null) {
      latest = readChoices()
      setChoices(latest)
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
