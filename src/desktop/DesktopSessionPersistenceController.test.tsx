import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE } from "@/api/features"
import { setTestFlags } from "@/test/featureFlags"

const { setSessionPersistenceEnabled } = vi.hoisted(() => ({
  setSessionPersistenceEnabled: vi.fn((enabled: boolean) =>
    Promise.resolve({ ok: true as const, value: { enabled } })
  ),
}))

const [uidSignal, setUidSignal] = createSignal<string | null>(null)
const [currentSignal, setCurrentSignal] = createSignal(false)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      const uid = uidSignal()
      return uid ? { uid } : null
    },
  }),
}))

vi.mock("@/hooks/useFeatures", async () => {
  const { featuresMock } = await import("@/test/featureFlags")
  return {
    ...featuresMock,
    useFeaturesCurrent: () => currentSignal,
  }
})

import DesktopSessionPersistenceController from "./DesktopSessionPersistenceController"

describe("DesktopSessionPersistenceController", () => {
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
    setUidSignal(null)
    setCurrentSignal(false)
    setTestFlags({})
    setSessionPersistenceEnabled.mockReset()
    setSessionPersistenceEnabled.mockImplementation((enabled: boolean) =>
      Promise.resolve({ ok: true as const, value: { enabled } })
    )
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("does not overwrite main-process state while features are unresolved, then syncs once current", async () => {
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      identity: {
        setSessionPersistenceEnabled,
      },
    }

    setUidSignal("uid-1")
    setCurrentSignal(false)
    setTestFlags({ [FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE]: false })

    render(() => <DesktopSessionPersistenceController />)
    await Promise.resolve()
    expect(setSessionPersistenceEnabled).not.toHaveBeenCalled()

    // Once features resolve current with flag ON, syncs true.
    setTestFlags({ [FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE]: true })
    setCurrentSignal(true)

    await waitFor(() => {
      expect(setSessionPersistenceEnabled).toHaveBeenCalledWith(true)
    })
    expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(1)

    // When flag flips OFF remotely, syncs false.
    setTestFlags({ [FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE]: false })
    await waitFor(() => {
      expect(setSessionPersistenceEnabled).toHaveBeenCalledWith(false)
    })
    expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(2)
  })

  it("re-syncs true if false was in flight and flag flips back to true before it resolves", async () => {
    let resolveFalse!: (value: {
      ok: true
      value: { enabled: boolean }
    }) => void
    setSessionPersistenceEnabled
      .mockResolvedValueOnce({ ok: true, value: { enabled: true } })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFalse = resolve
          })
      )
      .mockResolvedValueOnce({ ok: true, value: { enabled: true } })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      identity: {
        setSessionPersistenceEnabled,
      },
    }

    setUidSignal("uid-1")
    setTestFlags({ [FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE]: true })
    setCurrentSignal(true)

    render(() => <DesktopSessionPersistenceController />)
    await waitFor(() => {
      expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(1)
    })

    // Flip to false (starts in-flight IPC), then immediately back to true.
    setTestFlags({ [FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE]: false })
    await waitFor(() => {
      expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(2)
    })
    setTestFlags({ [FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE]: true })
    await waitFor(() => {
      expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(3)
      expect(setSessionPersistenceEnabled).toHaveBeenLastCalledWith(true)
    })

    // Resolving the stale false response must not break the synced state.
    resolveFalse({ ok: true, value: { enabled: false } })
    await Promise.resolve()
    expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(3)
  })

  it("cancels pending retries when the user signs out and keeps retrying on slow cadence while signed in", async () => {
    vi.useFakeTimers()
    setSessionPersistenceEnabled.mockResolvedValue({
      ok: false,
      code: "operation-failed",
    } as never)
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      identity: {
        setSessionPersistenceEnabled,
      },
    }

    setUidSignal("uid-1")
    setTestFlags({ [FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE]: true })
    setCurrentSignal(true)

    render(() => <DesktopSessionPersistenceController />)
    await Promise.resolve()
    expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(1)

    // Fast retries (2s, 5s, 15s) plus slow steady retry (60s).
    await vi.advanceTimersByTimeAsync(2_000)
    expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(5)

    // Signing out cancels pending retries so no stale sync fires later.
    setUidSignal(null)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(setSessionPersistenceEnabled).toHaveBeenCalledTimes(5)
  })
})
