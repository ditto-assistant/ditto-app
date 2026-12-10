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

  it("serializes IPC writes so an in-flight enable cannot overtake a disable kill switch", async () => {
    let schedulerState = false
    let releaseEnable!: () => void
    const enableGate = new Promise<void>((resolve) => {
      releaseEnable = resolve
    })
    const appliedOrder: boolean[] = []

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
        if (enabled) {
          await enableGate
        }
        schedulerState = enabled
        appliedOrder.push(enabled)
        return { ok: true as const, enabled }
      }
    )

    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      instagramWrite: {
        execute: vi.fn(),
        setFeatureEnabled,
      },
    }

    setTestFlags({
      instagram_local_auth: true,
      instagram_write_tools: true,
    })
    render(() => <DesktopInstagramSchedulerController />)
    flush()
    await vi.advanceTimersByTimeAsync(0)
    // Enable IPC is now dispatched and waiting on main-process flag verification.
    expect(setFeatureEnabled).toHaveBeenCalledTimes(1)

    // Turn kill switch OFF while enable IPC is still in flight.
    setTestFlags({
      instagram_local_auth: true,
      instagram_write_tools: false,
    })
    flush()
    await vi.advanceTimersByTimeAsync(0)
    // Disable must NOT overtake the in-flight enable; it waits in the serialized loop.
    expect(setFeatureEnabled).toHaveBeenCalledTimes(1)

    // Once the in-flight enable finishes, the controller immediately applies disable last.
    releaseEnable()
    await vi.advanceTimersByTimeAsync(0)
    expect(appliedOrder).toEqual([true, false])
    expect(schedulerState).toBe(false)
  })

  it("does not let a pending token fetch block the disable kill switch", async () => {
    mockGetIdToken.mockImplementationOnce(
      () => new Promise<string>(() => undefined)
    )

    const calls: Array<{ enabled: boolean }> = []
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
        calls.push({ enabled })
        return { ok: true as const, enabled }
      }
    )

    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      instagramWrite: {
        execute: vi.fn(),
        setFeatureEnabled,
      },
    }

    setTestFlags({
      instagram_local_auth: true,
      instagram_write_tools: true,
    })
    render(() => <DesktopInstagramSchedulerController />)
    flush()
    await vi.advanceTimersByTimeAsync(0)
    // Enable is still waiting on getIdToken(); no IPC sent yet.
    expect(calls).toEqual([])

    // Turn the kill switch OFF while getIdToken() remains unresolved.
    setTestFlags({
      instagram_local_auth: true,
      instagram_write_tools: false,
    })
    flush()
    await vi.advanceTimersByTimeAsync(0)
    // Stale enable is skipped and disable IPC is dispatched without waiting for getIdToken().
    expect(calls).toEqual([{ enabled: false }])
  })

  it("does not dispatch a tokenless enable when token acquisition times out and retries once a token is available", async () => {
    mockGetIdToken.mockImplementationOnce(
      () => new Promise<string>(() => undefined)
    )

    const calls: Array<{ enabled: boolean; bearerToken?: string }> = []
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
        return { ok: true as const, enabled }
      }
    )

    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      instagramWrite: {
        execute: vi.fn(),
        setFeatureEnabled,
      },
    }

    setTestFlags({
      instagram_local_auth: true,
      instagram_write_tools: true,
    })
    render(() => <DesktopInstagramSchedulerController />)
    flush()
    // Advance past the 5s auth token timeout; no tokenless enable IPC should fire.
    await vi.advanceTimersByTimeAsync(5_000)
    expect(calls).toEqual([])

    // Once the 2s retry fires, the next getIdToken() succeeds and enables with bearerToken.
    await vi.advanceTimersByTimeAsync(2_000)
    expect(calls).toEqual([
      { enabled: true, bearerToken: "fake-firebase-id-token" },
    ])
  })
})
