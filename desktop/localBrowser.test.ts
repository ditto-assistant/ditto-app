import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

const mockState = vi.hoisted(() => {
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => Promise<unknown>
  >()
  const appListeners = new Map<string, ((...args: unknown[]) => void)[]>()
  let userDataDir = ""
  const subscribeWorkspaceNotification = vi.fn((..._args: unknown[]) => 77)
  const unsubscribeWorkspaceNotification = vi.fn()
  const appQuit = vi.fn()
  return {
    handlers,
    appListeners,
    subscribeWorkspaceNotification,
    unsubscribeWorkspaceNotification,
    appQuit,
    getUserDataDir: () => userDataDir,
    setUserDataDir: (dir: string) => {
      userDataDir = dir
    },
  }
})

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    isReady: () => true,
    whenReady: () => Promise.resolve(),
    getPath: (name: string) => {
      if (name === "userData") return mockState.getUserDataDir()
      return mockState.getUserDataDir()
    },
    getAppPath: () => mockState.getUserDataDir(),
    on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
      const list = mockState.appListeners.get(event) ?? []
      list.push(fn)
      mockState.appListeners.set(event, list)
    }),
    quit: (...args: unknown[]) => mockState.appQuit(...args),
  },
  BrowserWindow: {
    getAllWindows: () => [],
    fromWebContents: () => ({
      isDestroyed: () => false,
    }),
  },
  dialog: {},
  ipcMain: {
    handle: (
      channel: string,
      fn: (event: unknown, ...args: unknown[]) => Promise<unknown>
    ) => {
      mockState.handlers.set(channel, fn)
    },
    removeHandler: (channel: string) => {
      mockState.handlers.delete(channel)
    },
  },
  screen: {},
  session: { fromPartition: vi.fn() },
  shell: { openExternal: vi.fn() },
  WebContentsView: class {},
  systemPreferences: {
    subscribeWorkspaceNotification: (...args: unknown[]) =>
      mockState.subscribeWorkspaceNotification(...args),
    unsubscribeWorkspaceNotification: (...args: unknown[]) =>
      mockState.unsubscribeWorkspaceNotification(...args),
  },
}))

import { shell } from "electron"
import {
  LOCAL_BROWSER_CHANNEL,
  registerLocalBrowser,
  resolveLocalBrowserEngine,
} from "./localBrowser"

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  mockState.handlers.clear()
  mockState.appListeners.clear()
  mockState.subscribeWorkspaceNotification.mockClear()
  mockState.unsubscribeWorkspaceNotification.mockClear()
  mockState.appQuit.mockClear()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe("registerLocalBrowser revocation and dock coordination", () => {
  it("closes Chrome again after in-flight dock-open settles and blocks close IPC while revoking", async () => {
    const userDataDir = makeTempDir("ditto-local-browser-revoke-")
    mockState.setUserDataDir(userDataDir)

    const timeline: string[] = []
    let dockConstructorCalls = 0
    const dockAttachHostWindowMock = vi.fn()
    let resolveDockOpen!: (value: unknown) => void
    const dockOpenPromise = new Promise((resolve) => {
      resolveDockOpen = resolve
    })

    const dockCloseMock = vi.fn(async () => {
      timeline.push("dock.closeDocked")
      return { mode: "idle", docked: false }
    })
    const dockDisposeMock = vi.fn(() => {
      timeline.push("dock.dispose")
    })
    const dockStatusMock = vi.fn(() => ({
      mode: "docking",
      docked: false,
      dockEnabled: true,
    }))

    let resolveWipeCalled!: () => void
    const wipeCalled = new Promise<void>((resolve) => {
      resolveWipeCalled = resolve
    })
    const runtimeCloseMock = vi.fn(async (reason?: string) => {
      timeline.push(`runtime.close:${reason ?? ""}`)
      return { running: false }
    })
    const wipeProfileMock = vi.fn(async () => {
      timeline.push("runtime.wipeProfile")
      resolveWipeCalled()
      return { wiped: true, profileDir: join(userDataDir, "browser-profile") }
    })
    const stopAutomationMock = vi.fn(async (reason?: string) => {
      timeline.push(`driver.stopAutomation:${reason ?? ""}`)
    })

    const fakeNativeRequire = (id: string) => {
      if (id.endsWith("browser-runtime.cjs")) {
        return {
          SystemChromeCdpRuntime: class {
            status = () => ({ running: true, appMode: true })
            discoverBrowsers = () => ({ all: [] })
            launch = vi.fn()
            ensureRunning = vi.fn()
            relaunch = vi.fn()
            getWindowBounds = vi.fn()
            setWindowBounds = vi.fn()
            setWindowState = vi.fn()
            stopAutomation = vi.fn()
            close = runtimeCloseMock
            wipeProfile = wipeProfileMock
            getProfileDir = () => join(userDataDir, "browser-profile")
          },
        }
      }
      if (id.endsWith("local-browser-driver.cjs")) {
        return {
          LocalBrowserDriver: class {
            enabled = true
            localPolicy = {}
            inspectTarget = vi.fn()
            executeTool = vi.fn()
            stopAutomation = stopAutomationMock
          },
        }
      }
      if (id.endsWith("browser-importer.cjs")) {
        return {
          BrowserProfileImporter: class {
            discoverProfiles = () => ({})
            getImportStatus = () => ({})
            runImport = vi.fn()
            clearImportedData = vi.fn()
            openExtensionStorePage = vi.fn()
          },
        }
      }
      if (id.endsWith("browser-companion-bridge.cjs")) {
        return {
          BrowserCompanionBridge: class {
            status = () => ({})
            startIfRegistered = vi.fn(async () => ({}))
            registerNativeHost = vi.fn(async () => ({}))
            unregisterNativeHost = vi.fn(async () => ({}))
            openInstallPage = vi.fn(async () => ({}))
            updateControlState = vi.fn()
            updateDriverActivity = vi.fn()
            updateRelayStatus = vi.fn()
            updateRuntimeStatus = vi.fn()
            updateLocalPolicyState = vi.fn()
            takeOver = vi.fn()
            handBack = vi.fn()
            close = vi.fn(async () => {})
          },
        }
      }
      if (id.endsWith("browser-settings-store.cjs")) {
        return {
          BrowserSettingsStore: class {
            getSettings = () => ({
              engine: "system-chrome",
              developerFullCdp: false,
            })
            updateSettings = (patch: Record<string, unknown>) => ({
              engine: "system-chrome",
              ...patch,
            })
            upsertSitePermission = () => ({})
            removeSitePermission = () => ({})
            resolveSitePermissions = () => ({})
            checkPermission = () => "allow"
            getAutonomousSocialOrigins = () => []
            clearDownloadHistory = () => ({})
            clearBrowsingHistory = () => ({})
            onChange = () => () => {}
          },
        }
      }
      if (id.endsWith("browser-dock-controller.cjs")) {
        return {
          DockController: class {
            constructor() {
              dockConstructorCalls += 1
            }
            getPreference = () => ({ dockEnabled: true })
            setDockEnabled = vi.fn()
            status = dockStatusMock
            attachHostWindow = dockAttachHostWindowMock
            handleRuntimeStatusChange = vi.fn()
            handleSpaceChange = vi.fn()
            setInputFocusSuppressed = vi.fn()
            updateContentRect = vi.fn()
            dock = vi.fn(() => {
              timeline.push("dock.dock:start")
              return dockOpenPromise.then((res) => {
                timeline.push("dock.dock:settled")
                return res
              })
            })
            undock = vi.fn()
            closeDocked = dockCloseMock
            refreshTabs = vi.fn()
            newTab = vi.fn()
            activateTab = vi.fn()
            closeTab = vi.fn()
            navigate = vi.fn()
            goBack = vi.fn()
            goForward = vi.fn()
            reload = vi.fn()
            dispose = dockDisposeMock
          },
        }
      }
      throw new Error(`Unexpected module require: ${id}`)
    }

    const handle = registerLocalBrowser({
      desktopMainDir: userDataDir,
      nativeRequire: fakeNativeRequire,
      getLocalPolicy: () => ({ status: () => ({}) }),
      trustedSender: () => true,
      isAppContents: () => true,
      logError: vi.fn(),
    })

    const invoke = mockState.handlers.get(LOCAL_BROWSER_CHANNEL)
    expect(invoke).toBeDefined()
    const fakeEvent = { sender: {} }

    // Start an in-flight dock-open that launches Chrome asynchronously.
    const pendingDockIpc = invoke!(fakeEvent, "dock-open", {})
    await Promise.resolve()
    expect(timeline).toContain("dock.dock:start")

    // Trigger revocation while dock-open is still in flight.
    handle.handleDeviceRevoked()
    expect(existsSync(join(userDataDir, "local-browser-wipe-pending"))).toBe(
      true
    )

    // While revoking is true, `close` and mutating `dock-*` calls must be blocked,
    // while `dock-status` remains readable.
    const closeDuringRevoke = await invoke!(fakeEvent, "close")
    expect(closeDuringRevoke).toMatchObject({
      ok: false,
      code: "device_revoked",
    })
    expect(dockCloseMock).not.toHaveBeenCalled()

    const statusDuringRevoke = await invoke!(fakeEvent, "dock-status")
    expect(statusDuringRevoke).toMatchObject({
      ok: true,
      value: { mode: "idle", docked: false, dockEnabled: false },
    })
    const browserStatusDuringRevoke = await invoke!(fakeEvent, "status")
    expect(browserStatusDuringRevoke).toMatchObject({
      ok: true,
      value: { docked: false, dockEnabled: false },
    })
    // Permitted reads during revocation must NOT reconstruct DockController,
    // re-attach the host window, or re-subscribe workspace notifications.
    expect(dockConstructorCalls).toBe(1)
    expect(dockAttachHostWindowMock).toHaveBeenCalledTimes(1)
    const expectedSubs = process.platform === "darwin" ? 1 : 0
    expect(mockState.subscribeWorkspaceNotification).toHaveBeenCalledTimes(
      expectedSubs
    )

    // Neither close-after-dock nor wipeProfile may run before the in-flight dock settles.
    expect(runtimeCloseMock).not.toHaveBeenCalled()
    expect(wipeProfileMock).not.toHaveBeenCalled()

    // Now the in-flight dock-open finishes after disposal.
    resolveDockOpen({ mode: "idle", docked: false })
    await pendingDockIpc

    // Wait for the revocation chain to close Chrome again, wipe the profile,
    // and clear the pending-wipe marker in the chained .then().
    await wipeCalled
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve()
    }
    expect(wipeProfileMock).toHaveBeenCalledTimes(1)

    const settledIdx = timeline.indexOf("dock.dock:settled")
    const closeIdx = timeline.indexOf("runtime.close:device_revoked")
    const wipeIdx = timeline.indexOf("runtime.wipeProfile")
    expect(settledIdx).toBeGreaterThanOrEqual(0)
    expect(closeIdx).toBeGreaterThan(settledIdx)
    expect(wipeIdx).toBeGreaterThan(closeIdx)
    expect(existsSync(join(userDataDir, "local-browser-wipe-pending"))).toBe(
      false
    )

    await handle.close()
  })

  it("does not construct DockController during pending-wipe boot path", async () => {
    const userDataDir = makeTempDir("ditto-local-browser-pending-wipe-")
    mockState.setUserDataDir(userDataDir)
    writeFileSync(join(userDataDir, "local-browser-wipe-pending"), "pending\n")

    let dockConstructorCalls = 0
    let resolveWipe!: (value: { wiped: boolean; profileDir: string }) => void
    const wipePromise = new Promise<{ wiped: boolean; profileDir: string }>(
      (resolve) => {
        resolveWipe = resolve
      }
    )

    const fakeNativeRequire = (id: string) => {
      if (id.endsWith("browser-runtime.cjs")) {
        return {
          SystemChromeCdpRuntime: class {
            status = () => ({ running: false, appMode: false })
            discoverBrowsers = () => ({ all: [] })
            launch = vi.fn()
            ensureRunning = vi.fn()
            relaunch = vi.fn()
            getWindowBounds = vi.fn()
            setWindowBounds = vi.fn()
            setWindowState = vi.fn()
            stopAutomation = vi.fn()
            close = vi.fn(async () => ({ running: false }))
            wipeProfile = vi.fn(() => wipePromise)
            getProfileDir = () => join(userDataDir, "browser-profile")
          },
        }
      }
      if (id.endsWith("local-browser-driver.cjs")) {
        return {
          LocalBrowserDriver: class {
            enabled = false
            localPolicy = {}
            inspectTarget = vi.fn()
            executeTool = vi.fn()
            stopAutomation = vi.fn(async () => {})
          },
        }
      }
      if (id.endsWith("browser-importer.cjs")) {
        return {
          BrowserProfileImporter: class {
            discoverProfiles = () => ({})
            getImportStatus = () => ({})
            runImport = vi.fn()
            clearImportedData = vi.fn()
            openExtensionStorePage = vi.fn()
          },
        }
      }
      if (id.endsWith("browser-companion-bridge.cjs")) {
        return {
          BrowserCompanionBridge: class {
            status = () => ({})
            startIfRegistered = vi.fn(async () => ({}))
            registerNativeHost = vi.fn(async () => ({}))
            unregisterNativeHost = vi.fn(async () => ({}))
            openInstallPage = vi.fn(async () => ({}))
            updateControlState = vi.fn()
            updateDriverActivity = vi.fn()
            updateRelayStatus = vi.fn()
            updateRuntimeStatus = vi.fn()
            updateLocalPolicyState = vi.fn()
            close = vi.fn(async () => {})
          },
        }
      }
      if (id.endsWith("browser-settings-store.cjs")) {
        return {
          BrowserSettingsStore: class {
            getSettings = () => ({
              engine: "system-chrome",
              developerFullCdp: false,
            })
            updateSettings = (patch: Record<string, unknown>) => ({
              engine: "system-chrome",
              ...patch,
            })
            upsertSitePermission = () => ({})
            removeSitePermission = () => ({})
            resolveSitePermissions = () => ({})
            checkPermission = () => "allow"
            getAutonomousSocialOrigins = () => []
            clearDownloadHistory = () => ({})
            clearBrowsingHistory = () => ({})
            onChange = () => () => {}
          },
        }
      }
      if (id.endsWith("browser-dock-controller.cjs")) {
        return {
          DockController: class {
            constructor() {
              dockConstructorCalls += 1
            }
            getPreference = () => ({ dockEnabled: true })
            status = () => ({ mode: "idle", docked: false, dockEnabled: true })
            attachHostWindow = vi.fn()
            dispose = vi.fn()
          },
        }
      }
      throw new Error(`Unexpected module require: ${id}`)
    }

    const handle = registerLocalBrowser({
      desktopMainDir: userDataDir,
      nativeRequire: fakeNativeRequire,
      getLocalPolicy: () => ({ status: () => ({}) }),
      trustedSender: () => true,
      isAppContents: () => true,
      logError: vi.fn(),
    })

    const invoke = mockState.handlers.get(LOCAL_BROWSER_CHANNEL)!
    const dockRes = await invoke({ sender: {} }, "dock-status")
    expect(dockRes).toMatchObject({
      ok: true,
      value: { mode: "idle", docked: false, dockEnabled: false },
    })
    expect(dockConstructorCalls).toBe(0)
    expect(mockState.subscribeWorkspaceNotification).not.toHaveBeenCalled()

    resolveWipe({
      wiped: true,
      profileDir: join(userDataDir, "browser-profile"),
    })
    await Promise.resolve()
    await Promise.resolve()
    await handle.close()
  })

  it("drains in-flight dock-open before closing runtime on app quit", async () => {
    const userDataDir = makeTempDir("ditto-local-browser-quit-")
    mockState.setUserDataDir(userDataDir)

    const timeline: string[] = []
    let resolveDockOpen!: (value: unknown) => void
    const dockOpenPromise = new Promise((resolve) => {
      resolveDockOpen = resolve
    })
    const runtimeCloseMock = vi.fn(async (reason?: string) => {
      timeline.push(`runtime.close:${reason ?? ""}`)
      return { running: false }
    })

    const fakeNativeRequire = (id: string) => {
      if (id.endsWith("browser-runtime.cjs")) {
        return {
          SystemChromeCdpRuntime: class {
            status = () => ({ running: true, appMode: true })
            discoverBrowsers = () => ({ all: [] })
            launch = vi.fn()
            ensureRunning = vi.fn()
            relaunch = vi.fn()
            getWindowBounds = vi.fn()
            setWindowBounds = vi.fn()
            setWindowState = vi.fn()
            stopAutomation = vi.fn()
            close = runtimeCloseMock
            wipeProfile = vi.fn()
            getProfileDir = () => join(userDataDir, "browser-profile")
          },
        }
      }
      if (id.endsWith("local-browser-driver.cjs")) {
        return {
          LocalBrowserDriver: class {
            enabled = true
            localPolicy = {}
            inspectTarget = vi.fn()
            executeTool = vi.fn()
            stopAutomation = vi.fn(async (reason?: string) => {
              timeline.push(`driver.stopAutomation:${reason ?? ""}`)
            })
          },
        }
      }
      if (id.endsWith("browser-importer.cjs")) {
        return {
          BrowserProfileImporter: class {
            discoverProfiles = () => ({})
            getImportStatus = () => ({})
            runImport = vi.fn()
            clearImportedData = vi.fn()
            openExtensionStorePage = vi.fn()
          },
        }
      }
      if (id.endsWith("browser-companion-bridge.cjs")) {
        return {
          BrowserCompanionBridge: class {
            status = () => ({})
            startIfRegistered = vi.fn(async () => ({}))
            registerNativeHost = vi.fn(async () => ({}))
            unregisterNativeHost = vi.fn(async () => ({}))
            openInstallPage = vi.fn(async () => ({}))
            updateControlState = vi.fn()
            updateDriverActivity = vi.fn()
            updateRelayStatus = vi.fn()
            updateRuntimeStatus = vi.fn()
            updateLocalPolicyState = vi.fn()
            close = vi.fn(async () => {})
          },
        }
      }
      if (id.endsWith("browser-settings-store.cjs")) {
        return {
          BrowserSettingsStore: class {
            getSettings = () => ({
              engine: "system-chrome",
              developerFullCdp: false,
            })
            updateSettings = (patch: Record<string, unknown>) => ({
              engine: "system-chrome",
              ...patch,
            })
            upsertSitePermission = () => ({})
            removeSitePermission = () => ({})
            resolveSitePermissions = () => ({})
            checkPermission = () => "allow"
            getAutonomousSocialOrigins = () => []
            clearDownloadHistory = () => ({})
            clearBrowsingHistory = () => ({})
            onChange = () => () => {}
          },
        }
      }
      if (id.endsWith("browser-dock-controller.cjs")) {
        return {
          DockController: class {
            getPreference = () => ({ dockEnabled: true })
            status = () => ({
              mode: "docking",
              docked: false,
              dockEnabled: true,
            })
            attachHostWindow = vi.fn()
            dock = vi.fn(() => {
              timeline.push("dock.dock:start")
              return dockOpenPromise.then((res) => {
                timeline.push("dock.dock:settled")
                return res
              })
            })
            dispose = vi.fn(() => {
              timeline.push("dock.dispose")
            })
          },
        }
      }
      throw new Error(`Unexpected module require: ${id}`)
    }

    registerLocalBrowser({
      desktopMainDir: userDataDir,
      nativeRequire: fakeNativeRequire,
      getLocalPolicy: () => ({ status: () => ({}) }),
      trustedSender: () => true,
      isAppContents: () => true,
      logError: vi.fn(),
    })

    const invoke = mockState.handlers.get(LOCAL_BROWSER_CHANNEL)!
    const pendingDockIpc = invoke({ sender: {} }, "dock-open", {})
    await Promise.resolve()
    expect(timeline).toContain("dock.dock:start")

    const beforeQuitListeners = mockState.appListeners.get("before-quit") ?? []
    expect(beforeQuitListeners.length).toBeGreaterThan(0)
    const preventDefault = vi.fn()
    beforeQuitListeners[beforeQuitListeners.length - 1]!({ preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve()
    }
    expect(runtimeCloseMock).not.toHaveBeenCalled()
    expect(mockState.appQuit).not.toHaveBeenCalled()

    const quitCalled = Promise.withResolvers<void>()
    mockState.appQuit.mockImplementationOnce(() => {
      quitCalled.resolve()
    })

    resolveDockOpen({ mode: "idle", docked: false })
    await pendingDockIpc
    await quitCalled.promise

    expect(runtimeCloseMock).toHaveBeenCalledTimes(1)
    expect(runtimeCloseMock).toHaveBeenCalledWith("app_quit")
    expect(mockState.appQuit).toHaveBeenCalledTimes(1)
    expect(timeline.indexOf("runtime.close:app_quit")).toBeGreaterThan(
      timeline.indexOf("dock.dock:settled")
    )
  })

  it("selects system-chrome by default, ditto-electron when configured, and rejects unknown values", () => {
    expect(resolveLocalBrowserEngine(undefined, {})).toBe("system-chrome")
    expect(
      resolveLocalBrowserEngine(undefined, {
        DITTO_BROWSER_ENGINE: "ditto-electron",
      })
    ).toBe("ditto-electron")
    expect(resolveLocalBrowserEngine("ditto-electron", {})).toBe(
      "ditto-electron"
    )
    expect(() =>
      resolveLocalBrowserEngine(undefined, {
        DITTO_BROWSER_ENGINE: "ditto_electron",
      })
    ).toThrow(/Unknown browser engine/)
  })

  it("hot-swaps active browser runtime immediately when settings-update switches engine", async () => {
    const userDataDir = makeTempDir("ditto-engine-swap-")
    mockState.setUserDataDir(userDataDir)
    const events: string[] = []
    let persistedEngine = "system-chrome"
    let chromeRunning = true

    const fakeNativeRequire = (id: string): unknown => {
      if (id.endsWith("electron-browser-runtime.cjs")) {
        return {
          ElectronBrowserRuntime: class {
            status = () => ({
              engine: "ditto-electron",
              running: true,
              state: "running",
            })
            isRunning = () => true
            discoverBrowsers = () => ({ all: [] })
            launch = vi.fn(async () => {
              events.push("electron.launch")
              return this.status()
            })
            ensureRunning = vi.fn(async () => this.status())
            relaunch = vi.fn(async () => this.status())
            getWindowBounds = vi.fn()
            setWindowBounds = vi.fn()
            setWindowState = vi.fn()
            stopAutomation = vi.fn(async () => {})
            close = vi.fn(async (reason?: string) => {
              events.push(`electron.close:${reason ?? ""}`)
            })
            wipeProfile = vi.fn()
            getProfileDir = () => join(userDataDir, "browser-profile")
          },
        }
      }
      if (id.endsWith("browser-runtime.cjs")) {
        return {
          SystemChromeCdpRuntime: class {
            status = () => ({
              engine: "system-chrome",
              running: chromeRunning,
              state: chromeRunning ? "running" : "stopped",
            })
            isRunning = () => chromeRunning
            discoverBrowsers = () => ({ all: [] })
            launch = vi.fn(async () => {
              chromeRunning = true
              events.push("chrome.launch")
              return this.status()
            })
            ensureRunning = vi.fn(async () => this.status())
            relaunch = vi.fn(async () => this.status())
            getWindowBounds = vi.fn()
            setWindowBounds = vi.fn()
            setWindowState = vi.fn()
            stopAutomation = vi.fn(async () => {})
            close = vi.fn(async (reason?: string) => {
              chromeRunning = false
              events.push(`chrome.close:${reason ?? ""}`)
            })
            wipeProfile = vi.fn()
            getProfileDir = () => join(userDataDir, "browser-profile")
          },
        }
      }
      if (id.endsWith("local-browser-driver.cjs")) {
        return {
          LocalBrowserDriver: class {
            stopAutomation = vi.fn(async (reason?: string) => {
              events.push(`driver.stop:${reason ?? ""}`)
            })
          },
        }
      }
      if (id.endsWith("browser-importer.cjs")) {
        return { BrowserProfileImporter: class {} }
      }
      if (id.endsWith("browser-companion-bridge.cjs")) {
        return {
          BrowserCompanionBridge: class {
            status = () => ({})
            close = vi.fn(async () => {
              events.push("companion.close")
            })
            updateRuntimeStatus = vi.fn()
            updateLocalPolicyState = vi.fn()
          },
        }
      }
      if (id.endsWith("browser-settings-store.cjs")) {
        return {
          BrowserSettingsStore: class {
            getSettings = () => ({
              engine: persistedEngine,
              developerFullCdp: false,
            })
            updateSettings = (patch: Record<string, unknown>) => {
              if (typeof patch.engine === "string") {
                persistedEngine = patch.engine
              }
              return { engine: persistedEngine, developerFullCdp: false }
            }
            getAutonomousSocialOrigins = () => []
            onChange = () => () => {}
          },
        }
      }
      if (id.endsWith("browser-dock-controller.cjs")) {
        return {
          DockController: class {
            getPreference = () => ({ dockEnabled: false })
            status = () => ({
              mode: "idle",
              docked: false,
              dockEnabled: false,
            })
            dispose = vi.fn(() => {
              events.push("dock.dispose")
            })
          },
        }
      }
      throw new Error(`Unexpected module require: ${id}`)
    }

    registerLocalBrowser({
      desktopMainDir: userDataDir,
      nativeRequire: fakeNativeRequire,
      getLocalPolicy: () => ({
        status: () => ({}),
        setBrowserControlEnabled: (enabled: boolean) => ({
          browserControlEnabled: enabled,
        }),
      }),
      onBrowserControlChange: () => events.push("browser-control-changed"),
      trustedSender: () => true,
      isAppContents: () => true,
      logError: vi.fn(),
    })

    const invoke = mockState.handlers.get(LOCAL_BROWSER_CHANNEL)!
    const before = (await invoke({ sender: {} }, "status")) as {
      ok: boolean
      value?: { engine?: string }
    }
    expect(before.ok).toBe(true)
    expect(before.value?.engine).toBe("system-chrome")

    const platform = process.platform
    Object.defineProperty(process, "platform", { value: "darwin" })
    try {
      await expect(
        invoke({ sender: {} }, "import-open-files-and-folders")
      ).resolves.toEqual({ ok: true, value: { opened: true } })
    } finally {
      Object.defineProperty(process, "platform", { value: platform })
    }
    expect(shell.openExternal).toHaveBeenCalledWith(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders"
    )

    const updated = (await invoke({ sender: {} }, "settings-update", {
      engine: "ditto-electron",
    })) as { ok: boolean; value?: { engine?: string } }
    expect(updated.ok).toBe(true)
    expect(updated.value?.engine).toBe("ditto-electron")
    expect(events).toContain("chrome.close:engine_switched")
    expect(events).toContain("electron.launch")

    const after = (await invoke({ sender: {} }, "status")) as {
      ok: boolean
      value?: { engine?: string }
    }
    expect(after.ok).toBe(true)
    expect(after.value?.engine).toBe("ditto-electron")

    await invoke({ sender: {} }, "set-enabled", true)
    expect(events).toContain("browser-control-changed")
  })

  it("holds before-quit until an in-flight engine swap drains and prevents relaunching during shutdown", async () => {
    const userDataDir = makeTempDir("ditto-engine-swap-quit-")
    mockState.setUserDataDir(userDataDir)
    let persistedEngine = "system-chrome"
    let resolveChromeClose!: () => void
    const chromeCloseGate = new Promise<void>((resolve) => {
      resolveChromeClose = resolve
    })
    let chromeCloseStarted!: () => void
    const chromeCloseStartedPromise = new Promise<void>((resolve) => {
      chromeCloseStarted = resolve
    })
    const electronLaunchMock = vi.fn(async () => ({
      engine: "ditto-electron",
      running: true,
      state: "running",
    }))
    let electronConstructed = 0

    const fakeNativeRequire = (id: string): unknown => {
      if (id.endsWith("electron-browser-runtime.cjs")) {
        return {
          ElectronBrowserRuntime: class {
            constructor() {
              electronConstructed += 1
            }
            status = () => ({
              engine: "ditto-electron",
              running: false,
              state: "stopped",
            })
            isRunning = () => false
            discoverBrowsers = () => ({ all: [] })
            launch = electronLaunchMock
            ensureRunning = vi.fn(async () => this.status())
            relaunch = vi.fn(async () => this.status())
            getWindowBounds = vi.fn()
            setWindowBounds = vi.fn()
            setWindowState = vi.fn()
            stopAutomation = vi.fn(async () => {})
            close = vi.fn(async () => {})
            wipeProfile = vi.fn()
            getProfileDir = () => join(userDataDir, "browser-profile")
          },
        }
      }
      if (id.endsWith("browser-runtime.cjs")) {
        return {
          SystemChromeCdpRuntime: class {
            status = () => ({
              engine: "system-chrome",
              running: true,
              state: "running",
            })
            isRunning = () => true
            discoverBrowsers = () => ({ all: [] })
            launch = vi.fn(async () => this.status())
            ensureRunning = vi.fn(async () => this.status())
            relaunch = vi.fn(async () => this.status())
            getWindowBounds = vi.fn()
            setWindowBounds = vi.fn()
            setWindowState = vi.fn()
            stopAutomation = vi.fn(async () => {})
            close = vi.fn(async () => {
              chromeCloseStarted()
              await chromeCloseGate
            })
            wipeProfile = vi.fn()
            getProfileDir = () => join(userDataDir, "browser-profile")
          },
        }
      }
      if (id.endsWith("local-browser-driver.cjs")) {
        return {
          LocalBrowserDriver: class {
            stopAutomation = vi.fn(async () => {})
          },
        }
      }
      if (id.endsWith("browser-importer.cjs")) {
        return { BrowserProfileImporter: class {} }
      }
      if (id.endsWith("browser-companion-bridge.cjs")) {
        return {
          BrowserCompanionBridge: class {
            status = () => ({})
            close = vi.fn(async () => {})
            updateRuntimeStatus = vi.fn()
            updateLocalPolicyState = vi.fn()
          },
        }
      }
      if (id.endsWith("browser-settings-store.cjs")) {
        return {
          BrowserSettingsStore: class {
            getSettings = () => ({
              engine: persistedEngine,
              developerFullCdp: false,
            })
            updateSettings = (patch: Record<string, unknown>) => {
              if (typeof patch.engine === "string") {
                persistedEngine = patch.engine
              }
              return { engine: persistedEngine, developerFullCdp: false }
            }
            getAutonomousSocialOrigins = () => []
            onChange = () => () => {}
          },
        }
      }
      if (id.endsWith("browser-dock-controller.cjs")) {
        return {
          DockController: class {
            getPreference = () => ({ dockEnabled: false })
            status = () => ({
              mode: "idle",
              docked: false,
              dockEnabled: false,
            })
            dispose = vi.fn()
          },
        }
      }
      throw new Error(`Unexpected module require: ${id}`)
    }

    registerLocalBrowser({
      desktopMainDir: userDataDir,
      nativeRequire: fakeNativeRequire,
      getLocalPolicy: () => ({ status: () => ({}) }),
      trustedSender: () => true,
      isAppContents: () => true,
      logError: vi.fn(),
    })

    const invoke = mockState.handlers.get(LOCAL_BROWSER_CHANNEL)!
    await invoke({ sender: {} }, "status")

    // Start engine swap; it pauses while tearing down system-chrome after clearing refs.
    const swapPromise = invoke({ sender: {} }, "settings-update", {
      engine: "ditto-electron",
    })
    await chromeCloseStartedPromise

    const beforeQuitListeners = mockState.appListeners.get("before-quit") ?? []
    expect(beforeQuitListeners.length).toBeGreaterThan(0)
    const preventDefault = vi.fn()
    beforeQuitListeners[beforeQuitListeners.length - 1]!({ preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve()
    }
    expect(mockState.appQuit).not.toHaveBeenCalled()

    const quitCalled = Promise.withResolvers<void>()
    mockState.appQuit.mockImplementationOnce(() => {
      quitCalled.resolve()
    })

    resolveChromeClose()
    await swapPromise
    await quitCalled.promise

    expect(mockState.appQuit).toHaveBeenCalledTimes(1)
    expect(electronConstructed).toBe(0)
    expect(electronLaunchMock).not.toHaveBeenCalled()
  })
})
