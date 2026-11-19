import { createRequire } from "node:module"
import { beforeEach, describe, expect, it, vi } from "vitest"

const electron = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const invoked: unknown[][] = []
  const sent: unknown[][] = []
  const appListeners = new Map<string, ((...args: unknown[]) => unknown)[]>()
  return {
    handlers,
    appListeners,
    quit: vi.fn(),
    invoked,
    sent,
    ipcMain: {
      handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
        handlers.set(channel, fn),
    },
    ipcRenderer: {
      invoke: async (...args: unknown[]) => {
        invoked.push(args)
        return { ok: true, value: true }
      },
      send: (...args: unknown[]) => sent.push(args),
      on: () => {},
    },
  }
})

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    on: (event: string, fn: (...args: unknown[]) => unknown) =>
      electron.appListeners.set(event, [
        ...(electron.appListeners.get(event) ?? []),
        fn,
      ]),
    quit: electron.quit,
    getPath: () => "/nonexistent",
    getAppPath: () => "/nonexistent",
  },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  globalShortcut: { unregisterAll: vi.fn() },
  ipcMain: electron.ipcMain,
  ipcRenderer: electron.ipcRenderer,
  Notification: class {},
  powerMonitor: { on: vi.fn() },
}))

const { OPERATIONS } = createRequire(import.meta.url)(
  "./runtime/computer-live-host.cjs"
) as { OPERATIONS: readonly string[] }

describe("Computer Use and Live preload", () => {
  beforeEach(() => {
    electron.invoked.length = 0
    electron.sent.length = 0
  })

  it("exposes only the enumerated operations, each on the one channel", async () => {
    const { computerLivePreload } = await import("./preloadComputerLive")
    expect(Object.isFrozen(computerLivePreload)).toBe(true)
    expect(Object.keys(computerLivePreload).sort()).toEqual([
      "liveClientContext",
      "liveStatus",
      "liveStop",
      "liveToggle",
      "liveTokenReply",
      "onEvent",
      "openSetup",
      "revoke",
      "setAvailable",
      "status",
    ])
    await computerLivePreload.status()
    await computerLivePreload.setAvailable(true)
    await computerLivePreload.openSetup()
    await computerLivePreload.revoke()
    await computerLivePreload.liveToggle()
    await computerLivePreload.liveStatus()
    await computerLivePreload.liveStop()
    await computerLivePreload.liveTokenReply("id", { token: "t" })
    const operations = electron.invoked.map(([channel, operation]) => {
      expect(channel).toBe("desktop:computer-live")
      return operation
    })
    expect([...operations].sort()).toEqual([...OPERATIONS].sort())
  })

  it("normalizes what crosses the bridge", async () => {
    const { computerLivePreload } = await import("./preloadComputerLive")
    await computerLivePreload.setAvailable("yes" as unknown as boolean)
    await computerLivePreload.liveTokenReply("id", {
      token: 42 as unknown as string,
      error: "x".repeat(500),
    })
    expect(electron.invoked).toEqual([
      ["desktop:computer-live", "set-available", false],
      ["desktop:computer-live", "live-token", "id", { error: "x".repeat(300) }],
    ])
    computerLivePreload.liveClientContext({ route: "/" })
    expect(electron.sent).toEqual([
      ["ditto-live:client-context", { route: "/" }],
    ])
  })
})

describe("Computer Use and Live main registration", () => {
  it("refuses untrusted senders and starts nothing before the flag", async () => {
    const { registerComputerLive, COMPUTER_LIVE_CHANNEL } =
      await import("./computerLive")
    const nativeRequire = vi.fn()
    let trusted = false
    registerComputerLive({
      desktopMainDir: "/nonexistent",
      nativeRequire,
      trustedSender: () => trusted,
      isAppContents: () => true,
      logError: () => {},
    })
    const handler = electron.handlers.get(COMPUTER_LIVE_CHANNEL)!
    for (const operation of [...OPERATIONS, "enable"])
      expect(await handler({}, operation, true)).toEqual({
        ok: false,
        code: "unauthorized",
      })
    trusted = true
    expect(await handler({}, "status")).toMatchObject({
      ok: true,
      value: { available: false, computer: { enabled: false } },
    })
    for (const operation of OPERATIONS.filter(
      (operation) => operation !== "status"
    ))
      expect(await handler({}, operation, false)).toEqual({
        ok: false,
        code: "unavailable",
      })
    expect(nativeRequire).not.toHaveBeenCalled()
  })

  it("drains the host before quitting and asks to quit again afterwards", async () => {
    const { registerComputerLive, COMPUTER_LIVE_CHANNEL } =
      await import("./computerLive")
    electron.appListeners.clear()
    let finishClose: () => void = () => {}
    const host = {
      handle: vi.fn(async () => ({ ok: true, value: {} })),
      stop: vi.fn(),
      close: vi.fn(
        () => new Promise<void>((resolve) => (finishClose = resolve))
      ),
    }
    registerComputerLive({
      desktopMainDir: "/nonexistent",
      nativeRequire: () => ({ createComputerLiveHost: () => host }),
      trustedSender: () => true,
      isAppContents: () => true,
      logError: () => {},
    })
    await electron.handlers.get(COMPUTER_LIVE_CHANNEL)!(
      {},
      "set-available",
      true
    )
    expect(electron.appListeners.has("before-quit")).toBe(false)
    const [willQuit] = electron.appListeners.get("will-quit")!
    const event = { preventDefault: vi.fn() }
    willQuit(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(host.close).toHaveBeenCalledTimes(1)
    // The drain is in progress: IPC is refused and nothing has quit yet.
    expect(
      await electron.handlers.get(COMPUTER_LIVE_CHANNEL)!({}, "status")
    ).toEqual({ ok: false, code: "unauthorized" })
    expect(electron.quit).not.toHaveBeenCalled()
    const early = { preventDefault: vi.fn() }
    willQuit(early)
    expect(early.preventDefault).toHaveBeenCalledOnce()
    finishClose()
    for (let i = 0; i < 5; i++) await Promise.resolve()
    expect(electron.quit).not.toHaveBeenCalled()
    await new Promise((resolve) => setImmediate(resolve))
    // Electron drops a quit requested while will-quit is still unwinding.
    expect(electron.quit).toHaveBeenCalledTimes(1)
    const second = { preventDefault: vi.fn() }
    willQuit(second)
    expect(second.preventDefault).not.toHaveBeenCalled()
  })
})
