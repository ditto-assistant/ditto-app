import { render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const [isActive, setIsActive] = createSignal(false)
const startLiveMode = vi.fn(async () => {
  setIsActive(true)
})
vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({ isActive, startLiveMode }),
}))

const [user, setUser] = createSignal<{ uid: string } | null>(null)
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user }) }))
const sessions = vi.hoisted(() => ({ count: 1 }))
vi.mock("@/lib/firebase", () => ({
  listAccountSessions: () => Array(sessions.count).fill({}),
}))

type Options = { onWake: (p: number) => void; sensitivity: string }
const engines: { options: Options; stop: ReturnType<typeof vi.fn> }[] = []
const startFailure: { error: Error | null } = { error: null }
vi.mock("@/lib/wakeWord/runtime", () => ({
  startWakeWordEngine: vi.fn(async (options: Options) => {
    if (startFailure.error) throw startFailure.error
    const engine = { options, stop: vi.fn(async () => {}) }
    engines.push(engine)
    return engine
  }),
}))

import {
  setWakeWordPreference,
  WAKE_WORD_STORAGE_KEY,
  wakeWordStatus,
} from "@/lib/wakeWord/preferences"
import { WakeWordController } from "./WakeWordController"

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    flush()
    await Promise.resolve()
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0)
    else await new Promise((r) => setTimeout(r, 0))
  }
  flush()
}

describe("WakeWordController", () => {
  beforeEach(() => {
    engines.length = 0
    startLiveMode.mockClear()
    setIsActive(false)
    setUser({ uid: "user-1" })
    sessions.count = 1
    setWakeWordPreference("user-1", { enabled: false, sensitivity: "default" })
    flush()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    startFailure.error = null
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("asks for a Desktop update when the app blocks WebAssembly", async () => {
    // Ditto Desktop builds before v3.197 omit 'wasm-unsafe-eval' from their CSP.
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {}
    startFailure.error = new WebAssembly.CompileError("Refused to compile")
    vi.spyOn(WebAssembly, "compile").mockRejectedValue(
      new WebAssembly.CompileError("Refused to compile")
    )
    setWakeWordPreference("user-1", { enabled: true, sensitivity: "default" })
    const view = render(() => <WakeWordController />)
    await settle()
    expect(wakeWordStatus()).toEqual({
      kind: "error",
      reason: "update-desktop",
    })
    view.unmount()
  })

  it("reports a plain failure when WebAssembly works", async () => {
    startFailure.error = new Error("model download failed")
    vi.stubGlobal("AudioWorkletNode", class {})
    setWakeWordPreference("user-1", { enabled: true, sensitivity: "default" })
    const view = render(() => <WakeWordController />)
    await settle()
    expect(wakeWordStatus()).toEqual({ kind: "error", reason: "failed" })
    view.unmount()
  })

  it("stays off (no microphone) until the user enables it", async () => {
    const view = render(() => <WakeWordController />)
    await settle()
    expect(engines).toHaveLength(0)
    expect(wakeWordStatus().kind).toBe("off")

    setWakeWordPreference("user-1", { enabled: true, sensitivity: "default" })
    await settle()
    expect(engines).toHaveLength(1)
    expect(wakeWordStatus().kind).toBe("listening")

    setWakeWordPreference("user-1", { enabled: false, sensitivity: "default" })
    await settle()
    expect(engines[0].stop).toHaveBeenCalled()
    expect(wakeWordStatus().kind).toBe("off")
    view.unmount()
  })

  it("listens only for the signed-in account that turned it on", async () => {
    // Ditto Desktop listens in the background, so nothing else would stop it.
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {}
    setWakeWordPreference("user-1", { enabled: true, sensitivity: "default" })
    const view = render(() => <WakeWordController />)
    await settle()
    expect(engines).toHaveLength(1)

    // The same account, republished with a fresh token.
    setUser({ uid: "user-1" })
    await settle()
    expect(engines[0].stop).not.toHaveBeenCalled()

    for (const next of [null, { uid: "user-2" }]) {
      setUser(next)
      await settle()
      expect(engines[0].stop).toHaveBeenCalled()
      expect(engines).toHaveLength(1)
      expect(wakeWordStatus().kind).toBe("off")
    }

    setUser({ uid: "user-1" })
    await settle()
    expect(engines).toHaveLength(2)
    expect(wakeWordStatus().kind).toBe("listening")
    view.unmount()
  })

  it.each([
    { accounts: 1, listens: 1 },
    { accounts: 2, listens: 0 },
  ])(
    "keeps an earlier choice only for the one account here ($accounts saved)",
    async ({ accounts, listens }) => {
      sessions.count = accounts
      localStorage.setItem(
        WAKE_WORD_STORAGE_KEY,
        JSON.stringify({ enabled: true, sensitivity: "default" })
      )
      const view = render(() => <WakeWordController />)
      await settle()
      expect(engines).toHaveLength(listens)
      view.unmount()
    }
  )

  it("releases the mic, starts Live mode on wake, and resumes after the call", async () => {
    setWakeWordPreference("user-1", { enabled: true, sensitivity: "high" })
    const view = render(() => <WakeWordController />)
    await settle()
    expect(engines[0].options.sensitivity).toBe("high")

    engines[0].options.onWake(0.99)
    await settle()
    expect(engines[0].stop).toHaveBeenCalled()
    expect(startLiveMode).toHaveBeenCalledTimes(1)

    setIsActive(true)
    await settle()
    expect(engines).toHaveLength(1)
    expect(wakeWordStatus()).toEqual({ kind: "paused", reason: "live" })

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    setIsActive(false)
    await settle()
    // Grace period: the call's tail audio must not re-trigger immediately.
    expect(engines).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1600)
    await settle()
    expect(engines).toHaveLength(2)
    expect(wakeWordStatus().kind).toBe("listening")
    view.unmount()
  })

  it("listens again when the woken call never starts", async () => {
    startLiveMode.mockImplementationOnce(async () => {
      throw new Error("consent declined")
    })
    setWakeWordPreference("user-1", { enabled: true, sensitivity: "default" })
    const view = render(() => <WakeWordController />)
    await settle()
    engines[0].options.onWake(0.99)
    await settle()
    expect(engines).toHaveLength(2)
    expect(wakeWordStatus().kind).toBe("listening")
    view.unmount()
  })
})
