import { createSignal } from "solid-js"
import { render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChannelEvent } from "@/types/desktopChannels"
import DesktopChannelRelayController from "./DesktopChannelRelayController"

const [user, setUser] = createSignal<{
  uid: string
  getIdToken: () => Promise<string>
} | null>(null)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user }),
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.heyditto.ai",
}))

describe("DesktopChannelRelayController", () => {
  afterEach(() => {
    setUser(null)
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("links on sign-in, refreshes on discord connection events, and unlinks on sign-out", async () => {
    let listener: ((event: ChannelEvent) => void) | undefined
    const link = vi
      .fn()
      .mockResolvedValue({ connected: true, leaseID: "lease-1" })
    const unlink = vi.fn().mockResolvedValue({ connected: false, leaseID: "" })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      channels: {
        channelRelayLink: link,
        channelRelayUnlink: unlink,
        onChannelEvent: (cb: (event: ChannelEvent) => void) => {
          listener = cb
          return () => {
            listener = undefined
          }
        },
      },
    }

    setUser({ uid: "owner-1", getIdToken: async () => "token-1" })
    const view = render(() => <DesktopChannelRelayController />)
    await Promise.resolve()
    await Promise.resolve()

    expect(link).toHaveBeenCalledWith(
      "owner-1",
      "token-1",
      "https://api.heyditto.ai"
    )

    listener?.({ service: "discord", event: "connection.ready" })
    await Promise.resolve()
    await Promise.resolve()
    expect(link).toHaveBeenCalledTimes(2)

    setUser(null)
    await Promise.resolve()
    expect(unlink).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it("does not activate an old account when getIdToken resolves after sign-out", async () => {
    let resolveToken!: (token: string) => void
    const link = vi
      .fn()
      .mockResolvedValue({ connected: true, leaseID: "lease-1" })
    const unlink = vi.fn().mockResolvedValue({ connected: false, leaseID: "" })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      channels: {
        channelRelayLink: link,
        channelRelayUnlink: unlink,
      },
    }

    setUser({
      uid: "owner-old",
      getIdToken: () =>
        new Promise((resolve) => {
          resolveToken = resolve
        }),
    })
    const view = render(() => <DesktopChannelRelayController />)
    setUser(null)
    resolveToken("stale-token")
    await Promise.resolve()
    await Promise.resolve()

    expect(link).not.toHaveBeenCalled()
    expect(unlink).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it("backs off on failures and pauses retries while offline", async () => {
    vi.useFakeTimers()
    const origOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine")
    let online = true
    Object.defineProperty(navigator, "onLine", {
      get: () => online,
      configurable: true,
    })
    try {
      const link = vi.fn().mockRejectedValue(new Error("relay disconnected"))
      const unlink = vi
        .fn()
        .mockResolvedValue({ connected: false, leaseID: "" })
      ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
        channels: {
          channelRelayLink: link,
          channelRelayUnlink: unlink,
        },
      }
      setUser({ uid: "owner-backoff", getIdToken: async () => "token-1" })
      const view = render(() => <DesktopChannelRelayController />)
      await Promise.resolve()
      await Promise.resolve()
      expect(link).toHaveBeenCalledTimes(1)

      // First retry after ~2s backoff.
      await vi.advanceTimersByTimeAsync(2_600)
      expect(link).toHaveBeenCalledTimes(2)

      // Going offline halts retries even across multiple minutes.
      online = false
      window.dispatchEvent(new Event("offline"))
      await vi.advanceTimersByTimeAsync(180_000)
      expect(link).toHaveBeenCalledTimes(2)

      // Coming back online reconnects promptly.
      online = true
      window.dispatchEvent(new Event("online"))
      await Promise.resolve()
      await Promise.resolve()
      expect(link).toHaveBeenCalledTimes(3)
      view.unmount()
    } finally {
      if (origOnLine) {
        Object.defineProperty(navigator, "onLine", origOnLine)
      } else {
        delete (navigator as { onLine?: boolean }).onLine
      }
      vi.useRealTimers()
    }
  })

  it("ignores disconnected connection.status events and backs off on resolved ok=false results", async () => {
    vi.useFakeTimers()
    let listener: ((event: ChannelEvent) => void) | undefined
    try {
      const link = vi.fn().mockResolvedValue({ ok: false })
      const unlink = vi
        .fn()
        .mockResolvedValue({ connected: false, leaseID: "" })
      ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
        channels: {
          channelRelayLink: link,
          channelRelayUnlink: unlink,
          onChannelEvent: (cb: (event: ChannelEvent) => void) => {
            listener = cb
            return () => {
              listener = undefined
            }
          },
        },
      }
      setUser({ uid: "owner-ok-false", getIdToken: async () => "token-1" })
      const view = render(() => <DesktopChannelRelayController />)
      await Promise.resolve()
      await Promise.resolve()
      expect(link).toHaveBeenCalledTimes(1)

      // Disconnected connection.status must not bypass exponential backoff.
      listener?.({
        service: "discord",
        event: "connection.status",
        data: { connected: false } as unknown as ChannelEvent["data"],
      })
      await Promise.resolve()
      await Promise.resolve()
      expect(link).toHaveBeenCalledTimes(1)

      // Backoff timer fires after ~2s.
      await vi.advanceTimersByTimeAsync(2_600)
      expect(link).toHaveBeenCalledTimes(2)
      view.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  describe("machine-level connectors, before the grants mirror has loaded", () => {
    const setup = (list: () => Promise<unknown>) => {
      const link = vi
        .fn()
        .mockResolvedValue({ connected: true, leaseID: "lease-1" })
      const unlink = vi
        .fn()
        .mockResolvedValue({ connected: false, leaseID: "" })
      const connectorGrantsList = vi.fn(list)
      ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
        channels: {
          channelRelayLink: link,
          channelRelayUnlink: unlink,
          connectorGrantsList,
        },
      }
      return { link, unlink, connectorGrantsList }
    }
    const settle = async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve()
    }

    it("keeps a granted account's relay when it stops being active", async () => {
      const { unlink, connectorGrantsList } = setup(async () => ({
        enabled: true,
        grants: { "owner-1": ["discord"] },
      }))
      setUser({ uid: "owner-1", getIdToken: async () => "token-1" })
      const view = render(() => <DesktopChannelRelayController />)
      await settle()
      setUser(null)
      await settle()
      expect(connectorGrantsList).toHaveBeenCalledWith(["owner-1"])
      expect(unlink).not.toHaveBeenCalled()
      view.unmount()
    })

    it("unlinks when the shell confirms the account has no grants", async () => {
      const { unlink } = setup(async () => ({ enabled: true, grants: {} }))
      setUser({ uid: "owner-1", getIdToken: async () => "token-1" })
      const view = render(() => <DesktopChannelRelayController />)
      await settle()
      setUser(null)
      await settle()
      expect(unlink).toHaveBeenCalledWith("owner-1")
      view.unmount()
    })

    it("does not unlink an account that became active again while the shell answered", async () => {
      let answer!: (value: unknown) => void
      const { unlink } = setup(
        () =>
          new Promise((resolve) => {
            answer = resolve
          })
      )
      const owner = { uid: "owner-1", getIdToken: async () => "token-1" }
      setUser(owner)
      const view = render(() => <DesktopChannelRelayController />)
      await settle()
      setUser(null)
      await settle()
      setUser(owner)
      await settle()
      answer({ enabled: true, grants: {} })
      await settle()
      expect(unlink).not.toHaveBeenCalled()
      view.unmount()
    })

    it("falls back to unlinking when the shell cannot answer", async () => {
      const { unlink } = setup(async () => {
        throw new Error("shell busy")
      })
      setUser({ uid: "owner-1", getIdToken: async () => "token-1" })
      const view = render(() => <DesktopChannelRelayController />)
      await settle()
      setUser(null)
      await settle()
      expect(unlink).toHaveBeenCalledWith("owner-1")
      view.unmount()
    })
  })
})
