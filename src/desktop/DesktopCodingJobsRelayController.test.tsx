import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  DesktopCodingJobsEvent,
  DittoDesktopCodingJobsAPI,
} from "@/types/desktop"

const [mockUser, setMockUser] = createSignal<{
  uid: string
  getIdToken: () => Promise<string>
} | null>(null)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser }),
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.heyditto.ai",
}))

import DesktopCodingJobsRelayController from "./DesktopCodingJobsRelayController"

function makeApi({ enabled = true, connected = true } = {}) {
  let listener: ((event: DesktopCodingJobsEvent) => void) | null = null
  const state = { enabled, connected }
  const api = {
    status: vi.fn(),
    setEnabled: vi.fn(),
    link: vi.fn(async () => ({
      ok: true as const,
      value: {
        enabled: state.enabled,
        connected: state.enabled && state.connected,
      },
    })),
    unlink: vi.fn(async () => ({
      ok: true as const,
      value: { connected: false },
    })),
    cancel: vi.fn(),
    job: vi.fn(),
    onEvent: vi.fn((callback: (event: DesktopCodingJobsEvent) => void) => {
      listener = callback
      return () => {
        listener = null
      }
    }),
  }
  window.dittoDesktop = {
    platform: "electron",
    codingJobs: api as unknown as DittoDesktopCodingJobsAPI,
  } as never
  return {
    api,
    state,
    emit: (event: DesktopCodingJobsEvent) => listener?.(event),
    listening: () => listener !== null,
  }
}

/** Lets the token promise and the link promise settle. */
async function flush() {
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
}

describe("DesktopCodingJobsRelayController", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setMockUser(null)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    delete window.dittoDesktop
  })

  it("links the signed-in account with its ID token and API base", async () => {
    const { api } = makeApi()
    setMockUser({ uid: "u-1", getIdToken: vi.fn(async () => "token-1") })
    render(() => <DesktopCodingJobsRelayController />)
    await flush()
    expect(api.link).toHaveBeenCalledWith(
      "u-1",
      "token-1",
      "https://api.heyditto.ai"
    )
  })

  it("unlinks that account on sign-out and stops listening", async () => {
    const { api, listening } = makeApi()
    setMockUser({ uid: "u-1", getIdToken: vi.fn(async () => "token-1") })
    render(() => <DesktopCodingJobsRelayController />)
    await flush()
    expect(listening()).toBe(true)

    setMockUser(null)
    await flush()
    expect(api.unlink).toHaveBeenCalledWith("u-1")
    expect(listening()).toBe(false)
  })

  it("relinks with a refreshed token while the opt-in is on", async () => {
    const { api } = makeApi()
    let token = "token-1"
    setMockUser({ uid: "u-1", getIdToken: vi.fn(async () => token) })
    render(() => <DesktopCodingJobsRelayController />)
    await flush()
    expect(api.link).toHaveBeenCalledTimes(1)

    token = "token-2"
    await vi.advanceTimersByTimeAsync(30_000)
    expect(api.link).toHaveBeenLastCalledWith(
      "u-1",
      "token-2",
      "https://api.heyditto.ai"
    )
  })

  it("stays idle while the opt-in is off, then links when the setting changes", async () => {
    const { api, state, emit } = makeApi({ enabled: false })
    setMockUser({ uid: "u-1", getIdToken: vi.fn(async () => "token-1") })
    render(() => <DesktopCodingJobsRelayController />)
    await flush()
    expect(api.link).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(120_000)
    expect(api.link).toHaveBeenCalledTimes(1)

    state.enabled = true
    emit({ type: "settings" })
    await flush()
    expect(api.link).toHaveBeenCalledTimes(2)
  })

  it("reconnects with backoff after the relay disconnects", async () => {
    const { api, state, emit } = makeApi()
    setMockUser({ uid: "u-1", getIdToken: vi.fn(async () => "token-1") })
    render(() => <DesktopCodingJobsRelayController />)
    await flush()
    expect(api.link).toHaveBeenCalledTimes(1)

    state.connected = false
    emit({ type: "relay", connected: false })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(api.link).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2_500)
    expect(api.link).toHaveBeenCalledTimes(2)
  })

  it("does not retry a call the shell refused", async () => {
    const { api } = makeApi()
    api.link.mockResolvedValue({ ok: false, code: "unauthorized" } as never)
    setMockUser({ uid: "u-1", getIdToken: vi.fn(async () => "token-1") })
    render(() => <DesktopCodingJobsRelayController />)
    await flush()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(api.link).toHaveBeenCalledTimes(1)
  })

  it("never links a previous account after a switch", async () => {
    const { api } = makeApi()
    let resolveToken: (token: string) => void = () => {}
    setMockUser({
      uid: "u-1",
      getIdToken: () =>
        new Promise<string>((resolve) => {
          resolveToken = resolve
        }),
    })
    render(() => <DesktopCodingJobsRelayController />)
    await flush()
    setMockUser({ uid: "u-2", getIdToken: vi.fn(async () => "token-2") })
    await flush()
    resolveToken("token-1")
    await flush()
    expect(api.link).not.toHaveBeenCalledWith(
      "u-1",
      expect.anything(),
      expect.anything()
    )
    expect(api.link).toHaveBeenCalledWith(
      "u-2",
      "token-2",
      "https://api.heyditto.ai"
    )
    expect(api.unlink).toHaveBeenCalledWith("u-1")
  })
})
