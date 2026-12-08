import { existsSync, mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

const mockState = vi.hoisted(() => {
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => Promise<unknown>
  >()
  let userDataDir = ""
  return {
    handlers,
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
    on: vi.fn(),
    quit: vi.fn(),
  },
  BrowserWindow: {
    getAllWindows: () => [],
    fromWebContents: () => null,
  },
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
  shell: { openExternal: vi.fn() },
  systemPreferences: {},
}))

import { LOCAL_BROWSER_CHANNEL, registerLocalBrowser } from "./localBrowser"

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  mockState.handlers.clear()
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
      if (id.endsWith("browser-dock-controller.cjs")) {
        return {
          DockController: class {
            getPreference = () => ({ dockEnabled: true })
            setDockEnabled = vi.fn()
            status = dockStatusMock
            attachHostWindow = vi.fn()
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
    expect(statusDuringRevoke).toMatchObject({ ok: true })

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
})
