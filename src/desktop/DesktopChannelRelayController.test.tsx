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
})
