import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  DesktopEgressTunnelStatus,
  DittoDesktopEgressTunnelAPI,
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

import DesktopEgressController from "./DesktopEgressController"
import { collectWebBrowserEnvironment } from "@/lib/browserEnvironment"

function makeStatus(
  patch: Partial<DesktopEgressTunnelStatus> = {}
): DesktopEgressTunnelStatus {
  return {
    enabled: true,
    state: "connected",
    connected: true,
    replaced: false,
    activeStreams: 0,
    totalStreams: 0,
    bytesSent: 0,
    bytesReceived: 0,
    timezone: "America/New_York",
    locale: "en-US",
    platform: "macOS",
    ...patch,
  }
}

describe("DesktopEgressController", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    setMockUser(null)
    delete window.dittoDesktop
    vi.useRealTimers()
  })

  it("uses exponential backoff on disconnects and stops reconnecting when replaced (4409)", async () => {
    let statusCb: ((st: DesktopEgressTunnelStatus) => void) | undefined
    const link = vi.fn(async () => ({
      ok: true as const,
      value: makeStatus({ connected: true }),
    }))
    const unlink = vi.fn(async () => ({
      ok: true as const,
      value: makeStatus({ connected: false, state: "disconnected" }),
    }))
    const refreshEnv = vi.fn(async () => ({
      ok: true as const,
      value: makeStatus({ connected: true }),
    }))
    const api = {
      status: vi.fn(async () => ({ ok: true as const, value: makeStatus() })),
      setEnabled: vi.fn(async () => ({
        ok: true as const,
        value: makeStatus(),
      })),
      link,
      unlink,
      refreshEnv,
      onStatus: vi.fn((cb: (st: DesktopEgressTunnelStatus) => void) => {
        statusCb = cb
        return () => {
          statusCb = undefined
        }
      }),
    }
    window.dittoDesktop = {
      egressTunnel: api as unknown as DittoDesktopEgressTunnelAPI,
    } as never

    setMockUser({ uid: "u-1", getIdToken: async () => "jwt-token" })
    render(() => <DesktopEgressController />)
    await Promise.resolve()
    await Promise.resolve()
    expect(link).toHaveBeenCalledTimes(1)

    // Disconnected triggers backoff (not immediate tight-loop reconnect).
    statusCb?.(makeStatus({ connected: false, state: "disconnected" }))
    await Promise.resolve()
    expect(link).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1_500)
    expect(link).toHaveBeenCalledTimes(2)

    // Replaced (CloseCodeReplaced 4409) stops all further reconnects permanently.
    statusCb?.(
      makeStatus({ connected: false, state: "disconnected", replaced: true })
    )
    await vi.advanceTimersByTimeAsync(120_000)
    expect(link).toHaveBeenCalledTimes(2)
  })

  it("refreshes environment on browser online event when already connected", async () => {
    let statusCb: ((st: DesktopEgressTunnelStatus) => void) | undefined
    const refreshEnv = vi.fn(async () => ({
      ok: true as const,
      value: makeStatus({ connected: true }),
    }))
    const api = {
      status: vi.fn(async () => ({ ok: true as const, value: makeStatus() })),
      setEnabled: vi.fn(async () => ({
        ok: true as const,
        value: makeStatus(),
      })),
      link: vi.fn(async () => ({ ok: true as const, value: makeStatus() })),
      unlink: vi.fn(async () => ({ ok: true as const, value: makeStatus() })),
      refreshEnv,
      onStatus: vi.fn((cb: (st: DesktopEgressTunnelStatus) => void) => {
        statusCb = cb
        return () => {
          statusCb = undefined
        }
      }),
    }
    window.dittoDesktop = {
      egressTunnel: api as unknown as DittoDesktopEgressTunnelAPI,
    } as never

    setMockUser({ uid: "u-2", getIdToken: async () => "jwt-token" })
    render(() => <DesktopEgressController />)
    await Promise.resolve()
    await Promise.resolve()
    statusCb?.(makeStatus({ connected: true }))

    window.dispatchEvent(new Event("online"))
    await Promise.resolve()
    expect(refreshEnv).toHaveBeenCalledTimes(1)
  })

  it("ignores stale connected link replies older than a newer disconnect status and does not double-advance backoff", async () => {
    let statusCb: ((st: DesktopEgressTunnelStatus) => void) | undefined
    let resolveFirstLink:
      | ((res: { ok: true; value: DesktopEgressTunnelStatus }) => void)
      | undefined
    const link = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<{ ok: true; value: DesktopEgressTunnelStatus }>((r) => {
            resolveFirstLink = r
          })
      )
      .mockImplementation(async () => ({
        ok: true as const,
        value: makeStatus({ seq: 10, connected: true }),
      }))
    const api = {
      status: vi.fn(async () => ({ ok: true as const, value: makeStatus() })),
      setEnabled: vi.fn(async () => ({
        ok: true as const,
        value: makeStatus(),
      })),
      link,
      unlink: vi.fn(async () => ({ ok: true as const, value: makeStatus() })),
      onStatus: vi.fn((cb: (st: DesktopEgressTunnelStatus) => void) => {
        statusCb = cb
        return () => {
          statusCb = undefined
        }
      }),
    }
    window.dittoDesktop = {
      egressTunnel: api as unknown as DittoDesktopEgressTunnelAPI,
    } as never

    setMockUser({ uid: "u-3", getIdToken: async () => "jwt-token" })
    render(() => <DesktopEgressController />)
    await Promise.resolve()
    await Promise.resolve()
    expect(link).toHaveBeenCalledTimes(1)

    // Newer disconnect event arrives before the older connected link reply resolves.
    statusCb?.(makeStatus({ seq: 5, connected: false, state: "disconnected" }))
    // Duplicate disconnect status must not double-advance the 1s initial backoff.
    statusCb?.(makeStatus({ seq: 6, connected: false, state: "disconnected" }))
    resolveFirstLink?.({
      ok: true,
      value: makeStatus({ seq: 2, connected: true }),
    })
    await Promise.resolve()
    await Promise.resolve()

    // 1s (+ <=250ms jitter) timer should still fire because stale seq=2 reply did not mark tunnelConnected=true.
    await vi.advanceTimersByTimeAsync(1_300)
    expect(link).toHaveBeenCalledTimes(2)
  })
})

describe("collectWebBrowserEnvironment", () => {
  it("formats Accept-Language with consistent q-values and collects screen/hardware fields", async () => {
    const origLangs = Object.getOwnPropertyDescriptor(navigator, "languages")
    const origLang = Object.getOwnPropertyDescriptor(navigator, "language")
    const origTouch = Object.getOwnPropertyDescriptor(
      navigator,
      "maxTouchPoints"
    )
    const origCores = Object.getOwnPropertyDescriptor(
      navigator,
      "hardwareConcurrency"
    )
    const origScreen = Object.getOwnPropertyDescriptor(window, "screen")
    const origDpr = Object.getOwnPropertyDescriptor(window, "devicePixelRatio")
    Object.defineProperty(navigator, "languages", {
      value: ["en-US", "fr-FR", "de-DE"],
      configurable: true,
    })
    Object.defineProperty(navigator, "language", {
      value: "en-US",
      configurable: true,
    })
    Object.defineProperty(navigator, "maxTouchPoints", {
      value: 0,
      configurable: true,
    })
    Object.defineProperty(navigator, "hardwareConcurrency", {
      value: 10,
      configurable: true,
    })
    Object.defineProperty(window, "screen", {
      value: {
        width: 1728,
        height: 1117,
        availWidth: 1728,
        availHeight: 1080,
        colorDepth: 30,
      },
      configurable: true,
    })
    Object.defineProperty(window, "devicePixelRatio", {
      value: 2,
      configurable: true,
    })
    try {
      const env = await collectWebBrowserEnvironment()
      expect(env.acceptLanguage).toBe("en-US,en;q=0.9,fr-FR;q=0.8,de-DE;q=0.7")
      expect(env.maxTouchPoints).toBe(0)
      expect(env.hardwareConcurrency).toBe(10)
      expect(env.screenWidth).toBe(1728)
      expect(env.availHeight).toBe(1080)
      expect(env.devicePixelRatio).toBe(2)
      expect(env.colorDepth).toBe(30)
    } finally {
      if (origLangs) Object.defineProperty(navigator, "languages", origLangs)
      if (origLang) Object.defineProperty(navigator, "language", origLang)
      if (origTouch) {
        Object.defineProperty(navigator, "maxTouchPoints", origTouch)
      }
      if (origCores) {
        Object.defineProperty(navigator, "hardwareConcurrency", origCores)
      }
      if (origScreen) Object.defineProperty(window, "screen", origScreen)
      if (origDpr) Object.defineProperty(window, "devicePixelRatio", origDpr)
    }
  })
})
