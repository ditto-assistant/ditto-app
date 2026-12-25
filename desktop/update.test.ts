import { EventEmitter } from "node:events"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LocalActivityRegistry } from "./localActivityRegistry"

const fake = vi.hoisted(() => ({
  app: {
    isPackaged: true,
    getVersion: () => "3.29.9",
    getAppPath: () => "/test/app",
  },
  net: { fetch: vi.fn() },
  dialog: { showMessageBox: vi.fn(), showMessageBoxSync: vi.fn() },
  notify: vi.fn(),
  windows: [] as unknown[],
}))
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events")
  return {
    app: fake.app,
    net: fake.net,
    dialog: fake.dialog,
    autoUpdater: new EventEmitter(),
    BrowserWindow: { getAllWindows: () => fake.windows },
    Notification: class {
      static isSupported() {
        return true
      }
      show() {
        fake.notify()
      }
    },
  }
})
import { autoUpdater } from "electron"
import { installDesktopUpdater } from "./update"

const tag = "desktop-v3.30.0-abcdef123"
const base = `https://github.com/ditto-assistant/ditto-desktop-releases/releases/download/${tag}`
const hash = "a".repeat(86) + "=="
const file = "Ditto-3.30.0-mac-arm64.zip"
const info = {
  version: "3.30.0",
  files: [{ url: file, sha512: hash, size: 4 }],
  path: file,
  sha512: hash,
}

describe("desktop updater wiring", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    const fakeProcess = Object.create(process)
    Object.defineProperties(fakeProcess, {
      platform: { value: "darwin" },
      arch: { value: "arm64" },
    })
    vi.stubGlobal("process", fakeProcess)
    fake.net.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        draft: false,
        prerelease: false,
        published_at: "2026-11-03T00:00:00Z",
        tag_name: tag,
        assets: [file, "latest-mac.yml"].map((name) => ({
          name,
          state: "uploaded",
          browser_download_url: `${base}/${name}`,
        })),
      }),
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.clearAllMocks()
    fake.windows = []
    ;(autoUpdater as unknown as EventEmitter).removeAllListeners()
  })

  it("handles native errors outside a download without crashing", () => {
    const logError = vi.fn()
    installDesktopUpdater({
      nativeRequire: vi.fn(),
      releaseChannel: "production",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError,
    })
    const error = new Error("late native failure")
    ;(autoUpdater as unknown as EventEmitter).emit("error", error)
    expect(logError).toHaveBeenCalledWith("Native updater error", error)
  })

  it("does not download without consent and waits for native verification after consent", async () => {
    let complete!: () => void
    const native = autoUpdater as unknown as EventEmitter
    const download = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        complete = resolve
      })
    })
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      autoDownload = true
      allowDowngrade = true
      allowPrerelease = true
      autoInstallOnAppQuit = false
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
      downloadUpdate = download
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "production",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    fake.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 })
    await api.check()
    expect(download).not.toHaveBeenCalled()
    expect(fake.net.fetch.mock.calls[0][1].credentials).toBe("omit")
    fake.dialog.showMessageBox
      .mockResolvedValueOnce({ response: 1 })
      .mockResolvedValueOnce({ response: 0 })
    const checking = api.check()
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce())
    complete()
    await Promise.resolve()
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(2)
    native.emit("update-downloaded")
    await checking
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(3)
    expect(fake.dialog.showMessageBox.mock.calls[2][0].message).toBe(
      "Update ready"
    )
  })

  it("does not initialize on a non-production origin or channel", () => {
    const require = vi.fn()
    expect(
      installDesktopUpdater({
        nativeRequire: require,
        releaseChannel: "staging",
        appOrigin: "ditto-desktop://app",
        signedBuild: true,
        logError: vi.fn(),
      })
    ).toBeUndefined()
    expect(
      installDesktopUpdater({
        nativeRequire: require,
        releaseChannel: "",
        appOrigin: "https://assistant.heyditto.ai",
        signedBuild: true,
        logError: vi.fn(),
      })
    ).toBeUndefined()
    expect(
      installDesktopUpdater({
        nativeRequire: require,
        releaseChannel: "",
        appOrigin: "https://staging-app.heyditto.ai",
        signedBuild: true,
        logError: vi.fn(),
      })
    ).toBeUndefined()
    expect(require).not.toHaveBeenCalled()
    expect(
      installDesktopUpdater({
        nativeRequire: require,
        releaseChannel: "",
        appOrigin: "ditto-desktop://app",
        signedBuild: false,
        logError: vi.fn(),
      })
    ).toBeUndefined()
  })

  it("does not automatically prompt again for a declined version during the session", async () => {
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    fake.dialog.showMessageBox.mockResolvedValue({ response: 0 })
    await api.check()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(1)
    await api.check()
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(2)
  })

  it("shows verification failures instead of reporting an update ready", async () => {
    const native = autoUpdater as unknown as EventEmitter
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
      downloadUpdate = vi.fn(async () => {
        native.emit("error", Error("invalid signature"))
      })
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    fake.dialog.showMessageBox
      .mockResolvedValueOnce({ response: 1 })
      .mockResolvedValueOnce({ response: 0 })
    await api.check()
    expect(fake.dialog.showMessageBox.mock.calls[1][0].message).toContain(
      "verify"
    )
    expect(
      fake.dialog.showMessageBox.mock.calls.some(
        ([options]) => options.message === "Update ready"
      )
    ).toBe(false)
  })

  it("reports an uncertain result when Squirrel never responds and does not retry", async () => {
    const download = vi.fn(async () => {})
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
      downloadUpdate = download
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    fake.dialog.showMessageBox.mockResolvedValue({ response: 1 })
    const pending = api.check()
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce())
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    await pending
    expect(fake.dialog.showMessageBox.mock.calls.at(-1)?.[0].message).toBe(
      "Couldn’t confirm the update"
    )
    await api.check()
    expect(download).toHaveBeenCalledOnce()
  })

  it("streams state to a subscribed renderer instead of opening dialogs", async () => {
    const native = autoUpdater as unknown as EventEmitter
    const quitAndInstall = vi.fn()
    let instance!: EventEmitter
    const captureInstance = (updater: EventEmitter) => {
      instance = updater
    }
    let complete!: () => void
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      constructor() {
        super()
        captureInstance(this)
      }
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
      downloadUpdate = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            complete = resolve
          })
      )
      quitAndInstall = quitAndInstall
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    const page = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: vi.fn(),
    })
    const sender = page as unknown as Electron.WebContents
    const sent = () => page.send.mock.calls.map(([, value]) => value)

    expect(await api.handle("state", sender)).toMatchObject({ kind: "idle" })
    // The 30s background check: the button appears, no dialog.
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fake.dialog.showMessageBox).not.toHaveBeenCalled()
    expect(sent().at(-1)).toMatchObject({
      kind: "available",
      version: "3.30.0",
      currentVersion: "3.29.9",
      manual: false,
    })
    // Restart does nothing before the update is staged.
    await api.handle("install", sender)
    expect(quitAndInstall).not.toHaveBeenCalled()

    const downloading = api.handle("download", sender)
    await vi.waitFor(() => expect(complete).toBeTypeOf("function"))
    instance.emit("download-progress", { percent: 41.7 })
    expect(sent().at(-1)).toMatchObject({ kind: "downloading", percent: 41 })
    complete()
    native.emit("update-downloaded")
    expect(await downloading).toMatchObject({
      kind: "ready",
      version: "3.30.0",
    })
    expect(fake.dialog.showMessageBox).not.toHaveBeenCalled()
    expect(fake.notify).not.toHaveBeenCalled()

    // The menu's Check for Updates answers through the button too.
    await api.check()
    expect(fake.dialog.showMessageBox).not.toHaveBeenCalled()
    expect(sent().at(-1)).toMatchObject({ kind: "ready", manual: true })

    await api.handle("install", sender)
    expect(quitAndInstall).toHaveBeenCalledOnce()
    expect(await api.handle("nonsense", sender)).toBeNull()
  })

  it("falls back to dialogs once the subscribed page reloads", async () => {
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    const page = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: vi.fn(),
    })
    await api.handle("state", page as unknown as Electron.WebContents)
    // The reloaded page may be an older bundle that draws no button.
    // Electron 43 emits did-navigate only for a main-frame document change.
    page.emit("did-start-loading")
    page.emit("did-navigate")
    fake.dialog.showMessageBox.mockResolvedValue({ response: 0 })
    await api.check()
    expect(fake.dialog.showMessageBox).toHaveBeenCalledOnce()
  })

  it("keeps the subscriber through iframe loads and in-app route changes", async () => {
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    const page = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: vi.fn(),
    })
    await api.handle("state", page as unknown as Electron.WebContents)
    // What Electron 43.8.6 emits for an iframe load and a pushState
    // (measured on a real WebContents): did-start-loading both times, and
    // no did-navigate. Treating these as a reload sent people back to the
    // native dialogs on 3.187.2.
    page.emit("did-start-loading")
    page.emit("did-start-navigation", { isMainFrame: false })
    page.emit("did-start-loading")
    page.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: true,
    })
    page.emit("did-navigate-in-page")
    await api.check()
    expect(fake.dialog.showMessageBox).not.toHaveBeenCalled()
    expect(page.send).toHaveBeenLastCalledWith(
      "desktop:update-state",
      expect.objectContaining({ kind: "available", manual: true })
    )
  })

  it("labels a dialog-started download failure as a download failure for a late subscriber", async () => {
    const native = autoUpdater as unknown as EventEmitter
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
      downloadUpdate = vi.fn(async () => {
        native.emit("error", Error("invalid signature"))
      })
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    const page = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: vi.fn(),
    })
    let accept!: (value: { response: number }) => void
    fake.dialog.showMessageBox
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            accept = resolve
          })
      )
      .mockResolvedValue({ response: 0 })
    // No page yet: the "available" dialog opens.
    const checking = api.check()
    await vi.waitFor(() => expect(accept).toBeTypeOf("function"))
    // A page subscribes while the dialog is up, then the person accepts.
    await api.handle("state", page as unknown as Electron.WebContents)
    accept({ response: 1 })
    await checking
    expect(page.send.mock.calls.at(-1)?.[1]).toMatchObject({
      kind: "error",
      failed: "download",
    })
  })

  it("does not restart the check under an open dialog when a page subscribes", async () => {
    const native = autoUpdater as unknown as EventEmitter
    const checkForUpdates = vi.fn(async () => ({
      isUpdateAvailable: true,
      updateInfo: info,
    }))
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      setFeedURL = vi.fn()
      checkForUpdates = checkForUpdates
      downloadUpdate = vi.fn(async () => {
        native.emit("update-downloaded")
      })
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    const page = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: vi.fn(),
    })
    let accept!: (value: { response: number }) => void
    fake.dialog.showMessageBox
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            accept = resolve
          })
      )
      .mockResolvedValue({ response: 0 })
    const first = api.check()
    await vi.waitFor(() => expect(accept).toBeTypeOf("function"))
    await api.handle("state", page as unknown as Electron.WebContents)
    // The menu again, while the availability dialog is still up.
    await api.check()
    expect(checkForUpdates).toHaveBeenCalledOnce()
    accept({ response: 1 })
    await first
    const messages = fake.dialog.showMessageBox.mock.calls.map(
      ([options]) => options.message
    )
    expect(messages.at(-1)).toBe("Update ready")
    expect(page.send.mock.calls.at(-1)?.[1]).toMatchObject({ kind: "ready" })
  })

  it("rejects a restart that fails to start so the page can say so", async () => {
    const native = autoUpdater as unknown as EventEmitter
    const logError = vi.fn()
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
      downloadUpdate = vi.fn(async () => {
        native.emit("update-downloaded")
      })
      quitAndInstall = vi.fn(() => {
        throw new Error("squirrel refused")
      })
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError,
    })!
    const page = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: vi.fn(),
    })
    const sender = page as unknown as Electron.WebContents
    await api.handle("state", sender)
    await api.handle("check", sender)
    expect(await api.handle("download", sender)).toMatchObject({
      kind: "ready",
    })
    await expect(api.handle("install", sender)).rejects.toThrow(
      "Restart failed"
    )
    expect(logError).toHaveBeenCalledWith(
      "Desktop update restart failed",
      expect.any(Error)
    )
  })

  it("closes guarded windows with consent before installing, and keeps them on Cancel", async () => {
    const native = autoUpdater as unknown as EventEmitter
    const quitAndInstall = vi.fn()
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
      downloadUpdate = vi.fn(async () => {
        native.emit("update-downloaded")
      })
      quitAndInstall = quitAndInstall
    }
    // A window whose page has a beforeunload guard: Electron asks through
    // will-prevent-unload, and the close goes ahead only if that is
    // prevented. Unhandled, Electron cancels the close without a word.
    const guardedWindow = () => {
      const contents = Object.assign(new EventEmitter(), {
        isDestroyed: () => false,
      })
      const window = Object.assign(new EventEmitter(), {
        webContents: contents,
        destroyed: false,
        isDestroyed() {
          return this.destroyed
        },
        close: vi.fn(() => {
          let allowed = false
          contents.emit("will-prevent-unload", {
            preventDefault: () => {
              allowed = true
            },
          })
          if (!allowed) return
          window.destroyed = true
          window.emit("closed")
        }),
      })
      return window
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    const page = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: vi.fn(),
    })
    const sender = page as unknown as Electron.WebContents
    await api.handle("state", sender)
    await api.handle("check", sender)
    expect(await api.handle("download", sender)).toMatchObject({
      kind: "ready",
    })

    // Cancel: nothing closes, nothing installs, no error for the page.
    const kept = guardedWindow()
    fake.windows = [kept]
    fake.dialog.showMessageBoxSync.mockReturnValueOnce(0)
    expect(await api.handle("install", sender)).toMatchObject({
      kind: "ready",
    })
    expect(fake.dialog.showMessageBoxSync).toHaveBeenCalledOnce()
    expect(kept.isDestroyed()).toBe(false)
    expect(quitAndInstall).not.toHaveBeenCalled()

    // Restart Anyway: asked once for both windows, then installs once the
    // last one has closed.
    const first = guardedWindow()
    const second = guardedWindow()
    fake.windows = [first, second]
    fake.dialog.showMessageBoxSync.mockReturnValueOnce(1)
    await api.handle("install", sender)
    expect(fake.dialog.showMessageBoxSync).toHaveBeenCalledTimes(2)
    expect(first.isDestroyed() && second.isDestroyed()).toBe(true)
    expect(quitAndInstall).toHaveBeenCalledOnce()
  })

  it("says the restart failed when a window never closes", async () => {
    const native = autoUpdater as unknown as EventEmitter
    const logError = vi.fn()
    const quitAndInstall = vi.fn()
    class FakeUpdater extends EventEmitter {
      updateConfigPath = ""
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: info,
      }))
      downloadUpdate = vi.fn(async () => {
        native.emit("update-downloaded")
      })
      quitAndInstall = quitAndInstall
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ MacUpdater: FakeUpdater }),
      releaseChannel: "",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError,
    })!
    const page = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: vi.fn(),
    })
    const sender = page as unknown as Electron.WebContents
    await api.handle("state", sender)
    await api.handle("check", sender)
    await api.handle("download", sender)
    const stuck = Object.assign(new EventEmitter(), {
      webContents: Object.assign(new EventEmitter(), {
        isDestroyed: () => false,
      }),
      isDestroyed: () => false,
      close: vi.fn(),
    })
    fake.windows = [stuck]
    const restarting = expect(api.handle("install", sender)).rejects.toThrow(
      "Restart failed"
    )
    await vi.advanceTimersByTimeAsync(10_000)
    await restarting
    expect(stuck.close).toHaveBeenCalledOnce()
    expect(quitAndInstall).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledWith(
      "Desktop update restart failed",
      expect.any(Error)
    )
  })

  it("uses NsisUpdater and listens on updater instance events on Windows x64", async () => {
    const winProcess = Object.create(process)
    Object.defineProperties(winProcess, {
      platform: { value: "win32" },
      arch: { value: "x64" },
    })
    vi.stubGlobal("process", winProcess)
    const winFile = "Ditto-3.30.0-win-x64.exe"
    const winInfo = {
      version: "3.30.0",
      files: [{ url: winFile, sha512: hash, size: 4 }],
      path: winFile,
      sha512: hash,
    }
    fake.net.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        draft: false,
        prerelease: false,
        published_at: "2026-11-03T00:00:00Z",
        tag_name: tag,
        assets: [winFile, "latest.yml"].map((name) => ({
          name,
          state: "uploaded",
          browser_download_url: `${base}/${name}`,
        })),
      }),
    })
    const quitAndInstall = vi.fn()
    let instance!: FakeNsisUpdater
    const captureInstance = (updater: FakeNsisUpdater) => {
      instance = updater
    }
    class FakeNsisUpdater extends EventEmitter {
      updateConfigPath = ""
      autoDownload = true
      allowDowngrade = true
      allowPrerelease = true
      autoInstallOnAppQuit = false
      constructor() {
        super()
        captureInstance(this)
      }
      setFeedURL = vi.fn()
      checkForUpdates = vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: winInfo,
      }))
      downloadUpdate = vi.fn(async () => {
        this.emit("update-downloaded")
      })
      quitAndInstall = quitAndInstall
    }
    const api = installDesktopUpdater({
      nativeRequire: () => ({ NsisUpdater: FakeNsisUpdater }),
      releaseChannel: "production",
      appOrigin: "ditto-desktop://app",
      signedBuild: true,
      logError: vi.fn(),
    })!
    expect(api).toBeDefined()
    const page = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: vi.fn(),
    })
    const sender = page as unknown as Electron.WebContents
    await api.handle("state", sender)
    await api.handle("check", sender)
    expect(instance.setFeedURL).toHaveBeenCalledWith({
      provider: "generic",
      url: base,
      // GitHub refuses several ranges in one request.
      useMultipleRangeRequest: false,
    })
    expect(await api.handle("download", sender)).toMatchObject({
      kind: "ready",
      version: "3.30.0",
    })
    await api.handle("install", sender)
    expect(quitAndInstall).toHaveBeenCalledOnce()
  })

  it("gates opt-in idle-only auto-updates on continuous quiescence, OS idle, and beforeunload guards", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "ditto-update-idle-"))
    try {
      let clock = 10_000_000
      let systemIdleSeconds = 60
      const registry = new LocalActivityRegistry({ now: () => clock })
      const quitAndInstall = vi.fn()
      const native = autoUpdater as unknown as EventEmitter

      class FakeMacUpdater extends EventEmitter {
        updateConfigPath = ""
        autoDownload = true
        allowDowngrade = true
        allowPrerelease = true
        autoInstallOnAppQuit = false
        setFeedURL = vi.fn()
        checkForUpdates = vi.fn(async () => ({
          isUpdateAvailable: true,
          updateInfo: info,
        }))
        downloadUpdate = vi.fn(async () => {
          queueMicrotask(() => native.emit("update-downloaded"))
        })
        quitAndInstall = quitAndInstall
      }

      const api = installDesktopUpdater({
        nativeRequire: () => ({ MacUpdater: FakeMacUpdater }),
        releaseChannel: "production",
        appOrigin: "ditto-desktop://app",
        signedBuild: true,
        logError: vi.fn(),
        activityRegistry: registry,
        getSystemIdleTimeSeconds: () => systemIdleSeconds,
        userDataDir: tempDir,
      })!

      const page = Object.assign(new EventEmitter(), {
        isDestroyed: () => false,
        send: vi.fn(),
      })
      const sender = page as unknown as Electron.WebContents

      // Default OFF: enabling opt-in persists and auto-downloads.
      const initial = await api.handle("state", sender)
      expect(initial?.autoUpdateWhenIdle).toBe(false)

      await api.handle("check", sender)
      const optedIn = await api.handle(
        "set-auto-update-when-idle",
        sender,
        true
      )
      expect(optedIn?.autoUpdateWhenIdle).toBe(true)

      await vi.waitFor(async () => {
        const snap = await api.handle("state", sender)
        expect(snap?.kind).toBe("ready")
      })

      // Active browser lease blocks idle auto-restart and appears in snapshot reasons.
      const browserLease = registry.acquireLease(
        "browser",
        "turn-1",
        "Built-in browser turn in progress"
      )
      clock += 20 * 60_000
      systemIdleSeconds = 600
      expect(await api.evaluateIdleAutoUpdate?.()).toBe(false)
      expect(quitAndInstall).not.toHaveBeenCalled()
      const blockedSnap = await api.handle("state", sender)
      expect(blockedSnap?.idleRestartBlockedReasons).toContain(
        "Built-in browser turn in progress"
      )

      // Release lease; must still wait full 10 min quiet window.
      browserLease.release()
      clock += 5 * 60_000
      expect(await api.evaluateIdleAutoUpdate?.()).toBe(false)

      // 10 min quiet reached, but OS idle < 5 min -> still blocked.
      clock += 5 * 60_000
      systemIdleSeconds = 120
      expect(await api.evaluateIdleAutoUpdate?.()).toBe(false)

      // Guarded window firing will-prevent-unload aborts cleanly without dialog.
      systemIdleSeconds = 600
      const guardedContents = Object.assign(new EventEmitter(), {
        isDestroyed: () => false,
        getURL: () => "ditto-desktop://app/",
      })
      const guardedWindow = Object.assign(new EventEmitter(), {
        isDestroyed: () => false,
        webContents: guardedContents,
        close() {
          guardedContents.emit("will-prevent-unload", {
            preventDefault: vi.fn(),
          })
        },
      })
      fake.windows = [guardedWindow]
      expect(await api.evaluateIdleAutoUpdate?.()).toBe(false)
      expect(quitAndInstall).not.toHaveBeenCalled()
      expect(fake.dialog.showMessageBoxSync).not.toHaveBeenCalled()
      expect(registry.isDraining()).toBe(false)

      // Once no guarded window blocks close, idle restart proceeds cleanly.
      fake.windows = []
      expect(await api.evaluateIdleAutoUpdate?.()).toBe(true)
      expect(quitAndInstall).toHaveBeenCalledOnce()
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
