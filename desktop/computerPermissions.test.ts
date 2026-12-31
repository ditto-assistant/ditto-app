import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ComputerServiceLike } from "./computerPermissions"

const electron = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const invoked: unknown[][] = []
  const sent: unknown[][] = []
  const appListeners = new Map<string, ((...args: unknown[]) => unknown)[]>()
  const openExternal = vi.fn(async () => {})
  const showItemInFolder = vi.fn()
  return {
    handlers,
    invoked,
    sent,
    appListeners,
    openExternal,
    showItemInFolder,
    ipcMain: {
      handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
        handlers.set(channel, fn),
    },
    ipcRenderer: {
      invoke: async (...args: unknown[]) => {
        invoked.push(args)
        return { ok: true, value: true }
      },
      on: () => {},
    },
  }
})

vi.mock("electron", () => ({
  app: {
    on: (event: string, fn: (...args: unknown[]) => unknown) =>
      electron.appListeners.set(event, [
        ...(electron.appListeners.get(event) ?? []),
        fn,
      ]),
  },
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: {
          send: (...args: unknown[]) => electron.sent.push(args),
        },
      },
    ],
  },
  ipcMain: electron.ipcMain,
  ipcRenderer: electron.ipcRenderer,
  shell: {
    openExternal: electron.openExternal,
    showItemInFolder: electron.showItemInFolder,
  },
}))

describe("composeComputerUseCapabilities", () => {
  const permissions = {
    accessibility: true,
    screenRecording: true,
    checkedAt: "2026-12-27T00:00:00.000Z",
  }

  it.each([true, false])(
    "reports browser control %s, so the backend never mistakes it for an old build",
    async (browserControlEnabled) => {
      const { composeComputerUseCapabilities } =
        await import("./computerPermissions")
      expect(
        composeComputerUseCapabilities({
          permissions,
          browserControlEnabled,
          autonomousSocialOrigins: [],
        })
      ).toEqual({ ...permissions, browserCdp: browserControlEnabled })
    }
  )
})

describe("Computer Use permissions preload", () => {
  beforeEach(() => {
    electron.invoked.length = 0
  })

  it("exposes only the frozen onboarding operations and normalizes pane names", async () => {
    const { computerPermissionsPreload } =
      await import("./preloadComputerPermissions")
    expect(Object.isFrozen(computerPermissionsPreload)).toBe(true)
    expect(Object.keys(computerPermissionsPreload).sort()).toEqual([
      "check",
      "onStatus",
      "openSystemSettings",
      "restartHelper",
      "revealHelper",
      "setAvailable",
      "status",
    ])
    await computerPermissionsPreload.setAvailable(true)
    await computerPermissionsPreload.status()
    await computerPermissionsPreload.check()
    await computerPermissionsPreload.openSystemSettings("accessibility")
    await computerPermissionsPreload.openSystemSettings("screenRecording")
    await computerPermissionsPreload.openSystemSettings("bad" as never)
    await computerPermissionsPreload.restartHelper()
    await computerPermissionsPreload.revealHelper()
    expect(electron.invoked).toEqual([
      ["desktop:computer-permissions", "set-available", true],
      ["desktop:computer-permissions", "status"],
      ["desktop:computer-permissions", "check"],
      ["desktop:computer-permissions", "open-settings", "accessibility"],
      ["desktop:computer-permissions", "open-settings", "screenRecording"],
      ["desktop:computer-permissions", "open-settings", ""],
      ["desktop:computer-permissions", "restart-helper"],
      ["desktop:computer-permissions", "reveal-helper"],
    ])
  })
})

describe("registerComputerPermissions", () => {
  beforeEach(() => {
    electron.handlers.clear()
    electron.sent.length = 0
    electron.openExternal.mockClear()
    electron.showItemInFolder.mockClear()
  })

  it("refuses untrusted senders and stays lazy until check/open-settings is invoked", async () => {
    const { registerComputerPermissions, COMPUTER_PERMISSIONS_CHANNEL } =
      await import("./computerPermissions")
    const getComputerService = vi.fn()
    let trusted = false
    registerComputerPermissions({
      getComputerService,
      trustedSender: () => trusted,
      isAppContents: () => true,
      logError: () => {},
      platform: "darwin",
    })
    const handler = electron.handlers.get(COMPUTER_PERMISSIONS_CHANNEL)!
    expect(await handler({}, "status")).toEqual({
      ok: false,
      code: "unauthorized",
    })

    trusted = true
    expect(await handler({}, "status")).toEqual({
      ok: false,
      code: "unavailable",
    })
    expect(await handler({}, "set-available", true)).toEqual({
      ok: true,
      value: true,
    })
    const initial = await handler({}, "status")
    expect(initial).toMatchObject({
      ok: true,
      value: {
        supported: true,
        checked: false,
        helperRunning: false,
        accessibility: false,
        screenRecording: false,
      },
    })
    // Reading initial status must never start the helper.
    expect(getComputerService).not.toHaveBeenCalled()
  })

  it("checks permissions, deep-links to System Settings, restarts helper, and reports capability flips", async () => {
    const { registerComputerPermissions, COMPUTER_PERMISSIONS_CHANNEL } =
      await import("./computerPermissions")
    let accessibility = false
    let screenRecording = false
    let running = false
    const enable = vi.fn()
    const svc: ComputerServiceLike & { enable: typeof enable } = {
      paths: {
        app: "/Users/test/Library/Application Support/Ditto/computer-use/abc/Ditto Computer Use.app",
      },
      prepare: vi.fn(async () => {
        running = true
      }),
      status: vi.fn(async () => ({
        enabled: false,
        running,
        accessibility,
        screenRecording,
      })),
      restart: vi.fn(async () => {
        running = true
      }),
      stop: vi.fn(async () => {
        running = false
      }),
      enable,
    }
    const dismiss = vi.fn()
    const showPanel = vi.fn(() => dismiss)
    const reported: ({
      accessibility: boolean
      screenRecording: boolean
      checkedAt: string
    } | null)[] = []
    registerComputerPermissions({
      showPanel,
      getComputerService: () => svc,
      trustedSender: () => true,
      isAppContents: () => true,
      logError: () => {},
      onPermissionsChange: (snap) => reported.push(snap),
      platform: "darwin",
      now: () => new Date("2026-12-03T05:00:00.000Z"),
    })
    const handler = electron.handlers.get(COMPUTER_PERMISSIONS_CHANNEL)!

    // Fails closed while local_computers availability has not been enabled.
    expect(await handler({}, "check")).toEqual({
      ok: false,
      code: "unavailable",
    })
    expect(await handler({}, "set-available", true)).toEqual({
      ok: true,
      value: true,
    })

    // Initial check: both false.
    const checked = await handler({}, "check")
    expect(checked).toEqual({
      ok: true,
      value: {
        supported: true,
        platform: "darwin",
        helperBundleId: "ai.heyditto.computer-use",
        helperRunning: true,
        checked: true,
        accessibility: false,
        screenRecording: false,
        checkedAt: "2026-12-03T05:00:00.000Z",
        error: null,
      },
    })
    expect(reported).toEqual([
      {
        accessibility: false,
        screenRecording: false,
        checkedAt: "2026-12-03T05:00:00.000Z",
      },
    ])

    // Deep-links strictly to the macOS Privacy panes.
    await handler({}, "open-settings", "accessibility")
    expect(electron.openExternal).toHaveBeenCalledWith(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
    )
    await handler({}, "open-settings", "screenRecording")
    expect(electron.openExternal).toHaveBeenCalledWith(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
    )
    expect(await handler({}, "open-settings", "arbitrary")).toEqual({
      ok: false,
      code: "invalid-operation",
    })

    expect(showPanel.mock.calls).toEqual([
      [undefined, "accessibility", svc.paths.app],
      [undefined, "screenRecording", svc.paths.app],
    ])
    expect(dismiss).toHaveBeenCalledTimes(1)

    // Grant both and restart helper → capability callback flips.
    accessibility = true
    screenRecording = true
    const afterRestart = await handler({}, "restart-helper")
    expect(afterRestart).toMatchObject({
      ok: true,
      value: { accessibility: true, screenRecording: true },
    })
    expect(reported).toHaveLength(2)
    expect(reported[1]).toMatchObject({
      accessibility: true,
      screenRecording: true,
    })

    // Revoke Screen Recording → capability callback flips back immediately.
    screenRecording = false
    await handler({}, "check")
    expect(reported).toHaveLength(3)
    expect(reported[2]).toMatchObject({
      accessibility: true,
      screenRecording: false,
    })

    // Degraded probe when helper process is alive reports helperRunning=true, checked=false.
    ;(svc.status as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      enabled: false,
      running: true,
      permissionsChecked: false,
      probeError: true,
      accessibility: false,
      screenRecording: false,
    })
    const degraded = await handler({}, "check")
    expect(degraded).toMatchObject({
      ok: true,
      value: {
        helperRunning: true,
        checked: false,
      },
    })
    expect(reported).toHaveLength(3)

    // Transient probe failure marks status unchecked and preserves last known remote capability.
    ;(svc.status as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("socket closed")
    )
    const afterError = await handler({}, "check")
    expect(dismiss).toHaveBeenCalledTimes(2)
    expect(afterError).toMatchObject({
      ok: true,
      value: {
        helperRunning: true,
        checked: false,
        error: "socket closed",
      },
    })
    expect(reported).toHaveLength(3)

    // Cleanly stopped helper clears stale remote capability.
    running = false
    const afterStop = await handler({}, "status")
    expect(afterStop).toMatchObject({
      ok: true,
      value: {
        helperRunning: false,
        checked: false,
      },
    })
    expect(reported).toHaveLength(4)
    expect(reported[3]).toBeNull()

    // Reveal helper in Finder works without enabling Computer Use.
    expect(await handler({}, "reveal-helper")).toEqual({
      ok: true,
      value: true,
    })
    expect(electron.showItemInFolder).toHaveBeenCalledWith(svc.paths.app)

    // Opening System Settings still deep-links even if helper preparation fails.
    ;(svc.prepare as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("helper install busy")
    )
    const openEvenIfPrepFails = await handler(
      {},
      "open-settings",
      "screenRecording"
    )
    expect(showPanel).toHaveBeenCalledTimes(2)
    expect(openEvenIfPrepFails).toMatchObject({ ok: true })

    // Concurrent restart-helper calls coalesce into one svc.restart() call.
    ;(svc.restart as ReturnType<typeof vi.fn>).mockClear()
    const [r1, r2] = await Promise.all([
      handler({}, "restart-helper"),
      handler({}, "restart-helper"),
    ])
    expect(r1).toMatchObject({ ok: true })
    expect(r2).toMatchObject({ ok: true })
    expect(svc.restart).toHaveBeenCalledTimes(1)

    // Never activates remote control or calls enable().
    expect(enable).not.toHaveBeenCalled()
  })

  it("reports unsupported on non-darwin platforms without invoking helper", async () => {
    const { registerComputerPermissions, COMPUTER_PERMISSIONS_CHANNEL } =
      await import("./computerPermissions")
    const getComputerService = vi.fn()
    registerComputerPermissions({
      getComputerService,
      trustedSender: () => true,
      isAppContents: () => true,
      logError: () => {},
      platform: "linux",
    })
    const handler = electron.handlers.get(COMPUTER_PERMISSIONS_CHANNEL)!
    await handler({}, "set-available", true)
    expect(await handler({}, "check")).toMatchObject({
      ok: true,
      value: { supported: false, platform: "linux" },
    })
    expect(await handler({}, "open-settings", "accessibility")).toEqual({
      ok: false,
      code: "unsupported",
    })
    expect(getComputerService).not.toHaveBeenCalled()
  })
})
