/**
 * On-demand verified downloader and loopback-only process manager for the
 * standalone AGPL-3.0 `google-messages-bridge` sidecar binary.
 *
 * Security & license invariants:
 * - Zero AGPL code is bundled in Ditto Desktop. The independent open-source
 *   binary is downloaded on demand from pinned GitHub Releases of
 *   `ditto-assistant/google-messages-bridge` when the user sets up Google
 *   Messages locally.
 * - Strict HTTPS host + path allowlist across the initial request and EVERY
 *   manual redirect hop (`github.com`, `objects.githubusercontent.com`,
 *   `release-assets.githubusercontent.com`, `downloads.heyditto.ai`).
 * - Atomic download to a non-executable `0o600` temp file -> streaming SHA-256
 *   verification against the pinned per-platform digest (constant-time compare)
 *   BEFORE `chmod 0o700` -> atomic rename into
 *   `<userData>/sidecars/google-messages-bridge/<version>/<asset>`.
 * - Re-verifies the cached binary's SHA-256 before every launch so on-disk
 *   tampering is refused.
 * - Spawns strictly on `BIND_HOST=127.0.0.1` with a free loopback `PORT`, a
 *   fresh 64-hex (256-bit) `BRIDGE_TOKEN` in env only (never argv or logs),
 *   and `BRIDGE_EXIT_ON_STDIN_EOF=1` + `BRIDGE_PARENT_PID` so no orphan
 *   process survives a Desktop crash.
 */
import { spawn } from "node:child_process"
import type { ChildProcess } from "node:child_process"
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto"
import { createWriteStream } from "node:fs"
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
} from "node:fs/promises"
import { createServer } from "node:net"
import { dirname, join, resolve } from "node:path"
import { deviceLookupFailure, pairingHints } from "./googleMessagesPairing"

export function parseRetryAfterHeaderSeconds(
  value: string | null,
  nowMs: number = Date.now()
): number {
  if (!value) return Number.NaN
  const trimmed = value.trim()
  if (!trimmed) return Number.NaN
  const numeric = Number(trimmed)
  if (Number.isFinite(numeric)) return numeric
  const parsedMs = Date.parse(trimmed)
  if (!Number.isFinite(parsedMs)) return Number.NaN
  const remaining = (parsedMs - nowMs) / 1000
  return remaining > 0 ? remaining : 0
}

export type SidecarPlatformKey =
  | "darwin-arm64"
  | "darwin-x64"
  | "linux-x64"
  | "win32-x64"

export interface SidecarAssetSpec {
  readonly filename: string
  /** Lowercase 64-char hex SHA-256 digest from the pinned GitHub Release SHA256SUMS.txt. */
  readonly sha256: string
}

export interface GoogleMessagesSidecarManifest {
  readonly version: string
  readonly repo: string
  readonly baseUrl?: string
  readonly assets: Readonly<Record<SidecarPlatformKey, SidecarAssetSpec>>
}

/**
 * Pinned release manifest for `ditto-assistant/google-messages-bridge`.
 *
 * The SHA-256 digests below were verified against the public `v0.3.1` release,
 * which includes Developer ID-signed and notarized macOS binaries.
 */
export const GOOGLE_MESSAGES_BRIDGE_MANIFEST: GoogleMessagesSidecarManifest = {
  version: "v0.3.1",
  repo: "ditto-assistant/google-messages-bridge",
  assets: {
    "darwin-arm64": {
      filename: "google-messages-bridge-darwin-arm64",
      sha256:
        "b3abc5855583fda30100dc0a1442e8c38228239574b28f17184a743d2a443205",
    },
    "darwin-x64": {
      filename: "google-messages-bridge-darwin-x64",
      sha256:
        "5cbc2756f67d0a0f38b359c745631b2e749bfb740d44394e88fbf7f058c94dd4",
    },
    "linux-x64": {
      filename: "google-messages-bridge-linux-x64",
      sha256:
        "adddcd0e9f7196661a77544788001b3c8c0ebdb3ab924e235b47c95499caa0df",
    },
    "win32-x64": {
      filename: "google-messages-bridge-win-x64.exe",
      sha256:
        "08de853c5d4f6b128b7e9f046ea40105a8e630ca11551845ee7b4f59c4019f45",
    },
  },
}

export type GoogleMessagesSidecarErrorCode =
  | "unsupported_platform"
  | "unpinned_release"
  | "untrusted_url"
  | "checksum_mismatch"
  | "size_limit_exceeded"
  | "download_failed"
  | "start_failed"
  | "request_failed"
  | "pairing_failed"

export class GoogleMessagesSidecarError extends Error {
  constructor(
    readonly code: GoogleMessagesSidecarErrorCode,
    message: string
  ) {
    super(message)
    this.name = "GoogleMessagesSidecarError"
  }
}

export const MAX_SIDECAR_DOWNLOAD_BYTES = 64 * 1024 * 1024
const MAX_REDIRECT_HOPS = 5
const DOWNLOAD_TIMEOUT_MS = 60_000
const HEALTH_TIMEOUT_MS = 15_000
const HEALTH_POLL_INTERVAL_MS = 25
const STOP_GRACE_MS = 4_000
const REQUEST_TIMEOUT_MS = 60_000

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/
const RELEASE_VERSION_PATTERN = /^v[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/
const ASSET_FILENAME_PATTERN = /^google-messages-bridge-[a-z0-9-]+(?:\.exe)?$/

const ALLOWED_DOWNLOAD_HOSTS: ReadonlySet<string> = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "downloads.heyditto.ai",
])

export function isValidSha256(value: unknown): value is string {
  return typeof value === "string" && SHA256_HEX_PATTERN.test(value)
}

export function resolveSidecarPlatformKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): SidecarPlatformKey | null {
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64"
  if (platform === "darwin" && arch === "x64") return "darwin-x64"
  if (platform === "linux" && arch === "x64") return "linux-x64"
  if (platform === "win32" && arch === "x64") return "win32-x64"
  return null
}

export function buildSidecarDownloadURL(
  manifest: GoogleMessagesSidecarManifest,
  asset: SidecarAssetSpec
): string {
  if (!RELEASE_VERSION_PATTERN.test(manifest.version)) {
    throw new GoogleMessagesSidecarError(
      "untrusted_url",
      "Invalid Google Messages bridge release version."
    )
  }
  if (!ASSET_FILENAME_PATTERN.test(asset.filename)) {
    throw new GoogleMessagesSidecarError(
      "untrusted_url",
      "Invalid Google Messages bridge asset filename."
    )
  }
  const base =
    manifest.baseUrl ??
    `https://github.com/${manifest.repo}/releases/download/${manifest.version}`
  const url = `${base.replace(/\/+$/, "")}/${asset.filename}`
  return validateSidecarDownloadURL(url, manifest.repo)
}

/**
 * Strictly validates an HTTPS download or redirect URL against the allowed
 * GitHub Release and Ditto mirror hostnames.
 */
export function validateSidecarDownloadURL(
  rawUrl: string,
  expectedRepo = GOOGLE_MESSAGES_BRIDGE_MANIFEST.repo
): string {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new GoogleMessagesSidecarError(
      "untrusted_url",
      "Google Messages bridge download URL is invalid."
    )
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== ""
  ) {
    throw new GoogleMessagesSidecarError(
      "untrusted_url",
      "Google Messages bridge downloads require a clean HTTPS URL."
    )
  }

  const host = parsed.hostname.toLowerCase()
  if (!ALLOWED_DOWNLOAD_HOSTS.has(host)) {
    throw new GoogleMessagesSidecarError(
      "untrusted_url",
      `Refused untrusted Google Messages bridge download host: ${host}`
    )
  }

  if (host === "github.com") {
    const expectedPrefix = `/${expectedRepo}/releases/download/`
    if (!parsed.pathname.startsWith(expectedPrefix)) {
      throw new GoogleMessagesSidecarError(
        "untrusted_url",
        "GitHub download path does not match the pinned Google Messages bridge repository."
      )
    }
  } else if (host === "downloads.heyditto.ai") {
    if (!parsed.pathname.startsWith("/google-messages-bridge/")) {
      throw new GoogleMessagesSidecarError(
        "untrusted_url",
        "Mirror download path does not match Google Messages bridge."
      )
    }
  }

  return parsed.toString()
}

function sha256Equal(actualHex: string, expectedHex: string): boolean {
  if (!isValidSha256(actualHex) || !isValidSha256(expectedHex)) return false
  return timingSafeEqual(
    Buffer.from(actualHex, "hex"),
    Buffer.from(expectedHex, "hex")
  )
}

async function hashFileSha256(filePath: string): Promise<string> {
  const bytes = await readFile(filePath)
  return createHash("sha256").update(bytes).digest("hex")
}

async function ensureDirectoryNoSymlink(
  baseDir: string,
  segments: readonly string[]
): Promise<string> {
  let current = baseDir
  await mkdir(current, { recursive: true, mode: 0o700 })
  for (const segment of segments) {
    current = join(current, segment)
    await mkdir(current, { recursive: true, mode: 0o700 })
    const info = await lstat(current)
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new GoogleMessagesSidecarError(
        "download_failed",
        "Sidecar storage path is not a regular directory."
      )
    }
    await chmod(current, 0o700).catch(() => {
      // POSIX mode bits are not enforced on Windows.
    })
  }
  return current
}

async function fetchAllowlistedWithRedirects(
  initialUrl: string,
  expectedRepo: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<Response> {
  let currentUrl = validateSidecarDownloadURL(initialUrl, expectedRepo)
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let response: Response
    try {
      response = await fetchImpl(currentUrl, {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        signal: controller.signal,
      })
    } catch (error) {
      throw new GoogleMessagesSidecarError(
        "download_failed",
        `Failed to fetch Google Messages bridge: ${error instanceof Error ? error.message : String(error)}`
      )
    } finally {
      clearTimeout(timer)
    }

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get("location")
      await response.body?.cancel().catch(() => {})
      if (!location) {
        throw new GoogleMessagesSidecarError(
          "download_failed",
          "Google Messages bridge redirect did not include a Location header."
        )
      }
      if (hop === MAX_REDIRECT_HOPS) {
        throw new GoogleMessagesSidecarError(
          "untrusted_url",
          "Google Messages bridge download exceeded maximum redirect hops."
        )
      }
      let nextUrl: string
      try {
        nextUrl = new URL(location, currentUrl).toString()
      } catch {
        throw new GoogleMessagesSidecarError(
          "untrusted_url",
          "Google Messages bridge redirect URL is invalid."
        )
      }
      currentUrl = validateSidecarDownloadURL(nextUrl, expectedRepo)
      continue
    }

    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {})
      throw new GoogleMessagesSidecarError(
        "download_failed",
        `Google Messages bridge download returned HTTP ${response.status}.`
      )
    }
    return response
  }

  throw new GoogleMessagesSidecarError(
    "untrusted_url",
    "Google Messages bridge download exceeded maximum redirect hops."
  )
}

export async function findFreeLoopbackPort(): Promise<number> {
  return new Promise<number>((resolvePort, rejectPort) => {
    const srv = createServer()
    srv.unref()
    srv.once("error", rejectPort)
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address()
      const port =
        address && typeof address === "object" ? address.port : undefined
      srv.close((closeErr) => {
        if (closeErr) rejectPort(closeErr)
        else if (!port || port < 1 || port > 65535)
          rejectPort(new Error("Could not allocate loopback port"))
        else resolvePort(port)
      })
    })
  })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveTimer) => setTimeout(resolveTimer, ms))
}

function waitForChildExit(
  child: ChildProcess,
  timeoutMs: number
): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true)
  }
  return new Promise<boolean>((resolveExit) => {
    const timer = setTimeout(() => {
      child.removeListener("exit", onExit)
      resolveExit(false)
    }, timeoutMs)
    const onExit = () => {
      clearTimeout(timer)
      resolveExit(true)
    }
    child.once("exit", onExit)
  })
}

export interface GoogleMessagesSidecarOptions {
  readonly userDataDir: string
  readonly manifest?: GoogleMessagesSidecarManifest
  readonly platform?: NodeJS.Platform
  readonly arch?: string
  readonly isPackaged?: boolean
  readonly smokeHooksEnabled?: boolean
  readonly overrideBinaryPath?: string
  readonly fetchImpl?: typeof fetch
  readonly spawnImpl?: (
    binaryPath: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv
  ) => ChildProcess
  readonly allocatePort?: () => Promise<number>
  readonly chmodImpl?: (path: string, mode: number) => Promise<void>
  readonly maxDownloadBytes?: number
  readonly healthTimeoutMs?: number
  readonly stopGraceMs?: number
  readonly logError?: (message: string, error?: unknown) => void
}

export interface SidecarRequestOptions {
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

export class GoogleMessagesSidecarManager {
  private readonly userDataDir: string
  private readonly manifest: GoogleMessagesSidecarManifest
  private readonly platform: NodeJS.Platform
  private readonly arch: string
  private readonly isPackaged: boolean
  private readonly smokeHooksEnabled: boolean
  private readonly overrideBinaryPath?: string
  private readonly fetchImpl: typeof fetch
  private readonly spawnImpl: (
    binaryPath: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv
  ) => ChildProcess
  private readonly allocatePort: (() => Promise<number>) | null
  private readonly chmodImpl: (path: string, mode: number) => Promise<void>
  private readonly maxDownloadBytes: number
  private readonly healthTimeoutMs: number
  private readonly stopGraceMs: number
  private readonly logError: (message: string, error?: unknown) => void

  private installFlight: Promise<string> | null = null
  private startFlight: Promise<{ port: number; token: string }> | null = null
  private startGeneration = 0
  private pendingChild: ChildProcess | null = null
  private child: ChildProcess | null = null
  private port: number | null = null
  private token: string | null = null
  private closing = false

  constructor(options: GoogleMessagesSidecarOptions) {
    this.userDataDir = resolve(options.userDataDir)
    this.manifest = options.manifest ?? GOOGLE_MESSAGES_BRIDGE_MANIFEST
    this.platform = options.platform ?? process.platform
    this.arch = options.arch ?? process.arch
    this.isPackaged = options.isPackaged ?? false
    this.smokeHooksEnabled = options.smokeHooksEnabled ?? false
    this.overrideBinaryPath = options.overrideBinaryPath
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.spawnImpl =
      options.spawnImpl ??
      ((binaryPath, args, env) =>
        spawn(binaryPath, [...args], {
          stdio: ["pipe", "pipe", "pipe"],
          env,
          windowsHide: true,
        }))
    this.allocatePort = options.allocatePort ?? null
    this.chmodImpl =
      options.chmodImpl ?? ((target, mode) => chmod(target, mode))
    this.maxDownloadBytes =
      options.maxDownloadBytes ?? MAX_SIDECAR_DOWNLOAD_BYTES
    this.healthTimeoutMs = options.healthTimeoutMs ?? HEALTH_TIMEOUT_MS
    this.stopGraceMs = options.stopGraceMs ?? STOP_GRACE_MS
    this.logError = options.logError ?? (() => {})
  }

  private resolveAsset(): {
    platformKey: SidecarPlatformKey
    asset: SidecarAssetSpec
  } {
    const platformKey = resolveSidecarPlatformKey(this.platform, this.arch)
    if (!platformKey) {
      throw new GoogleMessagesSidecarError(
        "unsupported_platform",
        `Local Google Messages bridge is not available for ${this.platform}/${this.arch}.`
      )
    }
    const asset = this.manifest.assets[platformKey]
    if (!asset || !ASSET_FILENAME_PATTERN.test(asset.filename)) {
      throw new GoogleMessagesSidecarError(
        "unsupported_platform",
        `No Google Messages bridge binary is defined for ${platformKey}.`
      )
    }
    return { platformKey, asset }
  }

  /**
   * Returns whether this build has either a pinned SHA-256 checksum for this
   * platform or an authorized dev/smoke local binary override.
   */
  isConfigured(): boolean {
    if (this.hasAuthorizedOverride()) return true
    try {
      const { asset } = this.resolveAsset()
      return isValidSha256(asset.sha256)
    } catch {
      return false
    }
  }

  private hasAuthorizedOverride(): boolean {
    if (!this.overrideBinaryPath) return false
    return !this.isPackaged || this.smokeHooksEnabled
  }

  private async resolveAuthorizedOverride(): Promise<string | null> {
    if (!this.overrideBinaryPath) return null
    if (this.isPackaged && !this.smokeHooksEnabled) {
      throw new GoogleMessagesSidecarError(
        "untrusted_url",
        "Binary overrides are disabled in packaged builds."
      )
    }
    const resolvedBinary = await realpath(this.overrideBinaryPath)
    if (this.smokeHooksEnabled && this.isPackaged) {
      const userDataReal = await realpath(this.userDataDir)
      const normalizedUserData = userDataReal.replace(/\\/g, "/")
      const normalizedBinary = resolvedBinary.replace(/\\/g, "/")
      const prefix = normalizedUserData.endsWith("/")
        ? normalizedUserData
        : `${normalizedUserData}/`
      if (!normalizedBinary.startsWith(prefix)) {
        throw new GoogleMessagesSidecarError(
          "untrusted_url",
          "Smoke sidecar binary must stay inside the disposable userData directory."
        )
      }
    }
    return resolvedBinary
  }

  installPath(): string {
    const { asset } = this.resolveAsset()
    if (!RELEASE_VERSION_PATTERN.test(this.manifest.version)) {
      throw new GoogleMessagesSidecarError(
        "untrusted_url",
        "Invalid Google Messages bridge release version."
      )
    }
    return join(
      this.userDataDir,
      "sidecars",
      "google-messages-bridge",
      this.manifest.version,
      asset.filename
    )
  }

  /**
   * Ensures the verified binary exists under
   * `<userData>/sidecars/google-messages-bridge/<version>/<asset>`.
   * Never marks an unverified file executable.
   */
  async ensureInstalled(): Promise<string> {
    const override = await this.resolveAuthorizedOverride()
    if (override) return override

    if (this.installFlight) return this.installFlight
    const flight = this.installBinary()
    this.installFlight = flight
    try {
      const installedPath = await flight
      await this.pruneSupersededVersions(installedPath)
      return installedPath
    } finally {
      if (this.installFlight === flight) this.installFlight = null
    }
  }

  private async pruneSupersededVersions(installedPath: string): Promise<void> {
    try {
      const bridgeRoot = dirname(dirname(installedPath))
      for (const entry of await readdir(bridgeRoot)) {
        if (
          entry === this.manifest.version ||
          (!entry.startsWith(".staging-") &&
            !RELEASE_VERSION_PATTERN.test(entry))
        ) {
          continue
        }
        await rm(join(bridgeRoot, entry), {
          recursive: true,
          force: true,
        }).catch(() => {})
      }
    } catch {
      // Best-effort cleanup must never block a healthy installation.
    }
  }

  private async installBinary(): Promise<string> {
    const { platformKey, asset } = this.resolveAsset()
    if (!isValidSha256(asset.sha256)) {
      throw new GoogleMessagesSidecarError(
        "unpinned_release",
        `Google Messages local bridge release checksum is not pinned yet for ${platformKey}.`
      )
    }

    const versionDir = await ensureDirectoryNoSymlink(this.userDataDir, [
      "sidecars",
      "google-messages-bridge",
      this.manifest.version,
    ])
    const targetPath = join(versionDir, asset.filename)

    // If an installed binary already exists, verify its SHA-256 before trusting it.
    try {
      const existing = await lstat(targetPath)
      if (existing.isSymbolicLink() || !existing.isFile()) {
        await rm(targetPath, { force: true, recursive: true })
      } else {
        const digest = await hashFileSha256(targetPath)
        if (sha256Equal(digest, asset.sha256)) {
          if (this.platform !== "win32") {
            await this.chmodImpl(targetPath, 0o700)
          }
          return targetPath
        }
        // Cached binary failed integrity verification; wipe before re-downloading.
        await rm(targetPath, { force: true })
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
        throw new GoogleMessagesSidecarError(
          "download_failed",
          "Could not prepare cached Google Messages bridge binary."
        )
      }
    }

    const downloadUrl = buildSidecarDownloadURL(this.manifest, asset)
    const response = await fetchAllowlistedWithRedirects(
      downloadUrl,
      this.manifest.repo,
      this.fetchImpl,
      DOWNLOAD_TIMEOUT_MS
    )

    const declaredLength = Number(response.headers.get("content-length") || 0)
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > this.maxDownloadBytes
    ) {
      await response.body?.cancel().catch(() => {})
      throw new GoogleMessagesSidecarError(
        "size_limit_exceeded",
        "Google Messages bridge download exceeded the safety size limit."
      )
    }

    const sidecarsRoot = dirname(versionDir)
    const stagingDir = await mkdtemp(join(sidecarsRoot, ".staging-"))
    await chmod(stagingDir, 0o700).catch(() => {})
    const tempFile = join(stagingDir, `${asset.filename}.${randomUUID()}.tmp`)

    try {
      const hasher = createHash("sha256")
      const writer = createWriteStream(tempFile, {
        flags: "wx",
        mode: 0o600,
      })
      let totalBytes = 0
      const reader = response.body!.getReader()
      try {
        while (true) {
          let chunkTimer: ReturnType<typeof setTimeout> | undefined
          const { done, value } = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) => {
              chunkTimer = setTimeout(() => {
                void reader.cancel().catch(() => {})
                reject(
                  new GoogleMessagesSidecarError(
                    "download_failed",
                    "Google Messages bridge download timed out."
                  )
                )
              }, DOWNLOAD_TIMEOUT_MS)
            }),
          ]).finally(() => {
            if (chunkTimer) clearTimeout(chunkTimer)
          })
          if (done) break
          const buf = Buffer.from(value)
          totalBytes += buf.byteLength
          if (totalBytes > this.maxDownloadBytes) {
            await reader.cancel().catch(() => {})
            throw new GoogleMessagesSidecarError(
              "size_limit_exceeded",
              "Google Messages bridge download exceeded the safety size limit."
            )
          }
          hasher.update(buf)
          if (!writer.write(buf)) {
            await new Promise<void>((res, rej) => {
              const onDrain = () => {
                writer.off("error", onError)
                res()
              }
              const onError = (error: Error) => {
                writer.off("drain", onDrain)
                rej(error)
              }
              writer.once("drain", onDrain)
              writer.once("error", onError)
            })
          }
        }
        await new Promise<void>((res, rej) => {
          writer.once("error", rej)
          writer.end(() => res())
        })
      } catch (error) {
        await reader.cancel().catch(() => {})
        writer.destroy()
        throw error
      }

      const actualSha256 = hasher.digest("hex")
      // CRITICAL: verify SHA-256 BEFORE making the binary executable.
      if (!sha256Equal(actualSha256, asset.sha256)) {
        throw new GoogleMessagesSidecarError(
          "checksum_mismatch",
          "Google Messages bridge failed SHA-256 verification and was discarded."
        )
      }

      if (this.platform !== "win32") {
        await this.chmodImpl(tempFile, 0o700)
      }
      await rename(tempFile, targetPath)
      return targetPath
    } finally {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  /**
   * Ensures the verified binary is installed and running on `127.0.0.1` with a
   * fresh bearer token and healthy `/health` endpoint.
   */
  async ensureRunning(): Promise<{ port: number; token: string }> {
    if (this.closing) {
      throw new GoogleMessagesSidecarError(
        "start_failed",
        "Google Messages bridge is shutting down."
      )
    }
    if (
      this.child &&
      this.child.exitCode === null &&
      this.child.signalCode === null &&
      this.port !== null &&
      this.token !== null
    ) {
      return { port: this.port, token: this.token }
    }
    if (this.startFlight) return this.startFlight
    const generation = this.startGeneration
    const flight = this.startProcess(generation)
    this.startFlight = flight
    try {
      return await flight
    } finally {
      if (this.startFlight === flight) this.startFlight = null
    }
  }

  private async startProcess(
    generation: number
  ): Promise<{ port: number; token: string }> {
    const binaryPath = await this.ensureInstalled()
    if (this.closing || generation !== this.startGeneration) {
      throw new GoogleMessagesSidecarError(
        "start_failed",
        "Google Messages bridge startup was stopped."
      )
    }

    let lastError: unknown
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (this.closing || generation !== this.startGeneration) {
        throw new GoogleMessagesSidecarError(
          "start_failed",
          "Google Messages bridge startup was stopped."
        )
      }
      const preallocatedPort = this.allocatePort ? await this.allocatePort() : 0
      if (this.closing || generation !== this.startGeneration) {
        throw new GoogleMessagesSidecarError(
          "start_failed",
          "Google Messages bridge startup was stopped."
        )
      }
      // 32 random bytes = 64 hex chars (>= 32 char minimum required by bridge).
      const token = randomBytes(32).toString("hex")
      const env: NodeJS.ProcessEnv = {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        ...(this.platform === "win32"
          ? {
              USERPROFILE: process.env.USERPROFILE,
              SYSTEMROOT: process.env.SYSTEMROOT,
              TEMP: process.env.TEMP,
              TMP: process.env.TMP,
            }
          : {}),
        BIND_HOST: "127.0.0.1",
        PORT: String(preallocatedPort),
        BRIDGE_TOKEN: token,
        BRIDGE_EXIT_ON_STDIN_EOF: "1",
        BRIDGE_PARENT_PID: String(process.pid),
        // `info` emits the structured JSON `listening` line with the kernel-bound
        // loopback port (`PORT=0`), eliminating any port-allocation TOCTOU race.
        LOG_LEVEL: "info",
      }

      let child: ChildProcess
      try {
        // Never pass BRIDGE_TOKEN or any secret in argv.
        child = this.spawnImpl(binaryPath, [], env)
      } catch (error) {
        lastError = error
        continue
      }

      this.pendingChild = child
      let spawnErrored = false
      child.on("error", (error) => {
        spawnErrored = true
        this.logError("Google Messages bridge process error", error)
      })
      // The protocol writes private errors to stdout. Keep only a fixed
      // stage label so a failed start can be diagnosed without credentials.
      child.stderr?.resume()
      let partial = ""
      child.stdout?.on("data", (chunk: Buffer) => {
        const lines = (partial + chunk.toString("utf8")).split("\n")
        partial = (lines.pop() ?? "").slice(-65_536)
        for (const line of lines) {
          if (!line.includes("failed to start Google Messages pairing"))
            continue
          try {
            const event = JSON.parse(line)
            if (
              event?.service !== "google-messages-bridge" ||
              event.message !== "failed to start Google Messages pairing" ||
              typeof event.error !== "string"
            )
              continue
            if (
              event.error === "Google Messages requires additional verification"
            ) {
              this.logError(
                "Google Messages pairing failed during device lookup (403, verification required, code 49)"
              )
            } else if (event.error === "Google Messages denied device lookup") {
              this.logError(
                "Google Messages pairing failed during device lookup (forbidden 403)"
              )
            } else if (
              event.error.startsWith("fetch Messages configuration:")
            ) {
              this.logError(
                "Google Messages pairing failed during configuration"
              )
            } else if (
              event.error.startsWith("start Google-account pairing:")
            ) {
              const cause = event.error.slice(
                "start Google-account pairing: ".length
              )
              if (cause.startsWith("failed to prepare gaia pairing:")) {
                this.logError(
                  `Google Messages pairing failed during device lookup (${deviceLookupFailure(cause)})`
                )
              } else if (cause.startsWith("client init timed out")) {
                this.logError(
                  "Google Messages phone did not respond before timeout"
                )
              } else if (cause.startsWith("error processing server init:")) {
                this.logError(
                  "Google Messages pairing failed during challenge validation"
                )
              } else {
                this.logError("Google Messages account pairing failed")
              }
            }
          } catch {
            // Non-JSON output and partial lines are never logged.
          }
        }
      })

      const clearIfCurrent = () => {
        if (this.pendingChild === child) {
          this.pendingChild = null
        }
        if (this.child === child) {
          this.child = null
          this.port = null
          this.token = null
        }
      }
      child.once("exit", clearIfCurrent)

      const shouldAbort = () =>
        spawnErrored || this.closing || generation !== this.startGeneration

      const boundPort =
        preallocatedPort > 0
          ? (child.stdout?.resume(), preallocatedPort)
          : await this.waitForListeningPort(child, shouldAbort)

      const healthy =
        boundPort !== null &&
        (await this.waitForHealth(boundPort, child, shouldAbort))
      if (this.pendingChild === child) {
        this.pendingChild = null
      }
      if (
        healthy &&
        boundPort !== null &&
        !this.closing &&
        generation === this.startGeneration
      ) {
        this.child = child
        this.port = boundPort
        this.token = token
        return { port: boundPort, token }
      }

      await this.terminateChild(child)
      if (this.closing || generation !== this.startGeneration) {
        throw new GoogleMessagesSidecarError(
          "start_failed",
          "Google Messages bridge startup was stopped."
        )
      }
      lastError = new Error("Google Messages bridge failed to become healthy.")
    }

    throw new GoogleMessagesSidecarError(
      "start_failed",
      lastError instanceof Error
        ? lastError.message
        : "Could not start local Google Messages bridge."
    )
  }

  /**
   * Reads the child's private stdout pipe for its structured JSON `listening`
   * event when spawned with `PORT=0`, ensuring the kernel-assigned loopback
   * port comes directly from our spawned child with no TOCTOU port race.
   */
  private async waitForListeningPort(
    child: ChildProcess,
    shouldAbort: () => boolean
  ): Promise<number | null> {
    const stdout = child.stdout
    if (!stdout) return null
    return await new Promise<number | null>((resolvePort) => {
      let settled = false
      let buffer = ""
      const finish = (port: number | null) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        stdout.off("data", onData)
        child.off("exit", onExit)
        // Keep draining stdout so the child never blocks on a full pipe.
        stdout.resume()
        resolvePort(port)
      }
      const onExit = () => finish(null)
      const onData = (chunk: Buffer | string) => {
        if (shouldAbort()) {
          finish(null)
          return
        }
        buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8")
        let newlineIdx = buffer.indexOf("\n")
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx).trim()
          buffer = buffer.slice(newlineIdx + 1)
          if (line.startsWith("{")) {
            try {
              const parsed = JSON.parse(line) as {
                event?: unknown
                addr?: unknown
                port?: unknown
              }
              if (
                parsed.event === "listening" &&
                typeof parsed.addr === "string" &&
                parsed.addr.startsWith("127.0.0.1:")
              ) {
                const parsedPort = Number(parsed.port)
                if (
                  Number.isInteger(parsedPort) &&
                  parsedPort >= 1 &&
                  parsedPort <= 65535 &&
                  parsed.addr === `127.0.0.1:${parsedPort}`
                ) {
                  finish(parsedPort)
                  return
                }
              }
            } catch {
              // Ignore non-JSON log lines.
            }
          }
          newlineIdx = buffer.indexOf("\n")
        }
        // Cap only the remaining incomplete trailing line after parsing all
        // complete lines so an earlier listening event is never discarded.
        if (buffer.length > 64 * 1024) {
          buffer = buffer.slice(-16 * 1024)
        }
      }
      const timer = setTimeout(() => finish(null), this.healthTimeoutMs)
      stdout.on("data", onData)
      child.once("exit", onExit)
      if (
        shouldAbort() ||
        child.exitCode !== null ||
        child.signalCode !== null
      ) {
        finish(null)
      }
    })
  }

  private async waitForHealth(
    port: number,
    child: ChildProcess,
    shouldAbort: () => boolean
  ): Promise<boolean> {
    const deadline = Date.now() + this.healthTimeoutMs
    const healthUrl = `http://127.0.0.1:${port}/health`
    const authCheckUrl = `http://127.0.0.1:${port}/v1/sync`
    while (Date.now() < deadline) {
      if (
        shouldAbort() ||
        child.exitCode !== null ||
        child.signalCode !== null
      ) {
        return false
      }
      try {
        const res = await this.fetchImpl(healthUrl, {
          method: "GET",
          redirect: "error",
          signal: AbortSignal.timeout(1_500),
        })
        if (res.ok) {
          const body = (await res.json().catch(() => null)) as {
            status?: string
          } | null
          if (body?.status === "ok") {
            // Confirm the listener enforces bearer authentication (401 without token).
            const authProbe = await this.fetchImpl(authCheckUrl, {
              method: "POST",
              redirect: "error",
              headers: { "Content-Type": "application/json" },
              body: "{}",
              signal: AbortSignal.timeout(1_500),
            })
            await authProbe.body?.cancel().catch(() => {})
            if (authProbe.status === 401) return true
          }
        } else {
          await res.body?.cancel().catch(() => {})
        }
      } catch {
        // Not listening yet.
      }
      await delay(HEALTH_POLL_INTERVAL_MS)
    }
    return false
  }

  private async terminateChild(child: ChildProcess): Promise<void> {
    try {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.end()
      }
    } catch {
      // Ignore stdin close errors during teardown.
    }
    if (child.exitCode !== null || child.signalCode !== null) return
    try {
      child.kill("SIGTERM")
    } catch {
      return
    }
    if (await waitForChildExit(child, this.stopGraceMs)) return
    try {
      child.kill("SIGKILL")
    } catch {
      // Already exited.
    }
    await waitForChildExit(child, 500)
  }

  /**
   * Sends an authenticated POST request strictly to the loopback bridge.
   */
  async request<T>(
    endpointPath:
      | "/v1/connect"
      | "/v1/sync"
      | "/v1/thread-messages"
      | "/v1/send",
    body: unknown,
    options: SidecarRequestOptions = {}
  ): Promise<T> {
    if (options.signal?.aborted) {
      throw new GoogleMessagesSidecarError(
        "request_failed",
        "Local Google Messages bridge request was cancelled."
      )
    }
    const { port, token } = await this.ensureRunning()
    if (options.signal?.aborted) {
      throw new GoogleMessagesSidecarError(
        "request_failed",
        "Local Google Messages bridge request was cancelled."
      )
    }
    const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onAbort = () => controller.abort()
    if (options.signal?.aborted) onAbort()
    else options.signal?.addEventListener("abort", onAbort, { once: true })

    try {
      const response = await this.fetchImpl(
        `http://127.0.0.1:${port}${endpointPath}`,
        {
          method: "POST",
          redirect: "error",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        }
      )
      const parsed = (await response.json().catch(() => null)) as
        | (T & { error?: string; retryAfterSeconds?: number })
        | null
      if (!response.ok) {
        const message =
          parsed && typeof parsed.error === "string" && parsed.error.trim()
            ? parsed.error.trim().slice(0, 280)
            : `Local Google Messages bridge returned HTTP ${response.status}.`
        const hint =
          endpointPath === "/v1/connect" ? pairingHints.get(message) : undefined
        const err = new GoogleMessagesSidecarError(
          hint ? "pairing_failed" : "request_failed",
          hint ??
            (endpointPath === "/v1/connect"
              ? "Google Messages pairing request failed."
              : message)
        ) as GoogleMessagesSidecarError & {
          httpStatus?: number
          retryAfterSeconds?: number
        }
        err.httpStatus = response.status
        const headerRetry = parseRetryAfterHeaderSeconds(
          response.headers.get("retry-after")
        )
        const bodyRetry =
          parsed && typeof parsed.retryAfterSeconds === "number"
            ? parsed.retryAfterSeconds
            : Number.NaN
        const retrySecs =
          Number.isFinite(bodyRetry) && bodyRetry > 0
            ? bodyRetry
            : Number.isFinite(headerRetry) && headerRetry > 0
              ? headerRetry
              : 0
        if (retrySecs > 0) {
          err.retryAfterSeconds = Math.ceil(retrySecs)
        }
        throw err
      }
      if (!parsed || typeof parsed !== "object") {
        throw new GoogleMessagesSidecarError(
          "request_failed",
          "Local Google Messages bridge returned an invalid response."
        )
      }
      return parsed
    } catch (error) {
      if (error instanceof GoogleMessagesSidecarError) throw error
      const cancelled = options.signal?.aborted === true
      throw new GoogleMessagesSidecarError(
        "request_failed",
        cancelled
          ? "Local Google Messages bridge request was cancelled."
          : error instanceof Error && error.name === "AbortError"
            ? "Local Google Messages bridge request timed out."
            : "Could not reach the local Google Messages bridge."
      )
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener("abort", onAbort)
    }
  }

  /**
   * Sends an authenticated binary-response POST request to the loopback bridge
   * (used for `/v1/media/download`), bounded to 25 MiB.
   */
  async requestBinary(
    endpointPath: "/v1/media/download",
    body: unknown,
    options: SidecarRequestOptions = {}
  ): Promise<{ bytes: Buffer; contentType: string }> {
    if (options.signal?.aborted) {
      throw new GoogleMessagesSidecarError(
        "request_failed",
        "Local Google Messages bridge request was cancelled."
      )
    }
    const { port, token } = await this.ensureRunning()
    if (options.signal?.aborted) {
      throw new GoogleMessagesSidecarError(
        "request_failed",
        "Local Google Messages bridge request was cancelled."
      )
    }
    const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onAbort = () => controller.abort()
    if (options.signal?.aborted) onAbort()
    else options.signal?.addEventListener("abort", onAbort, { once: true })

    try {
      const response = await this.fetchImpl(
        `http://127.0.0.1:${port}${endpointPath}`,
        {
          method: "POST",
          redirect: "error",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        }
      )
      if (!response.ok) {
        const parsed = (await response.json().catch(() => null)) as {
          error?: string
          retryAfterSeconds?: number
        } | null
        const message =
          parsed && typeof parsed.error === "string" && parsed.error.trim()
            ? parsed.error.trim().slice(0, 280)
            : `Local Google Messages bridge returned HTTP ${response.status}.`
        const err = new GoogleMessagesSidecarError(
          "request_failed",
          message
        ) as GoogleMessagesSidecarError & {
          httpStatus?: number
          retryAfterSeconds?: number
        }
        err.httpStatus = response.status
        const headerRetry = parseRetryAfterHeaderSeconds(
          response.headers.get("retry-after")
        )
        const bodyRetry =
          parsed && typeof parsed.retryAfterSeconds === "number"
            ? parsed.retryAfterSeconds
            : Number.NaN
        const retrySecs =
          Number.isFinite(bodyRetry) && bodyRetry > 0
            ? bodyRetry
            : Number.isFinite(headerRetry) && headerRetry > 0
              ? headerRetry
              : 0
        if (retrySecs > 0) err.retryAfterSeconds = Math.ceil(retrySecs)
        throw err
      }
      const maxMediaBytes = 25 * 1024 * 1024
      const chunks: Buffer[] = []
      let total = 0
      const reader = response.body?.getReader()
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value || value.byteLength === 0) continue
            total += value.byteLength
            if (total > maxMediaBytes) {
              await reader.cancel().catch(() => {})
              throw new GoogleMessagesSidecarError(
                "request_failed",
                "Attachment exceeds the 25 MB download limit."
              )
            }
            chunks.push(Buffer.from(value))
          }
        } finally {
          reader.releaseLock()
        }
      } else {
        const contentLength = Number(response.headers.get("content-length"))
        if (Number.isFinite(contentLength) && contentLength > maxMediaBytes) {
          throw new GoogleMessagesSidecarError(
            "request_failed",
            "Attachment exceeds the 25 MB download limit."
          )
        }
        const arrayBuf = await response.arrayBuffer()
        if (arrayBuf.byteLength > maxMediaBytes) {
          throw new GoogleMessagesSidecarError(
            "request_failed",
            "Attachment exceeds the 25 MB download limit."
          )
        }
        total = arrayBuf.byteLength
        chunks.push(Buffer.from(arrayBuf))
      }
      const bytes = Buffer.concat(chunks, total)
      const contentType =
        response.headers.get("content-type")?.split(";")[0]?.trim() ||
        "application/octet-stream"
      return { bytes, contentType }
    } catch (error) {
      if (error instanceof GoogleMessagesSidecarError) throw error
      const cancelled = options.signal?.aborted === true
      throw new GoogleMessagesSidecarError(
        "request_failed",
        cancelled
          ? "Local Google Messages bridge request was cancelled."
          : error instanceof Error && error.name === "AbortError"
            ? "Local Google Messages bridge request timed out."
            : "Could not reach the local Google Messages bridge."
      )
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener("abort", onAbort)
    }
  }

  /** Stops the running sidecar cleanly without marking the manager permanently closed. */
  async stop(): Promise<void> {
    this.startGeneration += 1
    const active = this.child
    const pending = this.pendingChild
    const flight = this.startFlight
    this.child = null
    this.pendingChild = null
    this.port = null
    this.token = null
    await Promise.allSettled([
      active ? this.terminateChild(active) : Promise.resolve(),
      pending && pending !== active
        ? this.terminateChild(pending)
        : Promise.resolve(),
      flight ? flight.catch(() => {}) : Promise.resolve(),
    ])
  }

  /** Permanently closes the manager (app quit). */
  async close(): Promise<void> {
    this.closing = true
    await this.stop()
  }

  /** Test/diagnostic accessor: whether a sidecar process is currently running. */
  isRunning(): boolean {
    return Boolean(
      this.child &&
      this.child.exitCode === null &&
      this.child.signalCode === null &&
      this.port !== null
    )
  }
}
