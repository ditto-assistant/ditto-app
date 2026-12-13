import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import os from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  BROWSER_LAUNCHER_APP_NAME,
  BROWSER_LAUNCHER_BUNDLE_ID,
  BROWSER_LAUNCHER_EXECUTABLE,
  BROWSER_LAUNCHER_OPEN_URL,
  createBrowserLauncherCoordinator,
  createBrowserLauncherInstaller,
  extractDittoBrowserLaunchUrlFromArgv,
  openOrFocusLocalBrowser,
  parseDittoBrowserLaunchUrl,
  type BrowserLauncherRuntimeLike,
} from "./browserLauncher"

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function createFakeBrowserLauncherApp(
  parentDir: string,
  {
    bundleId = BROWSER_LAUNCHER_BUNDLE_ID,
    version = "3.219.0",
    binaryContent = "#!/bin/sh\necho ditto-browser\n",
  } = {}
): string {
  const appPath = join(parentDir, BROWSER_LAUNCHER_APP_NAME)
  const macOSDir = join(appPath, "Contents", "MacOS")
  const resourcesDir = join(appPath, "Contents", "Resources")
  mkdirSync(macOSDir, { recursive: true })
  mkdirSync(resourcesDir, { recursive: true })
  const binaryPath = join(macOSDir, BROWSER_LAUNCHER_EXECUTABLE)
  writeFileSync(binaryPath, binaryContent)
  chmodSync(binaryPath, 0o755)
  writeFileSync(join(resourcesDir, "DittoBrowser.icns"), "fake-icns-bytes")
  writeFileSync(
    join(appPath, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${bundleId}</string>
<key>CFBundleExecutable</key><string>${BROWSER_LAUNCHER_EXECUTABLE}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>LSUIElement</key><true/>
</dict></plist>
`
  )
  return appPath
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe("parseDittoBrowserLaunchUrl", () => {
  it("accepts only the exact ditto://open-browser handoff URL", () => {
    expect(parseDittoBrowserLaunchUrl(BROWSER_LAUNCHER_OPEN_URL)).toEqual({
      ok: true,
      action: "open-browser",
    })
    expect(parseDittoBrowserLaunchUrl("ditto://open-browser/")).toEqual({
      ok: true,
      action: "open-browser",
    })
    expect(parseDittoBrowserLaunchUrl("DITTO://OPEN-BROWSER")).toEqual({
      ok: true,
      action: "open-browser",
    })
  })

  it("rejects untrusted schemes, paths, queries, fragments, ports, credentials, and control chars", () => {
    for (const bad of [
      "",
      "   ",
      null,
      undefined,
      42,
      "https://heyditto.ai",
      "ditto://settings",
      "ditto://open-browser/extra",
      "ditto://open-browser?initialUrl=https://evil.example",
      "ditto://open-browser?binaryPath=/tmp/evil",
      "ditto://open-browser#frag",
      "ditto://user:pass@open-browser",
      "ditto://open-browser:1234",
      "ditto://open-browser\n",
    ]) {
      expect(parseDittoBrowserLaunchUrl(bad)).toEqual({ ok: false })
    }
  })

  it("extracts a valid launch URL from process argv", () => {
    expect(
      extractDittoBrowserLaunchUrlFromArgv([
        "/Applications/Ditto.app/Contents/MacOS/Ditto",
        "--foo",
        "ditto://open-browser",
      ])
    ).toBe("ditto://open-browser")
    expect(
      extractDittoBrowserLaunchUrlFromArgv([
        "/Applications/Ditto.app/Contents/MacOS/Ditto",
        "ditto://open-browser?url=https://evil.example",
      ])
    ).toBeNull()
  })
})

describe("openOrFocusLocalBrowser", () => {
  it("launches through BrowserRuntime, restores minimized window, activates CDP target, and focuses the managed PID", async () => {
    const runtime: BrowserLauncherRuntimeLike = {
      launch: vi.fn().mockResolvedValue({ running: true, pid: 4242 }),
      getWindowBounds: vi.fn().mockResolvedValue({
        windowId: 7,
        targetId: "page-1",
        bounds: { windowState: "minimized" },
      }),
      setWindowState: vi.fn().mockResolvedValue({}),
      sendCdp: vi.fn().mockResolvedValue({}),
    }
    const activatePid = vi.fn().mockResolvedValue(undefined)

    const result = await openOrFocusLocalBrowser(runtime, { activatePid })
    expect(result).toEqual({ running: true, pid: 4242 })
    expect(runtime.launch).toHaveBeenCalledWith({})
    expect(runtime.getWindowBounds).toHaveBeenCalledTimes(1)
    expect(runtime.setWindowState).toHaveBeenCalledWith("normal", "page-1")
    expect(runtime.sendCdp).toHaveBeenCalledWith("Target.activateTarget", {
      targetId: "page-1",
    })
    expect(activatePid).toHaveBeenCalledWith(4242)
  })

  it("does not call setWindowState when already normal and tolerates best-effort focus errors", async () => {
    const logError = vi.fn()
    const runtime: BrowserLauncherRuntimeLike = {
      launch: vi.fn().mockResolvedValue({ running: true, pid: 9001 }),
      getWindowBounds: vi.fn().mockRejectedValue(new Error("no target yet")),
      setWindowState: vi.fn(),
      sendCdp: vi.fn(),
    }
    const activatePid = vi.fn().mockResolvedValue(undefined)

    const result = await openOrFocusLocalBrowser(runtime, {
      activatePid,
      logError,
    })
    expect(result).toEqual({ running: true, pid: 9001 })
    expect(runtime.setWindowState).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledTimes(1)
    expect(activatePid).toHaveBeenCalledWith(9001)
  })
})

describe("createBrowserLauncherCoordinator", () => {
  it("fails closed when local_computers is off and flushes cold-launch handoff once enabled within TTL", async () => {
    let clock = 10_000
    const openOrFocus = vi.fn().mockResolvedValue({ running: true, pid: 1001 })
    const coordinator = createBrowserLauncherCoordinator({
      openOrFocus,
      now: () => clock,
      pendingTtlMs: 30_000,
    })

    expect(coordinator.isAvailable()).toBe(false)

    // Cold-launch arrival before renderer reports feature flag: queued, not launched yet.
    const deferred = await coordinator.handleIncomingUrl(
      BROWSER_LAUNCHER_OPEN_URL
    )
    expect(deferred).toEqual({ ok: true, deferred: true })
    expect(openOrFocus).not.toHaveBeenCalled()

    // Initial false report while feature query is still pending does not launch or drop cold-launch queue.
    await coordinator.setAvailable(false)
    expect(openOrFocus).not.toHaveBeenCalled()

    // Feature flag resolves ON within TTL -> flushes queued handoff immediately.
    clock += 5_000
    const flushed = await coordinator.setAvailable(true)
    expect(flushed).toEqual({
      ok: true,
      launched: true,
      value: { running: true, pid: 1001 },
    })
    expect(openOrFocus).toHaveBeenCalledTimes(1)

    // Warm handoff while enabled runs immediately.
    const warm = await coordinator.handleIncomingUrl(BROWSER_LAUNCHER_OPEN_URL)
    expect(warm).toEqual({
      ok: true,
      launched: true,
      value: { running: true, pid: 1001 },
    })
    expect(openOrFocus).toHaveBeenCalledTimes(2)

    // Explicit flag OFF / sign-out fails closed immediately.
    await coordinator.setAvailable(false)
    const refused = await coordinator.handleIncomingUrl(
      BROWSER_LAUNCHER_OPEN_URL
    )
    expect(refused).toEqual({ ok: false, code: "feature_disabled" })
    expect(openOrFocus).toHaveBeenCalledTimes(2)
  })

  it("drops stale cold-launch requests after TTL expires", async () => {
    let clock = 1_000
    const openOrFocus = vi.fn().mockResolvedValue({ running: true })
    const coordinator = createBrowserLauncherCoordinator({
      openOrFocus,
      now: () => clock,
      pendingTtlMs: 10_000,
    })

    await coordinator.handleIncomingUrl(BROWSER_LAUNCHER_OPEN_URL)
    clock += 15_000
    const result = await coordinator.setAvailable(true)
    expect(result).toBeNull()
    expect(openOrFocus).not.toHaveBeenCalled()
  })

  it("refuses handoff when device is revoked or closed and ignores non-allowlisted URLs", async () => {
    let revoking = false
    let closed = false
    const openOrFocus = vi.fn().mockResolvedValue({ running: true })
    const coordinator = createBrowserLauncherCoordinator({
      openOrFocus,
      isRevoking: () => revoking,
      isClosed: () => closed,
    })
    await coordinator.setAvailable(true)

    expect(
      await coordinator.handleIncomingUrl("ditto://open-browser?url=evil")
    ).toEqual({ ok: false, code: "ignored" })

    revoking = true
    expect(
      await coordinator.handleIncomingUrl(BROWSER_LAUNCHER_OPEN_URL)
    ).toEqual({ ok: false, code: "device_revoked" })

    revoking = false
    closed = true
    expect(
      await coordinator.handleIncomingUrl(BROWSER_LAUNCHER_OPEN_URL)
    ).toEqual({ ok: false, code: "closed" })
    expect(openOrFocus).not.toHaveBeenCalled()
  })
})

describe("createBrowserLauncherInstaller", () => {
  it("reports unsupported on non-macOS platforms", async () => {
    const dir = makeTempDir("ditto-launcher-linux-")
    const installer = createBrowserLauncherInstaller({
      platform: "linux",
      getBundledAppPath: () => join(dir, BROWSER_LAUNCHER_APP_NAME),
    })

    const status = await installer.status()
    expect(status.supported).toBe(false)
    expect(status.installed).toBe(false)
    await expect(installer.install()).rejects.toThrow(/only available on macOS/)
  })

  it("installs, detects updates, updates in place, and uninstalls Ditto Browser.app cleanly", async () => {
    const root = makeTempDir("ditto-launcher-mac-")
    const bundledRoot = join(root, "bundled")
    const appsDir = join(root, "Applications")
    const userAppsDir = join(root, "UserApplications")
    mkdirSync(bundledRoot, { recursive: true })
    mkdirSync(appsDir, { recursive: true })

    const bundledApp = createFakeBrowserLauncherApp(bundledRoot, {
      version: "3.219.0",
      binaryContent: "#!/bin/sh\necho v1\n",
    })

    const installer = createBrowserLauncherInstaller({
      platform: "darwin",
      systemApplicationsDir: appsDir,
      userApplicationsDir: userAppsDir,
      getBundledAppPath: () => bundledApp,
    })

    const before = await installer.status()
    expect(before).toMatchObject({
      supported: true,
      bundled: true,
      installed: false,
      needsUpdate: false,
      targetDir: appsDir,
      installedPath: null,
    })

    const installed = await installer.install()
    const installedPath = join(appsDir, BROWSER_LAUNCHER_APP_NAME)
    expect(installed).toMatchObject({
      supported: true,
      bundled: true,
      installed: true,
      needsUpdate: false,
      installedPath,
    })
    expect(existsSync(installedPath)).toBe(true)

    // Modify bundled version -> status detects needsUpdate=true.
    createFakeBrowserLauncherApp(bundledRoot, {
      version: "3.220.0",
      binaryContent: "#!/bin/sh\necho v2\n",
    })
    const stale = await installer.status()
    expect(stale.installed).toBe(true)
    expect(stale.needsUpdate).toBe(true)

    // Explicit re-install updates the bundle atomically.
    const updated = await installer.install()
    expect(updated.installed).toBe(true)
    expect(updated.needsUpdate).toBe(false)
    expect(
      readFileSync(
        join(installedPath, "Contents", "MacOS", BROWSER_LAUNCHER_EXECUTABLE),
        "utf8"
      )
    ).toContain("v2")

    // Uninstall removes ONLY our verified bundle.
    const removed = await installer.uninstall()
    expect(removed.installed).toBe(false)
    expect(existsSync(installedPath)).toBe(false)
  })

  it("refuses to overwrite a symlinked path or unrelated app bundle in Applications", async () => {
    const root = makeTempDir("ditto-launcher-safe-")
    const bundledRoot = join(root, "bundled")
    const appsDir = join(root, "Applications")
    const decoyDir = join(root, "decoy")
    mkdirSync(bundledRoot, { recursive: true })
    mkdirSync(appsDir, { recursive: true })
    mkdirSync(decoyDir, { recursive: true })

    const bundledApp = createFakeBrowserLauncherApp(bundledRoot)
    const installer = createBrowserLauncherInstaller({
      platform: "darwin",
      systemApplicationsDir: appsDir,
      userApplicationsDir: join(root, "UserApplications"),
      getBundledAppPath: () => bundledApp,
    })

    // 1. Symlink at destination -> refused.
    symlinkSync(decoyDir, join(appsDir, BROWSER_LAUNCHER_APP_NAME))
    await expect(installer.install()).rejects.toThrow(/symlinked path/)
    rmSync(join(appsDir, BROWSER_LAUNCHER_APP_NAME))

    // 2. Unrelated bundle ID at destination -> refused and not removed by uninstall.
    createFakeBrowserLauncherApp(appsDir, {
      bundleId: "com.example.other-app",
    })
    expect((await installer.status()).installed).toBe(false)
    await expect(installer.install()).rejects.toThrow(
      /Another app already exists/
    )
    await installer.uninstall()
    expect(existsSync(join(appsDir, BROWSER_LAUNCHER_APP_NAME))).toBe(true)
  })

  it("falls back to ~/Applications when /Applications is not writable", async ({
    skip,
  }) => {
    if (process.platform === "win32") skip("Requires POSIX directory modes")
    const root = makeTempDir("ditto-launcher-fallback-")
    const bundledRoot = join(root, "bundled")
    const readonlyApps = join(root, "ReadOnlyApps")
    const userAppsDir = join(root, "UserApplications")
    mkdirSync(bundledRoot, { recursive: true })
    mkdirSync(readonlyApps, { recursive: true })
    chmodSync(readonlyApps, 0o555)

    try {
      const bundledApp = createFakeBrowserLauncherApp(bundledRoot)
      const installer = createBrowserLauncherInstaller({
        platform: "darwin",
        systemApplicationsDir: readonlyApps,
        userApplicationsDir: userAppsDir,
        getBundledAppPath: () => bundledApp,
      })

      const status = await installer.install()
      expect(status.installed).toBe(true)
      expect(status.installedPath).toBe(
        join(userAppsDir, BROWSER_LAUNCHER_APP_NAME)
      )
    } finally {
      chmodSync(readonlyApps, 0o755)
    }
  })

  it("refuses to install a shadow copy in ~/Applications when an existing copy in /Applications is unwritable", async ({
    skip,
  }) => {
    if (process.platform === "win32") skip("Requires POSIX directory modes")
    const root = makeTempDir("ditto-launcher-no-shadow-")
    const bundledRoot = join(root, "bundled")
    const readonlyApps = join(root, "ReadOnlyApps")
    const userAppsDir = join(root, "UserApplications")
    mkdirSync(bundledRoot, { recursive: true })
    mkdirSync(readonlyApps, { recursive: true })
    mkdirSync(userAppsDir, { recursive: true })

    // Existing older copy in /Applications, newer copy bundled in Ditto.app.
    createFakeBrowserLauncherApp(readonlyApps, {
      version: "3.218.0",
      binaryContent: "#!/bin/sh\necho old\n",
    })
    const bundledApp = createFakeBrowserLauncherApp(bundledRoot, {
      version: "3.219.0",
      binaryContent: "#!/bin/sh\necho new\n",
    })
    chmodSync(readonlyApps, 0o555)

    try {
      const installer = createBrowserLauncherInstaller({
        platform: "darwin",
        systemApplicationsDir: readonlyApps,
        userApplicationsDir: userAppsDir,
        getBundledAppPath: () => bundledApp,
      })

      await expect(installer.install()).rejects.toThrow(
        /Cannot update Ditto Browser\.app/
      )
      expect(existsSync(join(userAppsDir, BROWSER_LAUNCHER_APP_NAME))).toBe(
        false
      )
    } finally {
      chmodSync(readonlyApps, 0o755)
    }
  })
})

describe("browser-launcher native Swift watchdog", () => {
  it("shows a timeout alert before exiting and guards against concurrent completion", () => {
    const swiftSource = readFileSync(
      fileURLToPath(
        new URL(
          "./runtime/native-src/browser-launcher/main.swift",
          import.meta.url
        )
      ),
      "utf8"
    )

    const watchdogMatch = swiftSource.match(
      /let watchdog = DispatchWorkItem \{([\s\S]*?)\n\}/
    )
    expect(watchdogMatch).not.toBeNull()
    const watchdogBody = watchdogMatch![1]!

    const alertIdx = watchdogBody.indexOf("showAlert(")
    const exitIdx = watchdogBody.indexOf("exit(1)")
    expect(alertIdx).toBeGreaterThan(-1)
    expect(exitIdx).toBeGreaterThan(alertIdx)
    expect(watchdogBody).toContain('title: "Could not open Ditto Browser"')
    expect(watchdogBody).toContain("timed out")
    expect(watchdogBody).toContain("guard !didFinish else { return }")
    expect(swiftSource).toContain(
      "DispatchQueue.main.asyncAfter(deadline: .now() + 10.0, execute: watchdog)"
    )
  })
})
