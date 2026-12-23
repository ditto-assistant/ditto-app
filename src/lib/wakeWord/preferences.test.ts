import { flush } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import {
  readWakeWordPreference,
  setWakeWordPreference,
  WAKE_WORD_STORAGE_KEY,
  wakeWordPreference,
} from "./preferences"

describe("wake word preference", () => {
  beforeEach(() => localStorage.clear())

  it("is off by default and ignores malformed storage", () => {
    expect(readWakeWordPreference()).toEqual({
      enabled: false,
      sensitivity: "default",
    })
    localStorage.setItem(WAKE_WORD_STORAGE_KEY, "{not json")
    expect(readWakeWordPreference().enabled).toBe(false)
    localStorage.setItem(
      WAKE_WORD_STORAGE_KEY,
      JSON.stringify({ enabled: "yes", sensitivity: "max" })
    )
    expect(readWakeWordPreference()).toEqual({
      enabled: false,
      sensitivity: "default",
    })
  })

  it("persists and publishes changes", () => {
    setWakeWordPreference({ enabled: true, sensitivity: "high" })
    flush()
    expect(wakeWordPreference()).toEqual({ enabled: true, sensitivity: "high" })
    expect(readWakeWordPreference()).toEqual({
      enabled: true,
      sensitivity: "high",
    })
  })
})
