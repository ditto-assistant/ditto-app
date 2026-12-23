// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"

const { FakeBrowserWindow, state } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void

  class TinyEmitter {
    private listeners = new Map<string, Set<Listener>>()

    on(event: string, listener: Listener) {
      let set = this.listeners.get(event)
      if (!set) {
        set = new Set()
        this.listeners.set(event, set)
      }
      set.add(listener)
      return this
    }

    once(event: string, listener: Listener) {
      const wrapped: Listener = (...args) => {
        this.listeners.get(event)?.delete(wrapped)
        listener(...args)
      }
      return this.on(event, wrapped)
    }

    removeListener(event: string, listener: Listener) {
      this.listeners.get(event)?.delete(listener)
      return this
    }

    emit(event: string, ...args: unknown[]) {
      for (const listener of [...(this.listeners.get(event) ?? [])]) {
        listener(...args)
      }
      return true
    }
  }

  class FakeWebContents extends TinyEmitter {
    setWindowOpenHandler = vi.fn()
  }

  const shared = {
    cookies: [] as Array<{ name: string; value: string; domain?: string }>,
    windows: [] as InstanceType<typeof MockBrowserWindow>[],
    windowWaiters: [] as Array<
      (win: InstanceType<typeof MockBrowserWindow>) => void
    >,
    partitions: [] as string[],
    userAgents: [] as string[],
    beforeSendHandlers: [] as Array<
      (
        details: { requestHeaders: Record<string, string> },
        callback: (res: { requestHeaders: Record<string, string> }) => void
      ) => void
    >,
    clearStorageData: vi.fn().mockResolvedValue(undefined),
    clearCache: vi.fn().mockResolvedValue(undefined),
    openExternal: vi.fn().mockResolvedValue(undefined),
  }

  class MockBrowserWindow extends TinyEmitter {
    webContents = new FakeWebContents()
    private destroyed = false

    constructor(_options: unknown) {
      super()
      shared.windows.push(this)
      const waiter = shared.windowWaiters.shift()
      waiter?.(this)
    }

    setMenuBarVisibility = vi.fn()
    loadURL = vi.fn().mockResolvedValue(undefined)
    isDestroyed = () => this.destroyed
    close = vi.fn(() => {
      this.destroyed = true
      this.emit("closed")
    })
  }

  return { FakeBrowserWindow: MockBrowserWindow, state: shared }
})

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    userAgentFallback:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Ditto/1.0.0 Chrome/130.0.0.0 Electron/33.0.0 Safari/537.36",
  },
  BrowserWindow: FakeBrowserWindow,
  shell: {
    openExternal: state.openExternal,
  },
  session: {
    fromPartition: vi.fn((partition: string) => {
      state.partitions.push(partition)
      return {
        getUserAgent: vi.fn(
          () =>
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Ditto/1.0.0 Chrome/130.0.0.0 Electron/33.0.0 Safari/537.36"
        ),
        setUserAgent: vi.fn((ua: string) => {
          state.userAgents.push(ua)
        }),
        webRequest: {
          onBeforeSendHeaders: vi.fn((handler) => {
            state.beforeSendHandlers.push(handler)
          }),
        },
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        on: vi.fn(),
        removeListener: vi.fn(),
        clearStorageData: state.clearStorageData,
        clearCache: state.clearCache,
        cookies: {
          get: vi.fn(async () => state.cookies),
        },
      }
    }),
  },
}))

import {
  cancelGoogleMessagesSignIn,
  signInToGoogleMessages,
} from "./googleMessagesSignIn"

describe("signInToGoogleMessages", () => {
  const waitForNextWindow = () =>
    new Promise<InstanceType<typeof FakeBrowserWindow>>((resolve) => {
      state.windowWaiters.push(resolve)
    })

  beforeEach(() => {
    cancelGoogleMessagesSignIn("closed")
    state.cookies = []
    state.windows = []
    state.windowWaiters = []
    state.partitions = []
    state.userAgents = []
    state.beforeSendHandlers = []
    state.clearStorageData.mockClear()
    state.clearCache.mockClear()
    state.openExternal.mockClear()
  })

  it("prefers an installed desktop browser and does not open an Electron window when it completes", async () => {
    const runIsolatedBrowser = vi.fn().mockResolvedValue({
      status: "completed" as const,
      result: {
        ok: true as const,
        cookies: {
          SID: "sid",
          HSID: "hsid",
          SSID: "ssid",
          APISID: "apisid",
          SAPISID: "sapisid",
          OSID: "osid",
        },
      },
    })

    const result = await signInToGoogleMessages({
      findBrowsers: () => ["/Applications/Google Chrome.app/.../Google Chrome"],
      runIsolatedBrowser,
    })

    expect(result).toEqual({
      ok: true,
      cookies: {
        SID: "sid",
        HSID: "hsid",
        SSID: "ssid",
        APISID: "apisid",
        SAPISID: "sapisid",
        OSID: "osid",
      },
    })
    expect(runIsolatedBrowser).toHaveBeenCalledTimes(1)
    expect(runIsolatedBrowser).toHaveBeenCalledWith(
      expect.objectContaining({ privateWindow: true })
    )
    expect(state.windows).toHaveLength(0)
  })

  it("falls back to the hardened Electron window when installed browsers fail to launch", async () => {
    const runIsolatedBrowser = vi.fn().mockResolvedValue({
      status: "launch-failed" as const,
    })

    const nextWindow = waitForNextWindow()
    const promise = signInToGoogleMessages({
      findBrowsers: () => ["/fake/broken-chrome"],
      runIsolatedBrowser,
    })

    const win = await nextWindow

    expect(state.userAgents[0]).toContain("Firefox/")
    expect(state.beforeSendHandlers).toHaveLength(1)
    let forwardedHeaders: Record<string, string> = {}
    state.beforeSendHandlers[0](
      {
        requestHeaders: {
          "Sec-CH-UA": '"Chromium";v="145"',
          "sec-ch-ua-platform": '"macOS"',
          Accept: "text/html",
        },
      },
      ({ requestHeaders }) => {
        forwardedHeaders = requestHeaders
      }
    )
    expect(forwardedHeaders).toEqual({ Accept: "text/html" })

    win.webContents.emit(
      "did-fail-load",
      {},
      -105,
      "ERR_NAME_NOT_RESOLVED",
      "https://accounts.google.com/",
      true
    )

    await expect(promise).resolves.toEqual({ ok: false, code: "failed" })
    expect(win.close).toHaveBeenCalledTimes(1)
    expect(state.clearStorageData).toHaveBeenCalledTimes(1)
  })

  it("ignores ERR_ABORTED and subframe load errors in the Electron fallback and completes when cookies arrive", async () => {
    const nextWindow = waitForNextWindow()
    const promise = signInToGoogleMessages({
      findBrowsers: () => [],
    })
    const win = await nextWindow

    win.webContents.emit(
      "did-fail-load",
      {},
      -3,
      "ERR_ABORTED",
      "https://accounts.google.com/",
      true
    )
    win.webContents.emit(
      "did-fail-load",
      {},
      -105,
      "ERR_NAME_NOT_RESOLVED",
      "https://accounts.google.com/subframe",
      false
    )

    state.cookies = [
      { name: "SID", value: "sid", domain: ".google.com" },
      { name: "HSID", value: "hsid", domain: ".google.com" },
      { name: "SSID", value: "ssid", domain: ".google.com" },
      { name: "APISID", value: "apisid", domain: ".google.com" },
      { name: "SAPISID", value: "sapisid", domain: ".google.com" },
      { name: "OSID", value: "osid", domain: "messages.google.com" },
    ]
    win.webContents.emit("did-finish-load")

    await expect(promise).resolves.toEqual({
      ok: true,
      cookies: {
        SID: "sid",
        HSID: "hsid",
        SSID: "ssid",
        APISID: "apisid",
        SAPISID: "sapisid",
        OSID: "osid",
      },
    })
  })

  it("keeps its dedicated isolated-browser and Electron cookie-capture path untouched and never uses shell.openExternal", async () => {
    const runIsolatedBrowser = vi.fn().mockResolvedValue({
      status: "completed" as const,
      result: {
        ok: true as const,
        cookies: {
          SID: "sid",
          HSID: "hsid",
          SSID: "ssid",
          APISID: "apisid",
          SAPISID: "sapisid",
          OSID: "osid",
        },
      },
    })

    const isolatedResult = await signInToGoogleMessages({
      findBrowsers: () => ["/Applications/Google Chrome.app/.../Google Chrome"],
      runIsolatedBrowser,
    })
    expect(isolatedResult.ok).toBe(true)
    expect(runIsolatedBrowser).toHaveBeenCalledTimes(1)
    expect(state.openExternal).not.toHaveBeenCalled()

    const nextWindow = waitForNextWindow()
    const fallbackPromise = signInToGoogleMessages({
      findBrowsers: () => [],
    })
    const win = await nextWindow
    expect(win.loadURL).toHaveBeenCalledWith(
      expect.stringContaining(
        "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config"
      )
    )
    expect(state.partitions[0]).toMatch(/^ditto-google-messages-sign-in-/)
    expect(state.openExternal).not.toHaveBeenCalled()

    win.close()
    await expect(fallbackPromise).resolves.toEqual({
      ok: false,
      code: "closed",
    })
  })
})
