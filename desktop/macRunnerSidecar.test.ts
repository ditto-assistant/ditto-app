import { createHash } from "node:crypto"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const electron = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const invoked: unknown[][] = []
  const rendererListeners = new Map<
    string,
    Set<(...args: unknown[]) => unknown>
  >()
  const appListeners = new Map<string, ((...args: unknown[]) => unknown)[]>()
  return {
    handlers,
    invoked,
    rendererListeners,
    appListeners,
    userData: "/nonexistent",
    quit: vi.fn(),
    ipcMain: {
      handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
        handlers.set(channel, fn),
    },
    ipcRenderer: {
      invoke: async (...args: unknown[]) => {
        invoked.push(args)
        return { ok: true, value: true }
      },
      on: (channel: string, fn: (...args: unknown[]) => unknown) => {
        const set = rendererListeners.get(channel) ?? new Set()
        set.add(fn)
        rendererListeners.set(channel, set)
      },
      removeListener: (channel: string, fn: (...args: unknown[]) => unknown) =>
        rendererListeners.get(channel)?.delete(fn),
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
    whenReady: () => Promise.resolve(),
    getPath: () => electron.userData,
    getAppPath: () => "/nonexistent",
    getVersion: () => "3.416.3",
  },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: electron.ipcMain,
  ipcRenderer: electron.ipcRenderer,
}))

import {
  buildMacRunnerDownloadURLs,
  isMacRunnerSupportedPlatform,
  MAC_RUNNER_CHANNEL,
  MAC_RUNNER_CONSENT_VERSION,
  MAC_RUNNER_EVENT_CHANNEL,
  MAC_RUNNER_REQUIRED_RISK_IDS,
  MAC_RUNNER_SETTINGS_FILE,
  MAC_RUNNER_SIDECAR_MANIFEST,
  MacRunnerSidecarError,
  MacRunnerSidecarManager,
  type MacRunnerSidecarManifest,
  registerMacRunnerSidecar,
  validateMacRunnerConsent,
  validateMacRunnerDownloadURL,
} from "./macRunnerSidecar"

function sha256Hex(content: Buffer | string): string {
  return createHash("sha256").update(content).digest("hex")
}

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ditto-mac-runner-test-"))
  tempDirs.push(dir)
  return dir
}

const VALID_CONSENT = {
  consentVersion: MAC_RUNNER_CONSENT_VERSION,
  acknowledgedRiskIds: [...MAC_RUNNER_REQUIRED_RISK_IDS],
}

/**
 * Writes a real executable Node mock sidecar script that speaks the exact
 * `mac-runner sidecar` loopback protocol (stdout readiness JSON, Bearer token
 * auth, `/v1/health`, `/v1/status`, `/v1/attest`, `/v1/pause`, `/v1/resume`,
 * `/v1/shutdown`, and stdin EOF teardown).
 */
function createFakeSidecarBinary(
  dir: string,
  options: { exitOnShutdown?: boolean } = {}
): { path: string; bytes: Buffer; sha256: string; markerPath: string } {
  const markerPath = join(dir, "spawn-record.json")
  const scriptPath = join(dir, "fake-mac-runner")
  const exitOnShutdown = options.exitOnShutdown !== false
  const script = `#!${process.execPath}
const http = require("node:http");
const fs = require("node:fs");

const token = process.env.SIDECAR_TOKEN || "";
const host = process.env.SIDECAR_HOST || "127.0.0.1";
const port = Number(process.env.SIDECAR_PORT || "0");
let paused = false;

fs.writeFileSync(${JSON.stringify(markerPath)}, JSON.stringify({
  argv: process.argv.slice(2),
  host,
  portEnv: process.env.SIDECAR_PORT,
  tokenLength: token.length,
  tokenInArgv: process.argv.some((a) => token && a.includes(token)),
  exitOnStdinEof: process.env.SIDECAR_EXIT_ON_STDIN_EOF,
  parentPid: process.env.SIDECAR_PARENT_PID,
}));

function authorized(req) {
  return req.headers.authorization === "Bearer " + token;
}

const server = http.createServer((req, res) => {
  if (!authorized(req)) {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "unauthorized" }));
    return;
  }
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const bodyText = Buffer.concat(chunks).toString("utf8");
    let body = {};
    try { body = bodyText ? JSON.parse(bodyText) : {}; } catch {}

    if (req.method === "GET" && req.url === "/v1/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    if (req.method === "GET" && req.url === "/v1/status") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        paused,
        hardware: {
          chipModel: "Apple M4 Pro",
          hardwareModel: "Mac16,10",
          unifiedMemoryBytes: 24 * 1024 ** 3,
          totalPhysicalCores: 12,
          activeVmSlots: 0,
          maxVmSlots: Number(process.env.SIDECAR_MAX_VM_SLOTS || "1"),
          availableVmSlots: Number(process.env.SIDECAR_MAX_VM_SLOTS || "1"),
        },
        hostSecurityPosture: {
          tier2Eligible: true,
          highestEligibleTier: "tier2",
          blockingReasons: [],
          sip: { isEnabled: true, relaxedFlags: [] },
          ssv: { authenticatedRootEnabled: true, rootMountedFromSealedSnapshot: true },
          codeSignature: { isHardenedRuntime: true },
          secureEnclaveKeyBacked: true,
          collectedAt: "2026-12-21T10:00:00.000Z",
        },
      }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/pause") {
      paused = true;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ paused: true }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/resume") {
      paused = false;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ paused: false }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/attest") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        payload: {
          schemaVersion: 2,
          nodeId: "mac-node-test",
          challengeNonce: body.challenge || null,
          tier2Eligible: true,
          keyBacking: "secure-enclave",
        },
        publicKeyPEM: "-----BEGIN PUBLIC KEY-----\\nTEST\\n-----END PUBLIC KEY-----",
        publicKeyBase64: "dGVzdC1wdWJrZXk=",
        signatureAlgorithm: "ECDSA-P256-SHA256",
        signatureBase64: "dGVzdC1zaWc=",
      }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/shutdown") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ shuttingDown: true }));
      if (${JSON.stringify(exitOnShutdown)}) {
        setImmediate(() => server.close(() => process.exit(0)));
      }
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });
});

server.listen(port, host, () => {
  const addr = server.address();
  process.stdout.write(JSON.stringify({
    status: "ready",
    host: "127.0.0.1",
    port: addr.port,
  }) + "\\n");
});

if (process.env.SIDECAR_EXIT_ON_STDIN_EOF === "1") {
  process.stdin.resume();
  process.stdin.on("end", () => {
    server.close(() => process.exit(0));
  });
}
`
  writeFileSync(scriptPath, script, { mode: 0o700 })
  chmodSync(scriptPath, 0o700)
  const bytes = readFileSync(scriptPath)
  return { path: scriptPath, bytes, sha256: sha256Hex(bytes), markerPath }
}

const tempDirs: string[] = []
const activeManagers: MacRunnerSidecarManager[] = []

afterEach(async () => {
  while (activeManagers.length > 0) {
    const manager = activeManagers.pop()!
    await manager.close()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe("mac-runner platform guard, manifest, and URL allowlist", () => {
  it("supports only darwin-arm64 and reports unsupported_platform elsewhere", async () => {
    expect(isMacRunnerSupportedPlatform("darwin", "arm64")).toBe(true)
    expect(isMacRunnerSupportedPlatform("darwin", "x64")).toBe(false)
    expect(isMacRunnerSupportedPlatform("linux", "arm64")).toBe(false)
    expect(isMacRunnerSupportedPlatform("win32", "x64")).toBe(false)

    const dir = makeTempDir()
    const intelManager = new MacRunnerSidecarManager({
      userDataDir: dir,
      platform: "darwin",
      arch: "x64",
    })
    activeManagers.push(intelManager)

    const status = await intelManager.status()
    expect(status.supported).toBe(false)
    expect(status.unsupportedReason).toBe("unsupported_platform")
    expect(status.state).toBe("unsupported_platform")
    expect(status.installed).toBe(false)
    expect(status.running).toBe(false)

    await expect(intelManager.install(VALID_CONSENT)).rejects.toMatchObject({
      name: "MacRunnerSidecarError",
      code: "unsupported_platform",
    })
    await expect(
      intelManager.setEnabled(true, VALID_CONSENT)
    ).rejects.toMatchObject({
      code: "unsupported_platform",
    })
    await expect(intelManager.attest("nonce-1")).rejects.toMatchObject({
      code: "unsupported_platform",
    })
  })

  it("enforces strict HTTPS allowlist across ditto-assistant, omniaura, GitHub asset CDN, and Ditto mirror", () => {
    expect(
      new URL(
        validateMacRunnerDownloadURL(
          "https://github.com/ditto-assistant/mac-runner/releases/download/v0.4.0/mac-runner-darwin-arm64"
        )
      ).hostname
    ).toBe("github.com")
    expect(
      new URL(
        validateMacRunnerDownloadURL(
          "https://github.com/omniaura/mac-runner/releases/download/v0.4.0/mac-runner-darwin-arm64"
        )
      ).hostname
    ).toBe("github.com")
    expect(
      new URL(
        validateMacRunnerDownloadURL(
          "https://objects.githubusercontent.com/github-production-release-asset/asset"
        )
      ).hostname
    ).toBe("objects.githubusercontent.com")
    expect(
      new URL(
        validateMacRunnerDownloadURL(
          "https://release-assets.githubusercontent.com/some/asset"
        )
      ).hostname
    ).toBe("release-assets.githubusercontent.com")
    expect(
      new URL(
        validateMacRunnerDownloadURL(
          "https://downloads.heyditto.ai/mac-runner/v0.4.0/mac-runner-darwin-arm64"
        )
      ).hostname
    ).toBe("downloads.heyditto.ai")

    const rejected = [
      "http://github.com/ditto-assistant/mac-runner/releases/download/v0.4.0/mac-runner-darwin-arm64",
      "https://evil.example/mac-runner-darwin-arm64",
      "https://github.com/other-org/mac-runner/releases/download/v0.4.0/mac-runner-darwin-arm64",
      "https://user:pass@github.com/ditto-assistant/mac-runner/releases/download/v0.4.0/mac-runner-darwin-arm64",
      "https://github.com:8443/ditto-assistant/mac-runner/releases/download/v0.4.0/mac-runner-darwin-arm64",
      "https://downloads.heyditto.ai/other-tool/mac-runner-darwin-arm64",
      "https://github.com/ditto-assistant/mac-runner/releases/download/v0.4.0/../../evil",
    ]
    for (const url of rejected) {
      expect(() => validateMacRunnerDownloadURL(url)).toThrowError(
        MacRunnerSidecarError
      )
    }

    const urls = buildMacRunnerDownloadURLs(
      MAC_RUNNER_SIDECAR_MANIFEST,
      MAC_RUNNER_SIDECAR_MANIFEST.assets["darwin-arm64"]
    )
    expect(urls).toEqual([
      "https://github.com/ditto-assistant/mac-runner/releases/download/v1.26.0/mac-runner-darwin-arm64",
      "https://github.com/omniaura/mac-runner/releases/download/v1.26.0/mac-runner-darwin-arm64",
      "https://downloads.heyditto.ai/mac-runner/v1.26.0/mac-runner-darwin-arm64",
    ])
  })
})

describe("mac-runner consent gate (fail-closed)", () => {
  it("rejects missing, wrong-version, partial, or unknown risk acknowledgments", async () => {
    expect(() => validateMacRunnerConsent(null)).toThrowError(
      MacRunnerSidecarError
    )
    expect(() =>
      validateMacRunnerConsent({
        consentVersion: "mac-compute-v0",
        acknowledgedRiskIds: [...MAC_RUNNER_REQUIRED_RISK_IDS],
      })
    ).toThrowError(MacRunnerSidecarError)
    expect(() =>
      validateMacRunnerConsent({
        consentVersion: MAC_RUNNER_CONSENT_VERSION,
        acknowledgedRiskIds: MAC_RUNNER_REQUIRED_RISK_IDS.slice(0, 3),
      })
    ).toThrowError(MacRunnerSidecarError)
    expect(() =>
      validateMacRunnerConsent({
        consentVersion: MAC_RUNNER_CONSENT_VERSION,
        acknowledgedRiskIds: [...MAC_RUNNER_REQUIRED_RISK_IDS, "unknown_risk"],
      })
    ).toThrowError(MacRunnerSidecarError)

    const dir = makeTempDir()
    const fake = createFakeSidecarBinary(dir)
    const manager = new MacRunnerSidecarManager({
      userDataDir: dir,
      platform: "darwin",
      arch: "arm64",
      overrideBinaryPath: fake.path,
    })
    activeManagers.push(manager)

    await expect(
      manager.install({
        consentVersion: MAC_RUNNER_CONSENT_VERSION,
        acknowledgedRiskIds: ["separate_sidecar_bsl"],
      })
    ).rejects.toMatchObject({ code: "consent_required" })

    await expect(manager.setEnabled(true)).rejects.toMatchObject({
      code: "consent_required",
    })
    expect(existsSync(join(dir, MAC_RUNNER_SETTINGS_FILE))).toBe(false)
  })
})

describe("mac-runner download verification, tamper refusal, and loopback lifecycle", () => {
  it("refuses untrusted redirect hops and mismatched SHA-256 without chmod 0o700", async () => {
    const dir = makeTempDir()
    const payload = Buffer.from("#!/bin/sh\necho hi\n")
    const manifest: MacRunnerSidecarManifest = {
      ...MAC_RUNNER_SIDECAR_MANIFEST,
      assets: {
        "darwin-arm64": {
          filename: "mac-runner-darwin-arm64",
          sha256: sha256Hex(payload),
        },
      },
    }

    const chmodSpy = vi.fn(async () => {})
    const badRedirectFetch: typeof fetch = vi.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { location: "https://evil.example/payload" },
      })
    }) as unknown as typeof fetch

    const redirectManager = new MacRunnerSidecarManager({
      userDataDir: dir,
      platform: "darwin",
      arch: "arm64",
      manifest,
      fetchImpl: badRedirectFetch,
      chmodImpl: chmodSpy,
    })
    activeManagers.push(redirectManager)

    await expect(redirectManager.install(VALID_CONSENT)).rejects.toMatchObject({
      code: "untrusted_url",
    })
    expect(chmodSpy).not.toHaveBeenCalled()

    // Now test checksum mismatch on an allowlisted redirect.
    const tamperedFetch: typeof fetch = vi.fn(async (input) => {
      const url = String(input)
      if (url.startsWith("https://github.com/")) {
        return new Response(null, {
          status: 302,
          headers: {
            location: "https://objects.githubusercontent.com/asset/mac-runner",
          },
        })
      }
      return new Response(Buffer.from("tampered-bytes"), { status: 200 })
    }) as unknown as typeof fetch

    const tamperManager = new MacRunnerSidecarManager({
      userDataDir: makeTempDir(),
      platform: "darwin",
      arch: "arm64",
      manifest,
      fetchImpl: tamperedFetch,
      chmodImpl: chmodSpy,
    })
    activeManagers.push(tamperManager)

    await expect(tamperManager.install(VALID_CONSENT)).rejects.toMatchObject({
      code: "checksum_mismatch",
    })
    expect(chmodSpy).not.toHaveBeenCalled()
    expect(existsSync(tamperManager.installPath())).toBe(false)
  })

  it.skipIf(process.platform === "win32")(
    "downloads via allowlisted redirect, verifies SHA-256, spawns with env-only token, re-verifies before relaunch, and cleans up on uninstall",
    async () => {
      const dir = makeTempDir()
      const fakeDir = makeTempDir()
      const fake = createFakeSidecarBinary(fakeDir)

      const manifest: MacRunnerSidecarManifest = {
        ...MAC_RUNNER_SIDECAR_MANIFEST,
        assets: {
          "darwin-arm64": {
            filename: "mac-runner-darwin-arm64",
            sha256: fake.sha256,
          },
        },
      }

      const realFetch = globalThis.fetch
      const mockFetch: typeof fetch = vi.fn(async (input, init) => {
        const url = String(input)
        if (url.startsWith("http://127.0.0.1:")) {
          return realFetch(input, init)
        }
        if (url.startsWith("https://github.com/")) {
          return new Response(null, {
            status: 302,
            headers: {
              location:
                "https://objects.githubusercontent.com/asset/mac-runner",
            },
          })
        }
        return new Response(new Uint8Array(fake.bytes), { status: 200 })
      }) as unknown as typeof fetch

      const statusUpdates: unknown[] = []
      const manager = new MacRunnerSidecarManager({
        userDataDir: dir,
        platform: "darwin",
        arch: "arm64",
        manifest,
        fetchImpl: mockFetch,
        onStatusChange: (status) => statusUpdates.push(status),
      })
      activeManagers.push(manager)

      const installedStatus = await manager.install(VALID_CONSENT)
      expect(installedStatus.supported).toBe(true)
      expect(installedStatus.installed).toBe(true)
      expect(installedStatus.running).toBe(true)
      expect(installedStatus.enabled).toBe(true)
      expect(installedStatus.state).toBe("running")
      expect(installedStatus.consentValid).toBe(true)
      expect(installedStatus.hardware?.chipModel).toBe("Apple M4 Pro")
      expect(installedStatus.securityPosture?.tier2Eligible).toBe(true)
      expect(installedStatus.credits.settlementAsset).toBe("ditto_credits")
      expect(installedStatus.credits.cashPayoutSupported).toBe(false)

      // Config file is persisted with 0o600 permissions.
      const settingsStat = statSync(join(dir, MAC_RUNNER_SETTINGS_FILE))
      expect(settingsStat.mode & 0o777).toBe(0o600)

      // Spawn contract: `sidecar` arg, loopback port=0, 64-hex token in env only, stdin EOF enabled.
      const spawnRecord = JSON.parse(readFileSync(fake.markerPath, "utf8")) as {
        argv: string[]
        host: string
        portEnv: string
        tokenLength: number
        tokenInArgv: boolean
        exitOnStdinEof: string
        parentPid: string
      }
      expect(spawnRecord.argv).toEqual(["sidecar"])
      expect(spawnRecord.host).toBe("127.0.0.1")
      expect(spawnRecord.portEnv).toBe("0")
      expect(spawnRecord.tokenLength).toBe(64)
      expect(spawnRecord.tokenInArgv).toBe(false)
      expect(spawnRecord.exitOnStdinEof).toBe("1")
      expect(spawnRecord.parentPid).toBe(String(process.pid))

      // Pause, resume, preferences, and attestation all work over authenticated loopback HTTP.
      const paused = await manager.setPaused(true)
      expect(paused.state).toBe("paused")
      expect(paused.paused).toBe(true)

      const resumed = await manager.setPaused(false)
      expect(resumed.state).toBe("running")
      expect(resumed.paused).toBe(false)

      const updatedPrefs = await manager.updatePreferences({
        idleOnly: false,
        pauseOnBattery: false,
        maxVmSlots: 2,
      })
      expect(updatedPrefs.preferences.idleOnly).toBe(false)
      expect(updatedPrefs.preferences.pauseOnBattery).toBe(false)
      expect(updatedPrefs.preferences.maxVmSlots).toBe(2)

      const report = await manager.attest("challenge-abc-123")
      expect(report.payload.challengeNonce).toBe("challenge-abc-123")
      expect(report.signatureAlgorithm).toBe("ECDSA-P256-SHA256")

      // Stop and tamper with cached binary on disk -> relaunch MUST refuse with checksum_mismatch.
      await manager.setEnabled(false)
      expect(manager.isRunning()).toBe(false)
      writeFileSync(manager.installPath(), "#!/bin/sh\necho pwned\n")
      await expect(manager.setEnabled(true)).rejects.toMatchObject({
        code: "checksum_mismatch",
      })
      expect(manager.isRunning()).toBe(false)

      // Uninstall removes downloaded sidecar dir and resets enabled & consent.
      const afterUninstall = await manager.uninstall()
      expect(afterUninstall.installed).toBe(false)
      expect(afterUninstall.enabled).toBe(false)
      expect(afterUninstall.consent).toBeNull()
      expect(afterUninstall.state).toBe("not_installed")
      expect(existsSync(manager.sidecarRootDir)).toBe(false)
      expect(statusUpdates.length).toBeGreaterThan(0)
    }
  )

  it.skipIf(process.platform === "win32")(
    "tears down cleanly via stdin EOF when /v1/shutdown does not exit immediately",
    async () => {
      const dir = makeTempDir()
      const fakeDir = makeTempDir()
      const fake = createFakeSidecarBinary(fakeDir, { exitOnShutdown: false })

      const manager = new MacRunnerSidecarManager({
        userDataDir: dir,
        platform: "darwin",
        arch: "arm64",
        isPackaged: false,
        overrideBinaryPath: fake.path,
      })
      activeManagers.push(manager)

      const running = await manager.install(VALID_CONSENT)
      expect(running.running).toBe(true)

      await manager.stop()
      expect(manager.isRunning()).toBe(false)
    }
  )

  it("ignores DITTO_DESKTOP_MAC_RUNNER_BIN override in packaged builds", async () => {
    const dir = makeTempDir()
    const fakeDir = makeTempDir()
    const fake = createFakeSidecarBinary(fakeDir)
    const unpinnedManifest: MacRunnerSidecarManifest = {
      ...MAC_RUNNER_SIDECAR_MANIFEST,
      assets: {
        "darwin-arm64": {
          filename: "mac-runner-darwin-arm64",
          sha256: "",
        },
      },
    }

    const packagedManager = new MacRunnerSidecarManager({
      userDataDir: dir,
      manifest: unpinnedManifest,
      platform: "darwin",
      arch: "arm64",
      isPackaged: true,
      overrideBinaryPath: fake.path,
    })
    activeManagers.push(packagedManager)

    expect(packagedManager.isConfigured()).toBe(false)
    await expect(packagedManager.install(VALID_CONSENT)).rejects.toMatchObject({
      code: "unpinned_release",
    })
  })
})

describe("mac-runner preload & Electron IPC registration", () => {
  beforeEach(() => {
    electron.handlers.clear()
    electron.invoked.length = 0
    electron.rendererListeners.clear()
    electron.appListeners.clear()
    electron.quit.mockClear()
  })

  it("exposes frozen preload API with exact operations and filters status events", async () => {
    const { macRunnerPreload } = await import("./preloadMacRunner")
    expect(Object.isFrozen(macRunnerPreload)).toBe(true)
    expect(Object.keys(macRunnerPreload).sort()).toEqual([
      "attest",
      "getManifest",
      "install",
      "onStatus",
      "setEnabled",
      "setPaused",
      "status",
      "uninstall",
      "updatePreferences",
    ])

    await macRunnerPreload.status()
    await macRunnerPreload.getManifest()
    await macRunnerPreload.install(VALID_CONSENT)
    await macRunnerPreload.setEnabled(true)
    await macRunnerPreload.setPaused(true)
    await macRunnerPreload.updatePreferences({ idleOnly: false })
    await macRunnerPreload.attest("nonce")
    await macRunnerPreload.uninstall()

    expect(electron.invoked.map((call) => call.slice(0, 2))).toEqual([
      [MAC_RUNNER_CHANNEL, "status"],
      [MAC_RUNNER_CHANNEL, "get-manifest"],
      [MAC_RUNNER_CHANNEL, "install"],
      [MAC_RUNNER_CHANNEL, "set-enabled"],
      [MAC_RUNNER_CHANNEL, "set-paused"],
      [MAC_RUNNER_CHANNEL, "update-preferences"],
      [MAC_RUNNER_CHANNEL, "attest"],
      [MAC_RUNNER_CHANNEL, "uninstall"],
    ])

    const received: unknown[] = []
    const unsub = macRunnerPreload.onStatus((s) => received.push(s))
    const [listener] = electron.rendererListeners.get(MAC_RUNNER_EVENT_CHANNEL)!
    const validStatus = {
      supported: true,
      state: "running",
      installed: true,
      running: true,
      enabled: true,
      paused: false,
      consentValid: true,
      platform: "darwin-arm64",
      preferences: {
        idleOnly: true,
        pauseOnBattery: true,
        maxVmSlots: 1,
        quietHours: null,
      },
      credits: {
        mode: "managed_sn118_gamma_credits",
      },
    }
    listener({}, validStatus)
    listener({}, { ...validStatus, state: "bogus" })
    listener({}, null)
    expect(received).toEqual([validStatus])
    unsub()
    expect(electron.rendererListeners.get(MAC_RUNNER_EVENT_CHANNEL)?.size).toBe(
      0
    )
  })

  it("enforces trustedSender and drains cleanly on before-quit", async () => {
    const dir = makeTempDir()
    electron.userData = dir
    mkdirSync(dir, { recursive: true })
    let trusted = false
    const closeSpy = vi.fn(async () => {})

    registerMacRunnerSidecar({
      trustedSender: () => trusted,
      isAppContents: () => true,
      logError: () => {},
      managerFactory: () => {
        const mgr = new MacRunnerSidecarManager({
          userDataDir: dir,
          platform: "darwin",
          arch: "arm64",
        })
        mgr.close = closeSpy
        return mgr
      },
    })

    const handler = electron.handlers.get(MAC_RUNNER_CHANNEL)!
    expect(await handler({}, "status")).toEqual({
      ok: false,
      code: "unauthorized",
    })

    trusted = true
    const manifestRes = (await handler({}, "get-manifest")) as {
      ok: boolean
      value: { version: string; license: string }
    }
    expect(manifestRes.ok).toBe(true)
    expect(manifestRes.value.license).toBe("BSL-1.1")

    const [beforeQuit] = electron.appListeners.get("before-quit")!
    const event = { preventDefault: vi.fn() }
    beforeQuit(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })
})
