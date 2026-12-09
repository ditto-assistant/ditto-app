import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE } from "@/api/features"
import { setTestFlags } from "@/test/featureFlags"

const { authUid, featuresCurrent, setSessionPersistenceEnabled } = vi.hoisted(
  () => ({
    authUid: { current: null as string | null },
    featuresCurrent: { current: false },
    setSessionPersistenceEnabled: vi
      .fn()
      .mockResolvedValue({ ok: true, value: { enabled: true } }),
  })
)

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
    cleanup()
    setUidSignal(null)
    setCurrentSignal(false)
    authUid.current = null
    featuresCurrent.current = false
    setTestFlags({})
    setSessionPersistenceEnabled.mockClear()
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
})
