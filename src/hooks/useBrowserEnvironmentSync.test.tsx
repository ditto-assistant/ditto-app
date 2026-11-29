import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { BrowserEnvironmentSync } from "./useBrowserEnvironmentSync"
import type { ClientBrowserEnvironment } from "@/lib/browserEnvironment"

const mocks = vi.hoisted(() => {
  const state = {
    user: () => ({ uid: "user-1" }) as { uid: string } | null,
    setUser: (_u: { uid: string } | null) => {},
    env: {
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      platform: "macOS",
      arch: "arm",
      bitness: "64",
      locale: "en-US",
      acceptLanguage: "en-US,en;q=0.9",
      timezone: "America/New_York",
    } as ClientBrowserEnvironment,
  }
  return {
    state,
    collectWebBrowserEnvironment: vi.fn(async () => state.env),
    syncClientBrowserEnvironment: vi.fn(async () => {}),
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.state.user() }),
}))

vi.mock("@/lib/browserEnvironment", () => ({
  collectWebBrowserEnvironment: mocks.collectWebBrowserEnvironment,
  syncClientBrowserEnvironment: mocks.syncClientBrowserEnvironment,
}))

describe("BrowserEnvironmentSync", () => {
  beforeEach(() => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "user-1",
    })
    mocks.state.user = user
    mocks.state.setUser = setUser
    mocks.state.env = {
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      platform: "macOS",
      arch: "arm",
      bitness: "64",
      locale: "en-US",
      acceptLanguage: "en-US,en;q=0.9",
      timezone: "America/New_York",
    }
    mocks.collectWebBrowserEnvironment.mockClear()
    mocks.syncClientBrowserEnvironment.mockReset()
    mocks.syncClientBrowserEnvironment.mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanup()
  })

  it("syncs browser environment once on sign-in for Web/PWA sessions", async () => {
    render(() => <BrowserEnvironmentSync />)
    await waitFor(() =>
      expect(mocks.syncClientBrowserEnvironment).toHaveBeenCalledTimes(1)
    )
    expect(mocks.syncClientBrowserEnvironment).toHaveBeenCalledWith(
      mocks.state.env
    )

    // Returning to the tab with unchanged metadata does not duplicate PUTs.
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
    document.dispatchEvent(new Event("visibilitychange"))
    await waitFor(() =>
      expect(mocks.collectWebBrowserEnvironment).toHaveBeenCalledTimes(2)
    )
    expect(mocks.syncClientBrowserEnvironment).toHaveBeenCalledTimes(1)
  })

  it("re-syncs when timezone changes or user switches accounts", async () => {
    render(() => <BrowserEnvironmentSync />)
    await waitFor(() =>
      expect(mocks.syncClientBrowserEnvironment).toHaveBeenCalledTimes(1)
    )

    mocks.state.env = {
      ...mocks.state.env,
      timezone: "Europe/London",
      locale: "en-GB",
    }
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
    document.dispatchEvent(new Event("visibilitychange"))
    await waitFor(() =>
      expect(mocks.syncClientBrowserEnvironment).toHaveBeenCalledTimes(2)
    )

    mocks.state.setUser({ uid: "user-2" })
    flush()
    await waitFor(() =>
      expect(mocks.syncClientBrowserEnvironment).toHaveBeenCalledTimes(3)
    )
  })

  it("queues a visibility sync while an upload is in flight and cleans up on unmount", async () => {
    let resolveFirst!: () => void
    mocks.syncClientBrowserEnvironment
      .mockImplementationOnce(
        () =>
          new Promise<void>((r) => {
            resolveFirst = r
          })
      )
      .mockResolvedValue(undefined)

    const { unmount } = render(() => <BrowserEnvironmentSync />)
    await waitFor(() =>
      expect(mocks.syncClientBrowserEnvironment).toHaveBeenCalledTimes(1)
    )

    // Change env and trigger visibilitychange while first upload is still pending.
    mocks.state.env = {
      ...mocks.state.env,
      timezone: "Asia/Tokyo",
      locale: "ja-JP",
    }
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
    document.dispatchEvent(new Event("visibilitychange"))

    resolveFirst()
    await waitFor(() =>
      expect(mocks.syncClientBrowserEnvironment).toHaveBeenCalledTimes(2)
    )
    expect(mocks.syncClientBrowserEnvironment).toHaveBeenLastCalledWith(
      mocks.state.env
    )

    // After unmount, visibilitychange no longer triggers sync.
    unmount()
    mocks.state.env = { ...mocks.state.env, timezone: "Australia/Sydney" }
    document.dispatchEvent(new Event("visibilitychange"))
    await Promise.resolve()
    expect(mocks.syncClientBrowserEnvironment).toHaveBeenCalledTimes(2)
  })
})
