import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const KEY = "ditto-wake-word"
const OFF = { enabled: false, sensitivity: "default" }
const ON = { enabled: true, sensitivity: "high" } as const

/** The module as a page load finds it, with `stored` from an earlier one. */
async function load(stored?: string) {
  localStorage.clear()
  if (stored !== undefined) localStorage.setItem(KEY, stored)
  vi.resetModules()
  return import("./preferences")
}

describe("wake word preference", () => {
  beforeEach(() => localStorage.clear())

  it.each([undefined, "{not json", "null", "[]", '{"accounts":{"a":7}}'])(
    "is off by default and ignores malformed storage (%s)",
    async (stored) => {
      const { wakeWordPreference } = await load(stored)
      expect(wakeWordPreference("a")).toEqual(OFF)
    }
  )

  it("belongs to the account that chose it, across loads", async () => {
    const { setWakeWordPreference, wakeWordPreference } = await load()
    setWakeWordPreference("a", ON)
    flush()
    expect(wakeWordPreference("a")).toEqual(ON)
    expect(wakeWordPreference("b")).toEqual(OFF)
    expect(wakeWordPreference(undefined)).toEqual(OFF)

    // Another account's choice leaves the first one's alone.
    setWakeWordPreference("b", { enabled: false, sensitivity: "low" })
    setWakeWordPreference(undefined, ON)
    const next = await load(localStorage.getItem(KEY) ?? "")
    expect(next.wakeWordPreference("a")).toEqual(ON)
    expect(next.wakeWordPreference("b").sensitivity).toBe("low")
    expect(next.wakeWordPreference(undefined)).toEqual(OFF)
  })

  it("forgets only the account that leaves", async () => {
    const { forgetWakeWordPreference, setWakeWordPreference } = await load()
    setWakeWordPreference("a", ON)
    setWakeWordPreference("b", ON)
    forgetWakeWordPreference("a")
    const next = await load(localStorage.getItem(KEY) ?? "")
    expect(next.wakeWordPreference("a")).toEqual(OFF)
    expect(next.wakeWordPreference("b")).toEqual(ON)
  })

  it("turns nobody's microphone on for a choice without an owner", async () => {
    const wakeWord = await load(JSON.stringify(ON))
    expect(wakeWord.wakeWordPreference("a")).toEqual(OFF)

    wakeWord.adoptWakeWordPreference("a")
    flush()
    expect(wakeWord.wakeWordPreference("a")).toEqual(ON)
    // Adopted once: it is no longer there for the next account.
    wakeWord.adoptWakeWordPreference("b")
    flush()
    expect(wakeWord.wakeWordPreference("b")).toEqual(OFF)

    const left = await load(JSON.stringify(ON))
    left.forgetWakeWordPreference("a")
    left.adoptWakeWordPreference("b")
    flush()
    expect(left.wakeWordPreference("b")).toEqual(OFF)
  })

  it("follows a change made in another tab", async () => {
    const { wakeWordPreference } = await load()
    localStorage.setItem(KEY, JSON.stringify({ accounts: { a: ON } }))
    window.dispatchEvent(new StorageEvent("storage", { key: KEY }))
    flush()
    expect(wakeWordPreference("a")).toEqual(ON)
    expect(wakeWordPreference("b")).toEqual(OFF)
  })
})
