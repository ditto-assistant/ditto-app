import { createHash } from "node:crypto"
import { spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  GOOGLE_MESSAGES_BRIDGE_MANIFEST,
  GoogleMessagesSidecarError,
  GoogleMessagesSidecarManager,
  type GoogleMessagesSidecarManifest,
  parseRetryAfterHeaderSeconds,
  resolveSidecarPlatformKey,
  validateSidecarDownloadURL,
} from "./googleMessagesSidecar"

function sha256Hex(content: Buffer | string): string {
  return createHash("sha256").update(content).digest("hex")
}

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "ditto-gm-sidecar-test-"))
}

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe("GoogleMessagesSidecarManager manifest & URL validation", () => {
  it("parses both numeric delta-seconds and HTTP-date Retry-After headers", () => {
    const now = Date.parse("2026-12-02T12:00:00.000Z")
    expect(parseRetryAfterHeaderSeconds("45", now)).toBe(45)
    expect(
      parseRetryAfterHeaderSeconds("Wed, 02 Dec 2026 12:02:00 GMT", now)
    ).toBe(120)
    expect(
      parseRetryAfterHeaderSeconds("Wed, 02 Dec 2026 11:59:00 GMT", now)
    ).toBe(0)
    expect(Number.isNaN(parseRetryAfterHeaderSeconds("not-a-date", now))).toBe(
      true
    )
    expect(Number.isNaN(parseRetryAfterHeaderSeconds(null, now))).toBe(true)
  })

  it("resolves supported platform/arch tuples and refuses unsupported ones", () => {
    expect(resolveSidecarPlatformKey("darwin", "arm64")).toBe("darwin-arm64")
    expect(resolveSidecarPlatformKey("darwin", "x64")).toBe("darwin-x64")
    expect(resolveSidecarPlatformKey("linux", "x64")).toBe("linux-x64")
    expect(resolveSidecarPlatformKey("win32", "x64")).toBe("win32-x64")
    expect(resolveSidecarPlatformKey("linux", "arm64")).toBeNull()
    expect(resolveSidecarPlatformKey("freebsd", "x64")).toBeNull()
  })

  it("allows only pinned HTTPS release hosts and rejects untrusted URLs", () => {
    expect(
      new URL(
        validateSidecarDownloadURL(
          "https://github.com/ditto-assistant/google-messages-bridge/releases/download/v0.1.0/google-messages-bridge-darwin-arm64",
          "ditto-assistant/google-messages-bridge"
        )
      ).hostname
    ).toBe("github.com")

    expect(
      new URL(
        validateSidecarDownloadURL(
          "https://objects.githubusercontent.com/github-production-release-asset-2e65be/asset",
          "ditto-assistant/google-messages-bridge"
        )
      ).hostname
    ).toBe("objects.githubusercontent.com")

    expect(
      new URL(
        validateSidecarDownloadURL(
          "https://release-assets.githubusercontent.com/some/asset",
          "ditto-assistant/google-messages-bridge"
        )
      ).hostname
    ).toBe("release-assets.githubusercontent.com")

    expect(
      new URL(
        validateSidecarDownloadURL(
          "https://downloads.heyditto.ai/google-messages-bridge/v0.1.0/bin",
          "ditto-assistant/google-messages-bridge"
        )
      ).hostname
    ).toBe("downloads.heyditto.ai")

    const rejected = [
      "http://github.com/ditto-assistant/google-messages-bridge/releases/download/v0.1.0/bin",
      "https://evil.example/google-messages-bridge-darwin-arm64",
      "https://github.com/other-org/google-messages-bridge/releases/download/v0.1.0/bin",
      "https://user:pass@github.com/ditto-assistant/google-messages-bridge/releases/download/v0.1.0/bin",
      "https://github.com:8443/ditto-assistant/google-messages-bridge/releases/download/v0.1.0/bin",
      "https://github.com/ditto-assistant/google-messages-bridge/releases/download/v0.1.0/../../evil",
    ]
    for (const url of rejected) {
      expect(() =>
        validateSidecarDownloadURL(
          url,
          "ditto-assistant/google-messages-bridge"
        )
      ).toThrowError(GoogleMessagesSidecarError)
    }
  })

  it.each([
    ["darwin", "arm64", "darwin-arm64"],
    ["darwin", "x64", "darwin-x64"],
    ["linux", "x64", "linux-x64"],
    ["win32", "x64", "win32-x64"],
  ] as const)(
    "configures the pinned release for %s/%s",
    (platform, arch, assetKey) => {
      expect(GOOGLE_MESSAGES_BRIDGE_MANIFEST.assets[assetKey].sha256).toMatch(
        /^[0-9a-f]{64}$/
      )
      const manager = new GoogleMessagesSidecarManager({
        userDataDir: tmpdir(),
        platform,
        arch,
        isPackaged: true,
      })

      expect(manager.isConfigured()).toBe(true)
    }
  )

  it("fails closed when the target asset has an empty SHA-256 digest", async () => {
    const dir = makeTempDir()
    tempDirs.push(dir)
    const unpinnedManifest: GoogleMessagesSidecarManifest = {
      ...GOOGLE_MESSAGES_BRIDGE_MANIFEST,
      assets: {
        ...GOOGLE_MESSAGES_BRIDGE_MANIFEST.assets,
        "darwin-arm64": {
          ...GOOGLE_MESSAGES_BRIDGE_MANIFEST.assets["darwin-arm64"],
          sha256: "",
        },
      },
    }
    const manager = new GoogleMessagesSidecarManager({
      userDataDir: dir,
      manifest: unpinnedManifest,
      platform: "darwin",
      arch: "arm64",
      isPackaged: true,
    })

    expect(manager.isConfigured()).toBe(false)
    await expect(manager.ensureInstalled()).rejects.toMatchObject({
      code: "unpinned_release",
    })
  })
})

describe("GoogleMessagesSidecarManager verified download & caching", () => {
  const payload = Buffer.from("#!/bin/sh\necho fake-bridge-binary\n")
  const validManifest: GoogleMessagesSidecarManifest = {
    version: "v0.1.0",
    repo: "ditto-assistant/google-messages-bridge",
    assets: {
      "darwin-arm64": {
        filename: "google-messages-bridge-darwin-arm64",
        sha256: sha256Hex(payload),
      },
      "darwin-x64": {
        filename: "google-messages-bridge-darwin-x64",
        sha256: sha256Hex(payload),
      },
      "linux-x64": {
        filename: "google-messages-bridge-linux-x64",
        sha256: sha256Hex(payload),
      },
      "win32-x64": {
        filename: "google-messages-bridge-win-x64.exe",
        sha256: sha256Hex(payload),
      },
    },
  }

  it("follows allowlisted redirects, verifies SHA-256 before chmod, installs atomically, and reuses verified cache", async () => {
    const dir = makeTempDir()
    tempDirs.push(dir)
    const chmodCalls: { path: string; mode: number }[] = []
    const fetchedUrls: string[] = []

    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString()
      fetchedUrls.push(url)
      if (url.startsWith("https://github.com/")) {
        return new Response(null, {
          status: 302,
          headers: {
            location:
              "https://objects.githubusercontent.com/github-production-release-asset/12345",
          },
        })
      }
      return new Response(payload, {
        status: 200,
        headers: { "content-length": String(payload.length) },
      })
    }) as unknown as typeof fetch

    const manager = new GoogleMessagesSidecarManager({
      userDataDir: dir,
      manifest: validManifest,
      platform: "darwin",
      arch: "arm64",
      fetchImpl,
      chmodImpl: async (target, mode) => {
        chmodCalls.push({ path: target, mode })
      },
    })

    expect(manager.isConfigured()).toBe(true)
    const installed = await manager.ensureInstalled()
    expect(installed).toBe(
      join(
        dir,
        "sidecars",
        "google-messages-bridge",
        "v0.1.0",
        "google-messages-bridge-darwin-arm64"
      )
    )
    expect(readFileSync(installed)).toEqual(payload)
    expect(chmodCalls).toHaveLength(1)
    expect(chmodCalls[0].mode).toBe(0o700)
    expect(fetchedUrls).toEqual([
      "https://github.com/ditto-assistant/google-messages-bridge/releases/download/v0.1.0/google-messages-bridge-darwin-arm64",
      "https://objects.githubusercontent.com/github-production-release-asset/12345",
    ])

    // Second call re-verifies the cached binary without hitting the network.
    const cached = await manager.ensureInstalled()
    expect(cached).toBe(installed)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it("refuses a tampered download, never calls chmod, and leaves no binary behind", async () => {
    const dir = makeTempDir()
    tempDirs.push(dir)
    const chmodImpl = vi.fn(async () => {})
    const fetchImpl = vi.fn(
      async () =>
        new Response(Buffer.from("tampered-binary-contents"), { status: 200 })
    ) as unknown as typeof fetch

    const manager = new GoogleMessagesSidecarManager({
      userDataDir: dir,
      manifest: validManifest,
      platform: "darwin",
      arch: "arm64",
      fetchImpl,
      chmodImpl,
    })

    await expect(manager.ensureInstalled()).rejects.toMatchObject({
      code: "checksum_mismatch",
    })
    expect(chmodImpl).not.toHaveBeenCalled()
    expect(() => statSync(manager.installPath())).toThrow()
  })

  it("refuses an untrusted redirect target without fetching it or calling chmod", async () => {
    const dir = makeTempDir()
    tempDirs.push(dir)
    const chmodImpl = vi.fn(async () => {})
    const fetchImpl = vi.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { location: "https://attacker.example/evil-binary" },
      })
    }) as unknown as typeof fetch

    const manager = new GoogleMessagesSidecarManager({
      userDataDir: dir,
      manifest: validManifest,
      platform: "linux",
      arch: "x64",
      fetchImpl,
      chmodImpl,
    })

    await expect(manager.ensureInstalled()).rejects.toMatchObject({
      code: "untrusted_url",
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(chmodImpl).not.toHaveBeenCalled()
  })

  it("enforces the maximum download size cap before writing unbounded bytes", async () => {
    const dir = makeTempDir()
    tempDirs.push(dir)
    const chmodImpl = vi.fn(async () => {})
    const fetchImpl = vi.fn(
      async () => new Response(Buffer.alloc(2048, 0x41), { status: 200 })
    ) as unknown as typeof fetch

    const manager = new GoogleMessagesSidecarManager({
      userDataDir: dir,
      manifest: validManifest,
      platform: "linux",
      arch: "x64",
      maxDownloadBytes: 512,
      fetchImpl,
      chmodImpl,
    })

    await expect(manager.ensureInstalled()).rejects.toMatchObject({
      code: "size_limit_exceeded",
    })
    expect(chmodImpl).not.toHaveBeenCalled()
    const root = join(dir, "sidecars", "google-messages-bridge")
    expect(
      readdirSync(root).filter((name) => name.startsWith(".staging-"))
    ).toEqual([])
  })

  it("detects on-disk cache tampering and replaces the file with a verified re-download", async () => {
    const dir = makeTempDir()
    tempDirs.push(dir)
    const fetchImpl = vi.fn(
      async () => new Response(payload, { status: 200 })
    ) as unknown as typeof fetch

    const manager = new GoogleMessagesSidecarManager({
      userDataDir: dir,
      manifest: validManifest,
      platform: "linux",
      arch: "x64",
      fetchImpl,
      chmodImpl: async () => {},
    })

    const installed = await manager.ensureInstalled()
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    // Corrupt cached binary on disk.
    writeFileSync(installed, Buffer.from("corrupted-on-disk"))
    const repaired = await manager.ensureInstalled()
    expect(repaired).toBe(installed)
    expect(readFileSync(installed)).toEqual(payload)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it("refuses overrideBinaryPath in packaged builds without smoke hooks", async () => {
    const dir = makeTempDir()
    tempDirs.push(dir)
    const fakeBin = join(dir, "fake-bin")
    writeFileSync(fakeBin, "x")
    const manager = new GoogleMessagesSidecarManager({
      userDataDir: dir,
      manifest: validManifest,
      isPackaged: true,
      smokeHooksEnabled: false,
      overrideBinaryPath: fakeBin,
    })

    await expect(manager.ensureInstalled()).rejects.toMatchObject({
      code: "untrusted_url",
    })
  })

  it("prunes superseded release version and abandoned staging directories after installing an updated manifest version", async () => {
    const dir = makeTempDir()
    tempDirs.push(dir)
    const bridgeRoot = join(dir, "sidecars", "google-messages-bridge")
    const oldVersionDir = join(bridgeRoot, "v0.0.9")
    const stagingDir = join(bridgeRoot, ".staging-abandoned")
    const unrelatedDir = join(bridgeRoot, "notes")
    mkdirSync(oldVersionDir, { recursive: true })
    mkdirSync(stagingDir, { recursive: true })
    mkdirSync(unrelatedDir, { recursive: true })
    writeFileSync(
      join(oldVersionDir, "google-messages-bridge-linux-x64"),
      "old"
    )
    writeFileSync(join(stagingDir, "partial.tmp"), "partial")

    const nextManifest: GoogleMessagesSidecarManifest = {
      ...validManifest,
      version: "v0.2.0",
    }
    const fetchImpl = vi.fn(
      async () => new Response(payload, { status: 200 })
    ) as unknown as typeof fetch

    const manager = new GoogleMessagesSidecarManager({
      userDataDir: dir,
      manifest: nextManifest,
      platform: "linux",
      arch: "x64",
      fetchImpl,
      chmodImpl: async () => {},
    })

    const installed = await manager.ensureInstalled()
    expect(existsSync(installed)).toBe(true)
    expect(existsSync(oldVersionDir)).toBe(false)
    expect(existsSync(stagingDir)).toBe(false)
    expect(existsSync(unrelatedDir)).toBe(true)
  })
})

describe("GoogleMessagesSidecarManager loopback process lifecycle", () => {
  it("spawns on 127.0.0.1 with BRIDGE_TOKEN only in env, authenticates requests, and exits on stop", async () => {
    const dir = makeTempDir()
    tempDirs.push(dir)

    // Tiny loopback HTTP server fixture simulating google-messages-bridge.
    const scriptPath = join(dir, "mock-bridge.cjs")
    const envReportPath = join(dir, "spawn-env.json")
    writeFileSync(
      scriptPath,
      `
const fs = require("node:fs");
const http = require("node:http");

const bindHost = process.env.BIND_HOST;
const port = Number(process.env.PORT);
const token = process.env.BRIDGE_TOKEN;
fs.writeFileSync(${JSON.stringify(envReportPath)}, JSON.stringify({
  argv: process.argv.slice(2),
  bindHost,
  port,
  tokenLength: token ? token.length : 0,
  exitOnStdinEof: process.env.BRIDGE_EXIT_ON_STDIN_EOF,
  parentPid: process.env.BRIDGE_PARENT_PID,
}));

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }
  if (req.headers.authorization !== "Bearer " + token) {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "unauthorized" }));
    return;
  }
  let body = "";
  req.on("data", (chunk) => { body += chunk; });
  req.on("end", () => {
    const parsed = JSON.parse(body || "{}");
    if (req.url === "/v1/connect") {
      for (const error of ["Google Messages requires additional verification", "Google Messages denied device lookup"]) {
        process.stdout.write(JSON.stringify({
          service: "google-messages-bridge",
          message: "failed to start Google Messages pairing",
          error,
        }) + "\\n");
      }
      for (const stage of ["fetch Messages configuration", "start Google-account pairing: failed to prepare gaia pairing", "start Google-account pairing: failed to prepare gaia pairing: HTTP 401", "start Google-account pairing: failed to prepare gaia pairing: HTTP 403", "start Google-account pairing: failed to prepare gaia pairing: unexpected http 429", "start Google-account pairing: failed to prepare gaia pairing: HTTP 503", "start Google-account pairing: failed to prepare gaia pairing: Post private", "start Google-account pairing: failed to prepare gaia pairing: context deadline exceeded", "start Google-account pairing: client init timed out", "start Google-account pairing: error processing server init", "start Google-account pairing"]) {
        process.stdout.write(JSON.stringify({
          service: "google-messages-bridge",
          message: "failed to start Google Messages pairing",
          error: stage + ": DO-NOT-LOG" + "x".repeat(24000),
        }) + "\\n");
      }
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({error:"DO-NOT-LOG"}));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, echo: parsed, path: req.url }));
  });
});

server.listen(port, bindHost, () => {
  const actual = server.address();
  fs.writeFileSync(${JSON.stringify(envReportPath)}, JSON.stringify({
    argv: process.argv.slice(2),
    bindHost,
    requestedPort: port,
    port: actual.port,
    tokenLength: token ? token.length : 0,
    exitOnStdinEof: process.env.BRIDGE_EXIT_ON_STDIN_EOF,
    parentPid: process.env.BRIDGE_PARENT_PID,
  }));
  process.stdout.write(JSON.stringify({
    event: "listening",
    addr: bindHost + ":" + actual.port,
    port: String(actual.port),
  }) + "\\n");
});
process.stdin.resume();
process.stdin.on("end", () => {
  server.close(() => process.exit(0));
});
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
`
    )

    let spawnedArgs: readonly string[] = ["UNSET"]
    const logged = Promise.withResolvers<void>()
    const logError = vi.fn((message: string) => {
      if (message === "Google Messages account pairing failed") logged.resolve()
    })
    const manager = new GoogleMessagesSidecarManager({
      logError,
      userDataDir: dir,
      isPackaged: false,
      overrideBinaryPath: scriptPath,
      spawnImpl: (binaryPath, args, env) => {
        spawnedArgs = args
        return spawn(process.execPath, [binaryPath, ...args], {
          stdio: ["pipe", "pipe", "pipe"],
          env,
        })
      },
      healthTimeoutMs: 5_000,
      stopGraceMs: 2_000,
    })

    try {
      const response = await manager.request<{
        ok: boolean
        path: string
        echo: { session: string }
      }>("/v1/sync", { session: "opaque-session" })

      expect(response).toEqual({
        ok: true,
        path: "/v1/sync",
        echo: { session: "opaque-session" },
      })
      expect(manager.isRunning()).toBe(true)
      expect(spawnedArgs).toEqual([])
      await expect(manager.request("/v1/connect", {})).rejects.toThrow(
        "Google Messages pairing request failed."
      )
      await logged.promise
      expect(logError.mock.calls).toEqual([
        [
          "Google Messages pairing failed during device lookup (403, verification required, code 49)",
        ],
        ["Google Messages pairing failed during device lookup (forbidden 403)"],
        ["Google Messages pairing failed during configuration"],
        ["Google Messages pairing failed during device lookup (unknown error)"],
        [
          "Google Messages pairing failed during device lookup (unauthenticated 401)",
        ],
        ["Google Messages pairing failed during device lookup (forbidden 403)"],
        ["Google Messages pairing failed during device lookup (rate limited)"],
        ["Google Messages pairing failed during device lookup (service error)"],
        ["Google Messages pairing failed during device lookup (network error)"],
        ["Google Messages pairing failed during device lookup (timeout)"],
        ["Google Messages phone did not respond before timeout"],
        ["Google Messages pairing failed during challenge validation"],
        ["Google Messages account pairing failed"],
      ])

      const report = JSON.parse(readFileSync(envReportPath, "utf8")) as {
        argv: string[]
        bindHost: string
        port: number
        tokenLength: number
        exitOnStdinEof: string
        parentPid: string
      }
      expect(report.argv).toEqual([])
      expect(report.bindHost).toBe("127.0.0.1")
      expect(report.port).toBeGreaterThan(0)
      expect(report.tokenLength).toBe(64)
      expect(report.exitOnStdinEof).toBe("1")
      expect(report.parentPid).toBe(String(process.pid))

      await manager.stop()
      expect(manager.isRunning()).toBe(false)

      // Already-aborted signals must cancel without launching the sidecar.
      const aborted = new AbortController()
      aborted.abort()
      await expect(
        manager.request("/v1/sync", {}, { signal: aborted.signal })
      ).rejects.toThrow(/cancelled/i)
      expect(manager.isRunning()).toBe(false)
    } finally {
      await manager.close()
    }
  })

  it("streams requestBinary responses and cancels immediately when exceeding 25 MiB", async () => {
    const dir = makeTempDir()
    tempDirs.push(dir)

    let cancelled = false
    let chunksPulled = 0
    const oneMiB = new Uint8Array(1024 * 1024)
    let mode: "ok" | "oversized" = "ok"

    const fetchImpl = vi.fn(async () => {
      if (mode === "ok") {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]))
            controller.enqueue(new Uint8Array([4, 5]))
            controller.close()
          },
        })
        return new Response(body, {
          status: 200,
          headers: { "content-type": "image/jpeg; charset=binary" },
        })
      }
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunksPulled += 1
          controller.enqueue(oneMiB)
        },
        cancel() {
          cancelled = true
        },
      })
      return new Response(body, {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      })
    }) as unknown as typeof fetch

    const manager = new GoogleMessagesSidecarManager({
      userDataDir: dir,
      isPackaged: false,
      fetchImpl,
    })
    // Simulate a running sidecar directly so requestBinary exercises fetchImpl.
    vi.spyOn(manager, "ensureRunning").mockResolvedValue({
      port: 41234,
      token: "tok",
    })

    const small = await manager.requestBinary("/v1/media/download", {})
    expect(small.contentType).toBe("image/jpeg")
    expect(Array.from(small.bytes)).toEqual([1, 2, 3, 4, 5])

    mode = "oversized"
    await expect(
      manager.requestBinary("/v1/media/download", {})
    ).rejects.toThrow(/25 MB download limit/i)
    expect(cancelled).toBe(true)
    expect(chunksPulled).toBeLessThanOrEqual(27)
  })
})

describe("Google Messages phone pairing errors", () => {
  it.each([
    [
      "Google Messages requires additional verification",
      "extra security check",
    ],
    ["Google Messages denied device lookup", "device list"],
    [
      "could not start pairing; check Google Messages on the Android phone and try again",
      "internet connection",
    ],
    [
      "no Android phone running Google Messages was found on this Google account",
      "same Google Account",
    ],
    [
      "the Android phone has not been online recently; open Google Messages on your phone and try again",
      "online",
    ],
    [
      "the emoji selected on the Android phone did not match; start again",
      "emoji",
    ],
    ["pairing was cancelled on the Android phone; start again", "cancelled"],
    [
      "pairing timed out waiting for confirmation on the Android phone; start again",
      "timed out",
    ],
    ["pairing expired; start again", "expired"],
  ])("surfaces only fixed recovery instructions for %s", async (raw, hint) => {
    const manager = new GoogleMessagesSidecarManager({
      userDataDir: makeTempDir(),
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ error: raw }, { status: 502 })),
    })
    vi.spyOn(manager, "ensureRunning").mockResolvedValue({
      port: 1,
      token: "test",
    })
    await expect(manager.request("/v1/connect", {})).rejects.toMatchObject({
      code: "pairing_failed",
      message: expect.stringContaining(hint),
    })
  })
})
