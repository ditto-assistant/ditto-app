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

/** What is stored now, or null when storage is blocked. */
function readStored(): Record<string, unknown> | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(WAKE_WORD_STORAGE_KEY)
  } catch {
    return null
  }
  try {
    const value: unknown = JSON.parse(raw ?? "null")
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

// What this page holds while storage is blocked. The signal cannot serve: it
// publishes a write on the next flush.
let latest: WakeWordChoices = {}

function readChoices(): WakeWordChoices {
  const stored = readStored()
  if (stored)
    latest = Object.fromEntries(
      Object.entries(stored.accounts ?? {}).map(([uid, value]) => [
        uid,
        toPreference(value),
      ])
    )
  return latest
}

const [choices, setChoices] = createSignal(readChoices())

/** Changes what is stored now, which another tab may have changed since. */
function save(change: (saved: WakeWordChoices) => WakeWordChoices): void {
  const next = change(readChoices())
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
  if (uid) save((saved) => ({ ...saved, [uid]: next }))
}

/** For an account that leaves this device. */
export function forgetWakeWordPreference(uid: string): void {
  save(({ [uid]: _left, ...rest }) => rest)
}

/**
 * Gives a choice saved before choices had an owner to `uid`. Only for the one
 * account on this device: with several, nobody can tell who made it. Signing
 * out always cleared it, so it is not from someone who left.
 */
export function adoptWakeWordPreference(uid: string): void {
  const stored = readStored()
  if (!stored || "accounts" in stored) return
  if (typeof stored.enabled !== "boolean") return
  save((saved) => ({ ...saved, [uid]: toPreference(stored) }))
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === WAKE_WORD_STORAGE_KEY || event.key === null) {
      setChoices(readChoices())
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
