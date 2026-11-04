import { EventEmitter } from "node:events"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const fake = vi.hoisted(() => ({
  app: {
    isPackaged: true,
    getVersion: () => "3.29.9",
    getAppPath: () => "/test/app",
  },
  net: { fetch: vi.fn() },
  dialog: { showMessageBox: vi.fn() },
  notify: vi.fn(),
}))
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events")
  return {
    app: fake.app,
    net: fake.net,
    dialog: fake.dialog,
    autoUpdater: new EventEmitter(),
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
    ;(autoUpdater as unknown as EventEmitter).removeAllListeners()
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
      appOrigin: "https://assistant.heyditto.ai",
    })!
    fake.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 })
    await api.check()
    expect(download).not.toHaveBeenCalled()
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
        appOrigin: "https://assistant.heyditto.ai",
      })
    ).toBeUndefined()
    expect(
      installDesktopUpdater({
        nativeRequire: require,
        releaseChannel: "",
        appOrigin: "https://staging-app.heyditto.ai",
      })
    ).toBeUndefined()
    expect(require).not.toHaveBeenCalled()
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
      appOrigin: "https://assistant.heyditto.ai",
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
})
