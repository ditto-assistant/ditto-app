/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

const mockGetIdToken = vi.fn(async () => "fake-firebase-id-token")
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "u1",
      getIdToken: mockGetIdToken,
    }),
  }),
}))

import DesktopInstagramSchedulerController from "./DesktopInstagramSchedulerController"

describe("DesktopInstagramSchedulerController", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setTestFlags({
      instagram_local_auth: false,
      instagram_write_tools: false,
    })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.clearAllMocks()
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("retries failed disable syncs and prevents stale enable retries from re-enabling after flags turn off", async () => {
    const calls: Array<{ enabled: boolean; bearerToken?: string }> = []
    let failDisableOnce = true
    let failEnable = true

    const setFeatureEnabled = vi.fn(
      async (
        input:
          | boolean
          | {
              readonly enabled: boolean
              readonly apiBaseUrl?: string
              readonly bearerToken?: string
            }
      ) => {
        const enabled = typeof input === "boolean" ? input : input.enabled
        const bearerToken =
          typeof input === "boolean" ? undefined : input.bearerToken
        calls.push({ enabled, bearerToken })
        if (enabled && failEnable) {
          return { ok: false as const, code: "failed" }
        }
        if (!enabled && failDisableOnce) {
          failDisableOnce = false
          throw new Error("transient IPC failure")
        }
        return { ok: true as const, enabled }
      }
    )

    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      instagramWrite: {
        execute: vi.fn(),
        setFeatureEnabled,
      },
    }

    // Start with both flags ON; enable fails and schedules a retry.
    setTestFlags({
      instagram_local_auth: true,
      instagram_write_tools: true,
    })
    const view = render(() => <DesktopInstagramSchedulerController />)
    flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(calls[0]?.enabled).toBe(true)
    expect(calls[0]?.bearerToken).toBe("fake-firebase-id-token")

    // Before the enable retry fires, turn write_tools OFF (kill switch).
    // First disable call throws; retry must send enabled: false and NEVER re-send enabled: true.
    failEnable = false
    setTestFlags({
      instagram_local_auth: true,
      instagram_write_tools: false,
    })
    flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(calls[1]?.enabled).toBe(false)

    // Advance timer so the disable retry runs and succeeds.
    await vi.advanceTimersByTimeAsync(2_000)
    expect(calls.slice(1).every((c) => c.enabled === false)).toBe(true)
    expect(calls.length).toBeGreaterThanOrEqual(3)

    // Unmount cleanup also syncs disable cleanly (with retry on failure).
    failDisableOnce = true
    view.unmount()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(calls[calls.length - 1]?.enabled).toBe(false)
  })
})
