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
    partitions: [] as string[],
    clearStorageData: vi.fn().mockResolvedValue(undefined),
    clearCache: vi.fn().mockResolvedValue(undefined),
  }

  class MockBrowserWindow extends TinyEmitter {
    webContents = new FakeWebContents()
    private destroyed = false

    constructor(_options: unknown) {
      super()
      shared.windows.push(this)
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
    userAgentFallback:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Ditto/1.0.0 Chrome/130.0.0.0 Electron/33.0.0 Safari/537.36",
  },
  BrowserWindow: FakeBrowserWindow,
  session: {
    fromPartition: vi.fn((partition: string) => {
      state.partitions.push(partition)
      return {
        getUserAgent: vi.fn(
          () =>
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Ditto/1.0.0 Chrome/130.0.0.0 Electron/33.0.0 Safari/537.36"
        ),
        setUserAgent: vi.fn(),
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        clearStorageData: state.clearStorageData,
        clearCache: state.clearCache,
        cookies: {
          get: vi.fn(async () => state.cookies),
        },
      }
    }),
  },
}))

import { signInToGoogleMessages } from "./googleMessagesSignIn"

describe("signInToGoogleMessages", () => {
  beforeEach(() => {
    state.cookies = []
    state.windows = []
    state.partitions = []
    state.clearStorageData.mockClear()
    state.clearCache.mockClear()
  })

  it("settles as failed immediately on a permanent main-frame did-fail-load", async () => {
    const promise = signInToGoogleMessages()
    const win = state.windows[0]
    expect(win).toBeDefined()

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

  it("ignores ERR_ABORTED and subframe load errors and completes when cookies arrive", async () => {
    const promise = signInToGoogleMessages()
    const win = state.windows[0]
    expect(win).toBeDefined()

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
})
