/**
 * On-demand verified downloader, consent gate, and loopback-only process
 * manager for the standalone BSL-1.1 `mac-runner` Desktop Sidecar
 * ("Ditto Mac Compute" — share idle Apple Silicon compute for Ditto Credits
 * via managed SN118 α→γ burn).
 *
 * Security & license invariants:
 * - Zero BSL / non-Apache code is bundled in `ditto-app`. The separate
 *   `mac-runner` binary is downloaded on demand ONLY after explicit user
 *   opt-in and risk acknowledgment (`consentVersion === "mac-compute-v1"` and
 *   all four required risk IDs).
 * - macOS Apple Silicon (`darwin-arm64`) only. Other platforms and Intel Macs
 *   gracefully report `unsupported_platform` without crashing.
 * - Strict HTTPS host + path allowlist across the initial request and EVERY
 *   manual redirect hop (`github.com`, `objects.githubusercontent.com`,
 *   `release-assets.githubusercontent.com`, `downloads.heyditto.ai`).
 * - Atomic download to a non-executable `0o600` temp file -> streaming SHA-256
 *   verification against the pinned digest (constant-time `timingSafeEqual`)
 *   BEFORE `chmod 0o700` -> atomic rename into
 *   `<userData>/sidecars/mac-runner/<version>/mac-runner`.
 * - Re-verifies the cached binary's SHA-256 before every launch so on-disk
 *   tampering is refused.
 * - Spawns `mac-runner sidecar` strictly on `127.0.0.1` (`SIDECAR_PORT=0`)
 *   with a fresh 64-hex (256-bit) `SIDECAR_TOKEN` in env only (never argv or
 *   logs), `SIDECAR_EXIT_ON_STDIN_EOF=1`, and `SIDECAR_PARENT_PID`.
 */
import { app, BrowserWindow, ipcMain } from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { spawn } from "node:child_process"
import type { ChildProcess } from "node:child_process"
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto"
import { existsSync, constants as fsConstants } from "node:fs"
import {
  access,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises"
import { dirname, join, resolve } from "node:path"

export const MAC_RUNNER_CHANNEL = "desktop:mac-runner"
export const MAC_RUNNER_EVENT_CHANNEL = "desktop:mac-runner-event"
export const MAC_RUNNER_SETTINGS_FILE = "mac-runner-compute.json"
export const MAC_RUNNER_CONSENT_VERSION = "mac-compute-v1" as const
export const MAC_RUNNER_SN118_NETUID = 118
export const MAC_RUNNER_PLATFORM_ENDPOINT = "/api/v5/mac-compute/status"

export const MAC_RUNNER_REQUIRED_RISK_IDS = [
  "separate_sidecar_bsl",
  "isolated_vm_workloads",
  "managed_sn118_gamma_credits",
  "hardware_power_beta_risks",
] as const

export type MacRunnerRiskId = (typeof MAC_RUNNER_REQUIRED_RISK_IDS)[number]

export interface MacRunnerConsentInput {
  readonly consentVersion: string
  readonly acknowledgedRiskIds: readonly string[]
}

export interface MacRunnerConsentReceipt {
  readonly consentVersion: typeof MAC_RUNNER_CONSENT_VERSION
  readonly acknowledgedAt: string
  readonly acknowledgedRiskIds: readonly MacRunnerRiskId[]
}

export interface MacRunnerQuietHours {
  readonly enabled: boolean
  readonly startHour: number
  readonly endHour: number
}

export interface MacRunnerPreferences {
  readonly idleOnly: boolean
  readonly pauseOnBattery: boolean
  readonly maxVmSlots: 1 | 2
  readonly quietHours: MacRunnerQuietHours | null
}

export interface MacRunnerPreferencesPatch {
  readonly idleOnly?: boolean
  readonly pauseOnBattery?: boolean
  readonly maxVmSlots?: 1 | 2
  readonly quietHours?: MacRunnerQuietHours | null
}

export interface MacRunnerAssetSpec {
  readonly filename: string
  /** Lowercase 64-char hex SHA-256 digest from the pinned release SHA256SUMS.txt. */
  readonly sha256: string
}

export interface MacRunnerSidecarManifest {
  readonly version: string
  readonly license: "BSL-1.1"
  readonly repo: string
  readonly fallbackRepos?: readonly string[]
  readonly baseUrl?: string
  readonly mirrorBaseUrl?: string
  readonly assets: Readonly<{
    "darwin-arm64": MacRunnerAssetSpec
  }>
}

/**
 * Pinned release manifest for the standalone BSL-1.1 `mac-runner` sidecar.
 *
 * The SHA-256 digest below was verified against the public `v1.26.1` release
 * of `ditto-assistant/mac-runner` (multi-pass adversarial security hardening),
 * signed with Developer ID Application (Omni Aura LLC, Team ID `HS4W876DT9`)
 * with Hardened Runtime enabled and notarized by Apple.
 */
export const MAC_RUNNER_SIDECAR_MANIFEST: MacRunnerSidecarManifest = {
  version: "v1.26.1",
  license: "BSL-1.1",
  repo: "ditto-assistant/mac-runner",
  fallbackRepos: ["omniaura/mac-runner"],
  mirrorBaseUrl: "https://downloads.heyditto.ai/mac-runner",
  assets: {
    "darwin-arm64": {
      filename: "mac-runner-darwin-arm64",
      sha256:
        "65638d4cf2e83ce0b9ee678606142fd2a34fe2f455fa5ea4f5580f782cae3198",
    },
  },
}

export type MacRunnerSidecarErrorCode =
  | "unsupported_platform"
  | "consent_required"
  | "unpinned_release"
  | "untrusted_url"
  | "checksum_mismatch"
  | "size_limit_exceeded"
  | "download_failed"
  | "not_installed"
  | "start_failed"
  | "request_failed"
  | "invalid_preferences"
  | "invalid_operation"

export class MacRunnerSidecarError extends Error {
  constructor(
    readonly code: MacRunnerSidecarErrorCode,
    message: string
  ) {
    super(message)
    this.name = "MacRunnerSidecarError"
  }
}

export interface MacRunnerHardwareSummary {
  readonly chipModel: string | null
  readonly hardwareModel: string | null
  readonly unifiedMemoryBytes: number | null
  readonly totalPhysicalCores: number | null
  readonly activeVmSlots: number
  readonly maxVmSlots: number
  readonly availableVmSlots: number
}

export interface MacRunnerSecurityPostureSummary {
  readonly tier2Eligible: boolean
  readonly highestEligibleTier: string
  readonly blockingReasons: readonly string[]
  readonly sipEnabled: boolean | null
  readonly ssvSealed: boolean | null
  readonly hardenedRuntime: boolean | null
  readonly secureEnclaveKeyBacked: boolean | null
  readonly collectedAt: string | null
}

export interface MacRunnerCreditsSummary {
  readonly mode: "managed_sn118_gamma_credits"
  readonly settlementAsset: "ditto_credits"
  readonly cashPayoutSupported: false
  readonly sn118Netuid: number
  readonly managedRegistrationStatus: "not_enrolled" | "pending_sync" | "active"
  readonly pendingCreditsUsd: string
  readonly lifetimeCreditsUsd: string
  readonly lastSyncedAt: string | null
  readonly platformEndpoint: string
}

export type MacRunnerState =
  | "unsupported_platform"
  | "not_installed"
  | "stopped"
  | "starting"
  | "running"
  | "paused"
  | "error"

export interface MacRunnerStatus {
  readonly supported: boolean
  readonly unsupportedReason: "unsupported_platform" | null
  readonly platform: string
  readonly state: MacRunnerState
  readonly installed: boolean
  readonly installedVersion: string | null
  readonly running: boolean
  readonly enabled: boolean
  readonly paused: boolean
  readonly manifestConfigured: boolean
  readonly usingDevOverride: boolean
  readonly consent: MacRunnerConsentReceipt | null
  readonly consentValid: boolean
  readonly preferences: MacRunnerPreferences
  readonly hardware: MacRunnerHardwareSummary | null
  readonly securityPosture: MacRunnerSecurityPostureSummary | null
  readonly credits: MacRunnerCreditsSummary
  readonly lastError: { readonly code: string; readonly message: string } | null
}

export interface MacRunnerManifestSummary {
  readonly version: string
  readonly license: "BSL-1.1"
  readonly repo: string
  readonly fallbackRepos: readonly string[]
  readonly mirrorBaseUrl: string | null
  readonly assetFilename: string
  readonly sha256Pinned: boolean
  readonly sha256: string | null
  readonly requiredConsentVersion: typeof MAC_RUNNER_CONSENT_VERSION
  readonly requiredRiskIds: readonly MacRunnerRiskId[]
}

export interface MacRunnerAttestationReport {
  readonly payload: Record<string, unknown>
  readonly publicKeyPEM: string
  readonly publicKeyBase64: string
  readonly signatureAlgorithm: string
  readonly signatureBase64: string
}

interface StoredMacRunnerConfig {
  v: 1
  enabled: boolean
  paused: boolean
  consent: MacRunnerConsentReceipt | null
  preferences: MacRunnerPreferences
}

export const MAX_MAC_RUNNER_DOWNLOAD_BYTES = 128 * 1024 * 1024
const MAX_REDIRECT_HOPS = 5
const DOWNLOAD_TIMEOUT_MS = 60_000
const READY_TIMEOUT_MS = 15_000
const STOP_GRACE_MS = 4_000
const REQUEST_TIMEOUT_MS = 15_000
const SHUTDOWN_TIMEOUT_MS = 1_500

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/
const RELEASE_VERSION_PATTERN = /^v[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/
const ASSET_FILENAME_PATTERN = /^mac-runner-[a-z0-9-]+$/
const ALLOWED_GITHUB_REPOS: ReadonlySet<string> = new Set([
  "ditto-assistant/mac-runner",
  "omniaura/mac-runner",
])
const ALLOWED_DOWNLOAD_HOSTS: ReadonlySet<string> = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "downloads.heyditto.ai",
])
const REQUIRED_RISK_ID_SET: ReadonlySet<string> = new Set(
  MAC_RUNNER_REQUIRED_RISK_IDS
)

export const DEFAULT_MAC_RUNNER_PREFERENCES: MacRunnerPreferences =
  Object.freeze({
    idleOnly: true,
    pauseOnBattery: true,
    maxVmSlots: 1,
    quietHours: null,
  })

export function isValidSha256(value: unknown): value is string {
  return typeof value === "string" && SHA256_HEX_PATTERN.test(value)
}

export function isMacRunnerSupportedPlatform(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): boolean {
  return platform === "darwin" && arch === "arm64"
}

export function validateMacRunnerConsent(
  input: unknown,
  nowIso: () => string = () => new Date().toISOString()
): MacRunnerConsentReceipt {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new MacRunnerSidecarError(
      "consent_required",
      "Explicit opt-in consent and risk acknowledgments are required before installing or enabling Ditto Mac Compute."
    )
  }
  const record = input as Record<string, unknown>
  if (record.consentVersion !== MAC_RUNNER_CONSENT_VERSION) {
    throw new MacRunnerSidecarError(
      "consent_required",
      `Consent version must be ${MAC_RUNNER_CONSENT_VERSION}.`
    )
  }
  if (!Array.isArray(record.acknowledgedRiskIds)) {
    throw new MacRunnerSidecarError(
      "consent_required",
      "All required Mac Compute risk acknowledgments must be explicitly confirmed."
    )
  }
  const provided = new Set<string>()
  for (const item of record.acknowledgedRiskIds) {
    if (typeof item !== "string" || !REQUIRED_RISK_ID_SET.has(item)) {
      throw new MacRunnerSidecarError(
        "consent_required",
        "Consent contains an unrecognized risk acknowledgment."
      )
    }
    provided.add(item)
  }
  const missing = MAC_RUNNER_REQUIRED_RISK_IDS.filter((id) => !provided.has(id))
  if (missing.length > 0) {
    throw new MacRunnerSidecarError(
      "consent_required",
      `Missing required Mac Compute risk acknowledgments: ${missing.join(", ")}.`
    )
  }
  const acknowledgedAt =
    typeof record.acknowledgedAt === "string" &&
    Number.isFinite(Date.parse(record.acknowledgedAt))
      ? record.acknowledgedAt
      : nowIso()
  return {
    consentVersion: MAC_RUNNER_CONSENT_VERSION,
    acknowledgedAt,
    acknowledgedRiskIds: [...MAC_RUNNER_REQUIRED_RISK_IDS],
  }
}

function isValidConsentReceipt(
  value: unknown
): value is MacRunnerConsentReceipt {
  try {
    if (!value || typeof value !== "object") return false
    const candidate = value as Record<string, unknown>
    if (
      typeof candidate.acknowledgedAt !== "string" ||
      !Number.isFinite(Date.parse(candidate.acknowledgedAt))
    ) {
      return false
    }
    validateMacRunnerConsent(candidate)
    return true
  } catch {
    return false
  }
}

function allowedReposForManifest(
  manifest: MacRunnerSidecarManifest
): readonly string[] {
  const repos = [manifest.repo, ...(manifest.fallbackRepos ?? [])].filter(
    (repo) => ALLOWED_GITHUB_REPOS.has(repo)
  )
  return [...new Set(repos)]
}

/**
 * Strictly validates an HTTPS download or redirect URL against the allowed
 * GitHub Release and Ditto mirror hostnames.
 */
export function validateMacRunnerDownloadURL(
  rawUrl: string,
  allowedRepos: readonly string[] = [
    MAC_RUNNER_SIDECAR_MANIFEST.repo,
    ...(MAC_RUNNER_SIDECAR_MANIFEST.fallbackRepos ?? []),
  ]
): string {
  if (rawUrl.includes("..")) {
    throw new MacRunnerSidecarError(
      "untrusted_url",
      "Mac Runner sidecar download URL must not contain path traversal segments."
    )
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new MacRunnerSidecarError(
      "untrusted_url",
      "Mac Runner sidecar download URL is invalid."
    )
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== ""
  ) {
    throw new MacRunnerSidecarError(
      "untrusted_url",
      "Mac Runner sidecar downloads require a clean HTTPS URL."
    )
  }

  const host = parsed.hostname.toLowerCase()
  if (!ALLOWED_DOWNLOAD_HOSTS.has(host)) {
    throw new MacRunnerSidecarError(
      "untrusted_url",
      `Refused untrusted Mac Runner sidecar download host: ${host}`
    )
  }

  if (host === "github.com") {
    const permitted = allowedRepos.filter((repo) =>
      ALLOWED_GITHUB_REPOS.has(repo)
    )
    const matchesRepo = permitted.some((repo) =>
      parsed.pathname.startsWith(`/${repo}/releases/download/`)
    )
    if (!matchesRepo) {
      throw new MacRunnerSidecarError(
        "untrusted_url",
        "GitHub download path does not match an allowed mac-runner repository."
      )
    }
  } else if (host === "downloads.heyditto.ai") {
    if (!parsed.pathname.startsWith("/mac-runner/")) {
      throw new MacRunnerSidecarError(
        "untrusted_url",
        "Mirror download path does not match mac-runner."
      )
    }
  }

  return parsed.toString()
}

export function buildMacRunnerDownloadURLs(
  manifest: MacRunnerSidecarManifest,
  asset: MacRunnerAssetSpec
): string[] {
  if (!RELEASE_VERSION_PATTERN.test(manifest.version)) {
    throw new MacRunnerSidecarError(
      "untrusted_url",
      "Invalid mac-runner release version."
    )
  }
  if (!ASSET_FILENAME_PATTERN.test(asset.filename)) {
    throw new MacRunnerSidecarError(
      "untrusted_url",
      "Invalid mac-runner asset filename."
    )
  }
  const repos = allowedReposForManifest(manifest)
  if (!manifest.baseUrl && repos.length === 0) {
    throw new MacRunnerSidecarError(
      "untrusted_url",
      "No trusted repository configured for mac-runner."
    )
  }

  const candidates: string[] = []
  if (manifest.baseUrl) {
    candidates.push(
      validateMacRunnerDownloadURL(
        `${manifest.baseUrl.replace(/\/+$/, "")}/${asset.filename}`,
        repos
      )
    )
  } else {
    for (const repo of repos) {
      candidates.push(
        validateMacRunnerDownloadURL(
          `https://github.com/${repo}/releases/download/${manifest.version}/${asset.filename}`,
          repos
        )
      )
    }
  }

  if (manifest.mirrorBaseUrl) {
    candidates.push(
      validateMacRunnerDownloadURL(
        `${manifest.mirrorBaseUrl.replace(/\/+$/, "")}/${manifest.version}/${asset.filename}`,
        repos
      )
    )
  }

  return [...new Set(candidates)]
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
      throw new MacRunnerSidecarError(
        "download_failed",
        "Sidecar storage path is not a regular directory."
      )
    }
    await chmod(current, 0o700).catch(() => {})
  }
  return current
}

async function fetchAllowlistedWithRedirects(
  initialUrl: string,
  allowedRepos: readonly string[],
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<Response> {
  let currentUrl = validateMacRunnerDownloadURL(initialUrl, allowedRepos)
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
      throw new MacRunnerSidecarError(
        "download_failed",
        `Failed to fetch mac-runner sidecar: ${error instanceof Error ? error.message : String(error)}`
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
        throw new MacRunnerSidecarError(
          "download_failed",
          "mac-runner download redirect did not include a Location header."
        )
      }
      if (hop === MAX_REDIRECT_HOPS) {
        throw new MacRunnerSidecarError(
          "untrusted_url",
          "mac-runner download exceeded maximum redirect hops."
        )
      }
      let nextUrl: string
      try {
        nextUrl = new URL(location, currentUrl).toString()
      } catch {
        throw new MacRunnerSidecarError(
          "untrusted_url",
          "mac-runner download redirect URL is invalid."
        )
      }
      currentUrl = validateMacRunnerDownloadURL(nextUrl, allowedRepos)
      continue
    }

    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {})
      throw new MacRunnerSidecarError(
        "download_failed",
        `mac-runner sidecar download returned HTTP ${response.status}.`
      )
    }
    return response
  }

  throw new MacRunnerSidecarError(
    "untrusted_url",
    "mac-runner download exceeded maximum redirect hops."
  )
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

function normalizeQuietHours(
  value: unknown
): MacRunnerQuietHours | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new MacRunnerSidecarError(
      "invalid_preferences",
      "Quiet hours must be an object or null."
    )
  }
  const record = value as Record<string, unknown>
  const enabled = record.enabled === true
  const startHour = Number(record.startHour)
  const endHour = Number(record.endHour)
  if (
    !Number.isInteger(startHour) ||
    startHour < 0 ||
    startHour > 23 ||
    !Number.isInteger(endHour) ||
    endHour < 0 ||
    endHour > 23
  ) {
    throw new MacRunnerSidecarError(
      "invalid_preferences",
      "Quiet hours startHour and endHour must be integers between 0 and 23."
    )
  }
  return { enabled, startHour, endHour }
}

function mergePreferences(
  current: MacRunnerPreferences,
  patch: unknown
): MacRunnerPreferences {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new MacRunnerSidecarError(
      "invalid_preferences",
      "Preferences update must be an object."
    )
  }
  const record = patch as Record<string, unknown>
  let idleOnly = current.idleOnly
  if (record.idleOnly !== undefined) {
    if (typeof record.idleOnly !== "boolean") {
      throw new MacRunnerSidecarError(
        "invalid_preferences",
        "idleOnly must be a boolean."
      )
    }
    idleOnly = record.idleOnly
  }
  let pauseOnBattery = current.pauseOnBattery
  if (record.pauseOnBattery !== undefined) {
    if (typeof record.pauseOnBattery !== "boolean") {
      throw new MacRunnerSidecarError(
        "invalid_preferences",
        "pauseOnBattery must be a boolean."
      )
    }
    pauseOnBattery = record.pauseOnBattery
  }
  let maxVmSlots: 1 | 2 = current.maxVmSlots
  if (record.maxVmSlots !== undefined) {
    if (record.maxVmSlots !== 1 && record.maxVmSlots !== 2) {
      throw new MacRunnerSidecarError(
        "invalid_preferences",
        "maxVmSlots must be 1 or 2."
      )
    }
    maxVmSlots = record.maxVmSlots
  }
  const nextQuiet = normalizeQuietHours(record.quietHours)
  return {
    idleOnly,
    pauseOnBattery,
    maxVmSlots,
    quietHours: nextQuiet === undefined ? current.quietHours : nextQuiet,
  }
}

function parseOptionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null
}

function parseOptionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function parseOptionalBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null
}

function parseLiveSidecarTelemetry(
  raw: unknown,
  fallbackMaxSlots: number
): {
  paused?: boolean
  hardware: MacRunnerHardwareSummary | null
  securityPosture: MacRunnerSecurityPostureSummary | null
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { hardware: null, securityPosture: null }
  }
  const doc = raw as Record<string, unknown>
  const paused = typeof doc.paused === "boolean" ? doc.paused : undefined

  const hwSource =
    (doc.hardware && typeof doc.hardware === "object"
      ? (doc.hardware as Record<string, unknown>)
      : null) ??
    (doc.capabilities && typeof doc.capabilities === "object"
      ? (doc.capabilities as Record<string, unknown>)
      : null)

  let hardware: MacRunnerHardwareSummary | null = null
  if (hwSource) {
    const maxSlots =
      parseOptionalNumber(hwSource.maxVmSlots ?? hwSource.maxVMSlots) ??
      fallbackMaxSlots
    const activeSlots =
      parseOptionalNumber(hwSource.activeVmSlots ?? hwSource.activeVMSlots) ?? 0
    const availableSlots =
      parseOptionalNumber(
        hwSource.availableVmSlots ?? hwSource.availableVMSlots
      ) ?? Math.max(0, maxSlots - activeSlots)
    hardware = {
      chipModel: parseOptionalString(hwSource.chipModel),
      hardwareModel: parseOptionalString(hwSource.hardwareModel),
      unifiedMemoryBytes: parseOptionalNumber(hwSource.unifiedMemoryBytes),
      totalPhysicalCores: parseOptionalNumber(hwSource.totalPhysicalCores),
      activeVmSlots: Math.max(0, Math.floor(activeSlots)),
      maxVmSlots: Math.max(1, Math.floor(maxSlots)),
      availableVmSlots: Math.max(0, Math.floor(availableSlots)),
    }
  }

  const postureSource =
    (doc.hostSecurityPosture && typeof doc.hostSecurityPosture === "object"
      ? (doc.hostSecurityPosture as Record<string, unknown>)
      : null) ??
    (doc.securityPosture && typeof doc.securityPosture === "object"
      ? (doc.securityPosture as Record<string, unknown>)
      : null)

  let securityPosture: MacRunnerSecurityPostureSummary | null = null
  if (postureSource) {
    const sipObj =
      postureSource.sip && typeof postureSource.sip === "object"
        ? (postureSource.sip as Record<string, unknown>)
        : null
    const ssvObj =
      postureSource.ssv && typeof postureSource.ssv === "object"
        ? (postureSource.ssv as Record<string, unknown>)
        : null
    const codeSigObj =
      postureSource.codeSignature &&
      typeof postureSource.codeSignature === "object"
        ? (postureSource.codeSignature as Record<string, unknown>)
        : null
    const blockingReasons = Array.isArray(postureSource.blockingReasons)
      ? postureSource.blockingReasons.filter(
          (item): item is string => typeof item === "string" && item.length > 0
        )
      : []

    securityPosture = {
      tier2Eligible: postureSource.tier2Eligible === true,
      highestEligibleTier:
        parseOptionalString(postureSource.highestEligibleTier) ??
        (postureSource.tier2Eligible === true ? "tier2" : "tier1"),
      blockingReasons,
      sipEnabled:
        parseOptionalBoolean(postureSource.sipEnabled) ??
        parseOptionalBoolean(sipObj?.isEnabled),
      ssvSealed:
        parseOptionalBoolean(postureSource.ssvSealed) ??
        (ssvObj
          ? ssvObj.authenticatedRootEnabled === true &&
            ssvObj.rootMountedFromSealedSnapshot === true
          : null),
      hardenedRuntime:
        parseOptionalBoolean(postureSource.hardenedRuntime) ??
        parseOptionalBoolean(codeSigObj?.isHardenedRuntime),
      secureEnclaveKeyBacked: parseOptionalBoolean(
        postureSource.secureEnclaveKeyBacked
      ),
      collectedAt: parseOptionalString(postureSource.collectedAt),
    }
  }

  return { paused, hardware, securityPosture }
}

export interface MacRunnerSidecarManagerOptions {
  readonly userDataDir: string
  readonly manifest?: MacRunnerSidecarManifest
  readonly platform?: NodeJS.Platform
  readonly arch?: string
  readonly isPackaged?: boolean
  readonly overrideBinaryPath?: string
  readonly fetchImpl?: typeof fetch
  readonly spawnImpl?: (
    binaryPath: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv
  ) => ChildProcess
  readonly chmodImpl?: (path: string, mode: number) => Promise<void>
  readonly maxDownloadBytes?: number
  readonly readyTimeoutMs?: number
  readonly stopGraceMs?: number
  readonly onStatusChange?: (status: MacRunnerStatus) => void
  readonly logError?: (message: string, error?: unknown) => void
}

export class MacRunnerSidecarManager {
  private readonly userDataDir: string
  private readonly manifest: MacRunnerSidecarManifest
  private readonly platform: NodeJS.Platform
  private readonly arch: string
  private readonly isPackaged: boolean
  private readonly overrideBinaryPath?: string
  private readonly fetchImpl: typeof fetch
  private readonly spawnImpl: (
    binaryPath: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv
  ) => ChildProcess
  private readonly chmodImpl: (path: string, mode: number) => Promise<void>
  private readonly maxDownloadBytes: number
  private readonly readyTimeoutMs: number
  private readonly stopGraceMs: number
  private readonly onStatusChange: (status: MacRunnerStatus) => void
  private readonly logError: (message: string, error?: unknown) => void

  private installFlight: Promise<string> | null = null
  private startFlight: Promise<{ port: number; token: string }> | null = null
  private startGeneration = 0
  private pendingChild: ChildProcess | null = null
  private child: ChildProcess | null = null
  private port: number | null = null
  private token: string | null = null
  private closing = false
  private starting = false
  private lastError: { code: string; message: string } | null = null
  private lastHardware: MacRunnerHardwareSummary | null = null
  private lastSecurityPosture: MacRunnerSecurityPostureSummary | null = null

  constructor(options: MacRunnerSidecarManagerOptions) {
    this.userDataDir = resolve(options.userDataDir)
    this.manifest = options.manifest ?? MAC_RUNNER_SIDECAR_MANIFEST
    this.platform = options.platform ?? process.platform
    this.arch = options.arch ?? process.arch
    this.isPackaged = options.isPackaged ?? false
    this.overrideBinaryPath = options.overrideBinaryPath?.trim() || undefined
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.spawnImpl =
      options.spawnImpl ??
      ((binaryPath, args, env) =>
        spawn(binaryPath, [...args], {
          stdio: ["pipe", "pipe", "pipe"],
          env,
          windowsHide: true,
        }))
    this.chmodImpl =
      options.chmodImpl ?? ((target, mode) => chmod(target, mode))
    this.maxDownloadBytes =
      options.maxDownloadBytes ?? MAX_MAC_RUNNER_DOWNLOAD_BYTES
    this.readyTimeoutMs = options.readyTimeoutMs ?? READY_TIMEOUT_MS
    this.stopGraceMs = options.stopGraceMs ?? STOP_GRACE_MS
    this.onStatusChange = options.onStatusChange ?? (() => {})
    this.logError = options.logError ?? (() => {})
  }

  get supported(): boolean {
    return isMacRunnerSupportedPlatform(this.platform, this.arch)
  }

  get settingsPath(): string {
    return join(this.userDataDir, MAC_RUNNER_SETTINGS_FILE)
  }

  get sidecarRootDir(): string {
    return join(this.userDataDir, "sidecars", "mac-runner")
  }

  installPath(): string {
    if (!RELEASE_VERSION_PATTERN.test(this.manifest.version)) {
      throw new MacRunnerSidecarError(
        "untrusted_url",
        "Invalid mac-runner release version."
      )
    }
    return join(this.sidecarRootDir, this.manifest.version, "mac-runner")
  }

  getManifest(): MacRunnerManifestSummary {
    const asset = this.manifest.assets["darwin-arm64"]
    const pinned = isValidSha256(asset.sha256)
    return {
      version: this.manifest.version,
      license: this.manifest.license,
      repo: this.manifest.repo,
      fallbackRepos: [...(this.manifest.fallbackRepos ?? [])],
      mirrorBaseUrl: this.manifest.mirrorBaseUrl ?? null,
      assetFilename: asset.filename,
      sha256Pinned: pinned,
      sha256: pinned ? asset.sha256 : null,
      requiredConsentVersion: MAC_RUNNER_CONSENT_VERSION,
      requiredRiskIds: [...MAC_RUNNER_REQUIRED_RISK_IDS],
    }
  }

  private hasAuthorizedOverride(): boolean {
    return Boolean(this.overrideBinaryPath && !this.isPackaged)
  }

  private async resolveAuthorizedOverride(): Promise<string | null> {
    if (!this.overrideBinaryPath) return null
    if (this.isPackaged) {
      return null
    }
    let resolvedBinary: string
    try {
      resolvedBinary = await realpath(this.overrideBinaryPath)
      const info = await lstat(resolvedBinary)
      if (!info.isFile()) {
        throw new Error("not a file")
      }
      await access(resolvedBinary, fsConstants.X_OK)
    } catch {
      throw new MacRunnerSidecarError(
        "start_failed",
        "DITTO_DESKTOP_MAC_RUNNER_BIN must point to an existing executable file."
      )
    }
    return resolvedBinary
  }

  isConfigured(): boolean {
    if (!this.supported) return false
    if (this.hasAuthorizedOverride()) return true
    return isValidSha256(this.manifest.assets["darwin-arm64"].sha256)
  }

  private assertSupported(): void {
    if (!this.supported) {
      throw new MacRunnerSidecarError(
        "unsupported_platform",
        `Ditto Mac Compute requires macOS on Apple Silicon (darwin-arm64); current platform is ${this.platform}-${this.arch}.`
      )
    }
  }

  private async readConfig(): Promise<StoredMacRunnerConfig> {
    const fallback: StoredMacRunnerConfig = {
      v: 1,
      enabled: false,
      paused: false,
      consent: null,
      preferences: { ...DEFAULT_MAC_RUNNER_PREFERENCES },
    }
    let raw: string
    try {
      const info = await lstat(this.settingsPath)
      if (info.isSymbolicLink() || !info.isFile()) {
        return fallback
      }
      raw = await readFile(this.settingsPath, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return fallback
      return fallback
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      if (!parsed || typeof parsed !== "object") return fallback
      const consent = isValidConsentReceipt(parsed.consent)
        ? parsed.consent
        : null
      let preferences = { ...DEFAULT_MAC_RUNNER_PREFERENCES }
      if (parsed.preferences && typeof parsed.preferences === "object") {
        try {
          preferences = mergePreferences(preferences, parsed.preferences)
        } catch {
          preferences = { ...DEFAULT_MAC_RUNNER_PREFERENCES }
        }
      }
      return {
        v: 1,
        enabled: parsed.enabled === true && consent !== null,
        paused: parsed.paused === true,
        consent,
        preferences,
      }
    } catch {
      return fallback
    }
  }

  private async writeConfig(config: StoredMacRunnerConfig): Promise<void> {
    await mkdir(this.userDataDir, { recursive: true, mode: 0o700 })
    const dirInfo = await lstat(this.userDataDir)
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      throw new MacRunnerSidecarError(
        "start_failed",
        "userData directory is not a regular directory."
      )
    }
    const tempPath = `${this.settingsPath}.${randomUUID()}.tmp`
    try {
      await writeFile(tempPath, `${JSON.stringify(config, null, 2)}\n`, {
        mode: 0o600,
        flag: "wx",
      })
      await rename(tempPath, this.settingsPath)
      await chmod(this.settingsPath, 0o600).catch(() => {})
    } finally {
      await rm(tempPath, { force: true }).catch(() => {})
    }
  }

  private async isBinaryInstalledOnDisk(): Promise<boolean> {
    if (this.hasAuthorizedOverride()) {
      try {
        return (await this.resolveAuthorizedOverride()) !== null
      } catch {
        return false
      }
    }
    try {
      const targetPath = this.installPath()
      const info = await lstat(targetPath)
      return !info.isSymbolicLink() && info.isFile()
    } catch {
      return false
    }
  }

  /**
   * Ensures the verified sidecar binary exists on disk (downloading atomically
   * if needed). Never marks an unverified file executable.
   */
  async ensureInstalled(): Promise<string> {
    this.assertSupported()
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

  /**
   * Re-verifies the cached binary's SHA-256 before every launch so on-disk
   * tampering is refused without executing the file.
   */
  private async verifyInstalledBinaryForLaunch(): Promise<string> {
    this.assertSupported()
    const override = await this.resolveAuthorizedOverride()
    if (override) return override

    const asset = this.manifest.assets["darwin-arm64"]
    if (!isValidSha256(asset.sha256)) {
      throw new MacRunnerSidecarError(
        "unpinned_release",
        "mac-runner sidecar release SHA-256 digest is not pinned."
      )
    }
    const targetPath = this.installPath()
    let info
    try {
      info = await lstat(targetPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        throw new MacRunnerSidecarError(
          "not_installed",
          "mac-runner sidecar binary is not installed."
        )
      }
      throw new MacRunnerSidecarError(
        "start_failed",
        "Could not inspect cached mac-runner sidecar binary."
      )
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new MacRunnerSidecarError(
        "checksum_mismatch",
        "Cached mac-runner sidecar binary is not a regular file."
      )
    }
    const actualDigest = await hashFileSha256(targetPath)
    if (!sha256Equal(actualDigest, asset.sha256)) {
      throw new MacRunnerSidecarError(
        "checksum_mismatch",
        "Cached mac-runner sidecar failed SHA-256 verification before launch."
      )
    }
    await this.chmodImpl(targetPath, 0o700)
    return targetPath
  }

  private async pruneSupersededVersions(installedPath: string): Promise<void> {
    try {
      const root = dirname(dirname(installedPath))
      for (const entry of await readdir(root)) {
        if (
          entry === this.manifest.version ||
          (!entry.startsWith(".staging-") &&
            !RELEASE_VERSION_PATTERN.test(entry))
        ) {
          continue
        }
        await rm(join(root, entry), { recursive: true, force: true }).catch(
          () => {}
        )
      }
    } catch {
      // Best-effort cleanup must never block a healthy installation.
    }
  }

  private async installBinary(): Promise<string> {
    this.assertSupported()
    const asset = this.manifest.assets["darwin-arm64"]
    if (!isValidSha256(asset.sha256)) {
      throw new MacRunnerSidecarError(
        "unpinned_release",
        "mac-runner sidecar release SHA-256 checksum is not pinned yet."
      )
    }

    const versionDir = await ensureDirectoryNoSymlink(this.userDataDir, [
      "sidecars",
      "mac-runner",
      this.manifest.version,
    ])
    const targetPath = join(versionDir, "mac-runner")

    // Verify existing cached binary before trusting it.
    try {
      const existing = await lstat(targetPath)
      if (existing.isSymbolicLink() || !existing.isFile()) {
        await rm(targetPath, { force: true, recursive: true })
      } else {
        const digest = await hashFileSha256(targetPath)
        if (sha256Equal(digest, asset.sha256)) {
          await this.chmodImpl(targetPath, 0o700)
          return targetPath
        }
        // Cached binary failed integrity verification; wipe before re-downloading.
        await rm(targetPath, { force: true })
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
        throw new MacRunnerSidecarError(
          "download_failed",
          "Could not inspect cached mac-runner sidecar binary."
        )
      }
    }

    const downloadUrls = buildMacRunnerDownloadURLs(this.manifest, asset)
    const allowedRepos = allowedReposForManifest(this.manifest)
    let response: Response | null = null
    let lastFetchError: unknown
    for (const url of downloadUrls) {
      try {
        response = await fetchAllowlistedWithRedirects(
          url,
          allowedRepos,
          this.fetchImpl,
          DOWNLOAD_TIMEOUT_MS
        )
        break
      } catch (error) {
        if (
          error instanceof MacRunnerSidecarError &&
          error.code === "untrusted_url"
        ) {
          throw error
        }
        lastFetchError = error
      }
    }
    if (!response) {
      if (lastFetchError instanceof MacRunnerSidecarError) throw lastFetchError
      throw new MacRunnerSidecarError(
        "download_failed",
        "Could not download mac-runner sidecar from any trusted source."
      )
    }

    const declaredLength = Number(response.headers.get("content-length") || 0)
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > this.maxDownloadBytes
    ) {
      await response.body?.cancel().catch(() => {})
      throw new MacRunnerSidecarError(
        "size_limit_exceeded",
        "mac-runner sidecar download exceeded the safety size limit."
      )
    }

    const sidecarsRoot = dirname(versionDir)
    const stagingDir = await mkdtemp(join(sidecarsRoot, ".staging-"))
    await chmod(stagingDir, 0o700).catch(() => {})
    const tempFile = join(stagingDir, `mac-runner.${randomUUID()}.tmp`)

    try {
      const hasher = createHash("sha256")
      let totalBytes = 0
      const reader = response.body!.getReader()
      try {
        const file = await open(tempFile, "wx", 0o600)
        try {
          while (true) {
            let chunkTimer: ReturnType<typeof setTimeout> | undefined
            const { done, value } = await Promise.race([
              reader.read(),
              new Promise<never>((_, reject) => {
                chunkTimer = setTimeout(() => {
                  void reader.cancel().catch(() => {})
                  reject(
                    new MacRunnerSidecarError(
                      "download_failed",
                      "mac-runner sidecar download timed out."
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
              throw new MacRunnerSidecarError(
                "size_limit_exceeded",
                "mac-runner sidecar download exceeded the safety size limit."
              )
            }
            hasher.update(buf)
            await file.writeFile(buf)
          }
        } catch (error) {
          await file.close().catch(() => {})
          throw error
        }
        await file.close()
      } catch (error) {
        await reader.cancel().catch(() => {})
        throw error
      }

      const actualSha256 = hasher.digest("hex")
      // CRITICAL: verify SHA-256 BEFORE marking the binary executable.
      if (!sha256Equal(actualSha256, asset.sha256)) {
        throw new MacRunnerSidecarError(
          "checksum_mismatch",
          "mac-runner sidecar failed SHA-256 verification and was discarded."
        )
      }

      await this.chmodImpl(tempFile, 0o700)
      await rename(tempFile, targetPath)
      return targetPath
    } finally {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  /**
   * Starts the verified `mac-runner sidecar` process on 127.0.0.1 with an
   * ephemeral loopback port and env-only bearer token.
   */
  async ensureRunning(): Promise<{ port: number; token: string }> {
    this.assertSupported()
    if (this.closing) {
      throw new MacRunnerSidecarError(
        "start_failed",
        "mac-runner sidecar is shutting down."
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
    this.starting = true
    const flight = this.startProcess(generation)
    this.startFlight = flight
    try {
      return await flight
    } finally {
      this.starting = false
      if (this.startFlight === flight) this.startFlight = null
    }
  }

  private async startProcess(
    generation: number
  ): Promise<{ port: number; token: string }> {
    const config = await this.readConfig()
    if (!config.consent || !isValidConsentReceipt(config.consent)) {
      throw new MacRunnerSidecarError(
        "consent_required",
        "Valid Mac Compute consent is required before launching mac-runner."
      )
    }

    const binaryPath = await this.verifyInstalledBinaryForLaunch()
    if (this.closing || generation !== this.startGeneration) {
      throw new MacRunnerSidecarError(
        "start_failed",
        "mac-runner sidecar startup was stopped."
      )
    }

    const token = randomBytes(32).toString("hex")
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
      SIDECAR_HOST: "127.0.0.1",
      SIDECAR_PORT: "0",
      // 64-hex (256-bit) bearer token passed strictly via env, never argv or logs.
      SIDECAR_TOKEN: token,
      SIDECAR_EXIT_ON_STDIN_EOF: "1",
      SIDECAR_PARENT_PID: String(process.pid),
      SIDECAR_IDLE_ONLY: config.preferences.idleOnly ? "1" : "0",
      SIDECAR_PAUSE_ON_BATTERY: config.preferences.pauseOnBattery ? "1" : "0",
      SIDECAR_MAX_VM_SLOTS: String(config.preferences.maxVmSlots),
    }

    let child: ChildProcess
    try {
      // Never pass SIDECAR_TOKEN or any secret in argv.
      child = this.spawnImpl(binaryPath, ["sidecar"], env)
    } catch (error) {
      throw new MacRunnerSidecarError(
        "start_failed",
        `Failed to spawn mac-runner sidecar: ${error instanceof Error ? error.message : String(error)}`
      )
    }

    this.pendingChild = child
    let spawnErrored = false
    child.on("error", (error) => {
      spawnErrored = true
      this.logError("mac-runner sidecar process error", error)
    })
    child.stderr?.resume()

    const clearIfCurrent = () => {
      if (this.pendingChild === child) this.pendingChild = null
      if (this.child === child) {
        this.child = null
        this.port = null
        this.token = null
        void this.emitCurrentStatus()
      }
    }
    child.once("exit", clearIfCurrent)

    const shouldAbort = () =>
      spawnErrored || this.closing || generation !== this.startGeneration

    const boundPort = await this.waitForReadyLine(child, shouldAbort)
    const healthy =
      boundPort !== null &&
      (await this.verifyLoopbackHealth(boundPort, token, child, shouldAbort))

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
      this.lastError = null
      return { port: boundPort, token }
    }

    await this.terminateChild(child, boundPort, token)
    throw new MacRunnerSidecarError(
      "start_failed",
      this.closing || generation !== this.startGeneration
        ? "mac-runner sidecar startup was stopped."
        : "mac-runner sidecar did not become ready on loopback."
    )
  }

  /**
   * Parses stdout JSON readiness line:
   * `{"status":"ready","host":"127.0.0.1","port":<number>}`
   */
  private async waitForReadyLine(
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
                status?: unknown
                host?: unknown
                port?: unknown
              }
              if (
                parsed.status === "ready" &&
                parsed.host === "127.0.0.1" &&
                typeof parsed.port === "number" &&
                Number.isInteger(parsed.port) &&
                parsed.port >= 1 &&
                parsed.port <= 65535
              ) {
                finish(parsed.port)
                return
              }
            } catch {
              // Ignore non-JSON lines.
            }
          }
          newlineIdx = buffer.indexOf("\n")
        }
        if (buffer.length > 64 * 1024) {
          buffer = buffer.slice(-16 * 1024)
        }
      }
      const timer = setTimeout(() => finish(null), this.readyTimeoutMs)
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

  private async verifyLoopbackHealth(
    port: number,
    token: string,
    child: ChildProcess,
    shouldAbort: () => boolean
  ): Promise<boolean> {
    if (shouldAbort() || child.exitCode !== null || child.signalCode !== null) {
      return false
    }
    try {
      const response = await this.fetchImpl(
        `http://127.0.0.1:${port}/v1/health`,
        {
          method: "GET",
          redirect: "error",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(3_000),
        }
      )
      await response.body?.cancel().catch(() => {})
      return response.ok
    } catch {
      return false
    }
  }

  private async callSidecar<T>(
    method: "GET" | "POST",
    endpointPath:
      | "/v1/health"
      | "/v1/status"
      | "/v1/attest"
      | "/v1/pause"
      | "/v1/resume"
      | "/v1/shutdown",
    body?: unknown,
    timeoutMs: number = REQUEST_TIMEOUT_MS
  ): Promise<T> {
    const { port, token } = await this.ensureRunning()
    return this.callLoopbackEndpoint<T>(
      port,
      token,
      method,
      endpointPath,
      body,
      timeoutMs
    )
  }

  private async callLoopbackEndpoint<T>(
    port: number,
    token: string,
    method: "GET" | "POST",
    endpointPath: string,
    body?: unknown,
    timeoutMs: number = REQUEST_TIMEOUT_MS
  ): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      }
      const init: RequestInit = {
        method,
        redirect: "error",
        headers,
        signal: controller.signal,
      }
      if (method === "POST" && body !== undefined) {
        headers["Content-Type"] = "application/json"
        init.body = JSON.stringify(body)
      }
      const response = await this.fetchImpl(
        `http://127.0.0.1:${port}${endpointPath}`,
        init
      )
      const parsed = (await response.json().catch(() => null)) as
        | (T & { error?: string })
        | null
      if (!response.ok) {
        const message =
          parsed && typeof parsed.error === "string" && parsed.error.trim()
            ? parsed.error.trim().slice(0, 280)
            : `mac-runner sidecar returned HTTP ${response.status}.`
        throw new MacRunnerSidecarError("request_failed", message)
      }
      if (!parsed || typeof parsed !== "object") {
        throw new MacRunnerSidecarError(
          "request_failed",
          "mac-runner sidecar returned an invalid JSON response."
        )
      }
      return parsed
    } catch (error) {
      if (error instanceof MacRunnerSidecarError) throw error
      throw new MacRunnerSidecarError(
        "request_failed",
        error instanceof Error && error.name === "AbortError"
          ? "mac-runner sidecar request timed out."
          : "Could not reach the local mac-runner sidecar."
      )
    } finally {
      clearTimeout(timer)
    }
  }

  private async terminateChild(
    child: ChildProcess,
    port: number | null,
    token: string | null
  ): Promise<void> {
    if (
      port !== null &&
      token !== null &&
      child.exitCode === null &&
      child.signalCode === null
    ) {
      await this.callLoopbackEndpoint(
        port,
        token,
        "POST",
        "/v1/shutdown",
        {},
        SHUTDOWN_TIMEOUT_MS
      ).catch(() => {})
    }
    try {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.end()
      }
    } catch {
      // Ignore stdin close errors during teardown.
    }
    if (child.exitCode !== null || child.signalCode !== null) return
    if (await waitForChildExit(child, Math.min(500, this.stopGraceMs))) return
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

  isRunning(): boolean {
    return Boolean(
      this.child &&
      this.child.exitCode === null &&
      this.child.signalCode === null &&
      this.port !== null &&
      this.token !== null
    )
  }

  private async emitCurrentStatus(): Promise<MacRunnerStatus> {
    const next = await this.status()
    this.onStatusChange(next)
    return next
  }

  async status(): Promise<MacRunnerStatus> {
    const platformLabel = `${this.platform}-${this.arch}`
    const config = await this.readConfig()

    if (!this.supported) {
      return {
        supported: false,
        unsupportedReason: "unsupported_platform",
        platform: platformLabel,
        state: "unsupported_platform",
        installed: false,
        installedVersion: null,
        running: false,
        enabled: false,
        paused: false,
        manifestConfigured: false,
        usingDevOverride: false,
        consent: config.consent,
        consentValid: isValidConsentReceipt(config.consent),
        preferences: config.preferences,
        hardware: null,
        securityPosture: null,
        credits: {
          mode: "managed_sn118_gamma_credits",
          settlementAsset: "ditto_credits",
          cashPayoutSupported: false,
          sn118Netuid: MAC_RUNNER_SN118_NETUID,
          managedRegistrationStatus: "not_enrolled",
          pendingCreditsUsd: "0.00",
          lifetimeCreditsUsd: "0.00",
          lastSyncedAt: null,
          platformEndpoint: MAC_RUNNER_PLATFORM_ENDPOINT,
        },
        lastError: null,
      }
    }

    const binaryOnDisk = await this.isBinaryInstalledOnDisk()
    const consentValid = isValidConsentReceipt(config.consent)
    const installed = this.hasAuthorizedOverride()
      ? binaryOnDisk && consentValid
      : binaryOnDisk
    const running = this.isRunning()
    let paused = config.paused

    if (running && this.port !== null && this.token !== null) {
      try {
        const live = await this.callLoopbackEndpoint<Record<string, unknown>>(
          this.port,
          this.token,
          "GET",
          "/v1/status",
          undefined,
          3_000
        )
        const parsed = parseLiveSidecarTelemetry(
          live,
          config.preferences.maxVmSlots
        )
        if (parsed.paused !== undefined) paused = parsed.paused
        this.lastHardware = parsed.hardware
        this.lastSecurityPosture = parsed.securityPosture
      } catch {
        // Keep last observed posture if a single poll misses.
      }
    } else {
      this.lastHardware = null
      this.lastSecurityPosture = null
    }

    let state: MacRunnerState
    if (!installed) {
      state = "not_installed"
    } else if (this.starting) {
      state = "starting"
    } else if (running) {
      state = paused ? "paused" : "running"
    } else if (this.lastError) {
      state = "error"
    } else {
      state = "stopped"
    }

    return {
      supported: true,
      unsupportedReason: null,
      platform: platformLabel,
      state,
      installed,
      installedVersion: installed ? this.manifest.version : null,
      running,
      enabled: config.enabled,
      paused,
      manifestConfigured: this.isConfigured(),
      usingDevOverride: this.hasAuthorizedOverride(),
      consent: config.consent,
      consentValid: isValidConsentReceipt(config.consent),
      preferences: config.preferences,
      hardware: this.lastHardware,
      securityPosture: this.lastSecurityPosture,
      credits: {
        mode: "managed_sn118_gamma_credits",
        settlementAsset: "ditto_credits",
        cashPayoutSupported: false,
        sn118Netuid: MAC_RUNNER_SN118_NETUID,
        managedRegistrationStatus:
          config.enabled && running
            ? "pending_sync"
            : config.enabled
              ? "pending_sync"
              : "not_enrolled",
        pendingCreditsUsd: "0.00",
        lifetimeCreditsUsd: "0.00",
        lastSyncedAt: null,
        platformEndpoint: MAC_RUNNER_PLATFORM_ENDPOINT,
      },
      lastError: this.lastError,
    }
  }

  /**
   * Explicit fail-closed opt-in install + enable flow.
   * Rejects unless `consentVersion === "mac-compute-v1"` and ALL 4 required
   * risk IDs are explicitly acknowledged.
   */
  async install(consentInput: MacRunnerConsentInput): Promise<MacRunnerStatus> {
    this.assertSupported()
    const consent = validateMacRunnerConsent(consentInput)
    const current = await this.readConfig()

    await this.ensureInstalled()

    const nextConfig: StoredMacRunnerConfig = {
      v: 1,
      enabled: true,
      paused: false,
      consent,
      preferences: current.preferences,
    }
    await this.writeConfig(nextConfig)

    try {
      await this.ensureRunning()
    } catch (error) {
      const code =
        error instanceof MacRunnerSidecarError ? error.code : "start_failed"
      const message =
        error instanceof Error
          ? error.message
          : "Failed to start mac-runner sidecar."
      this.lastError = { code, message }
      await this.emitCurrentStatus()
      throw error
    }

    return this.emitCurrentStatus()
  }

  async setEnabled(
    enabled: boolean,
    consentInput?: MacRunnerConsentInput
  ): Promise<MacRunnerStatus> {
    if (!enabled) {
      const current = await this.readConfig()
      await this.stop()
      this.lastError = null
      await this.writeConfig({
        ...current,
        enabled: false,
        paused: false,
      })
      return this.emitCurrentStatus()
    }

    this.assertSupported()
    const current = await this.readConfig()
    const consent =
      consentInput !== undefined
        ? validateMacRunnerConsent(consentInput)
        : current.consent && isValidConsentReceipt(current.consent)
          ? current.consent
          : validateMacRunnerConsent(undefined)

    const installed = await this.isBinaryInstalledOnDisk()
    if (!installed) {
      throw new MacRunnerSidecarError(
        "not_installed",
        "Install the mac-runner sidecar before enabling Ditto Mac Compute."
      )
    }

    await this.writeConfig({
      ...current,
      enabled: true,
      paused: false,
      consent,
    })

    try {
      await this.ensureRunning()
    } catch (error) {
      const code =
        error instanceof MacRunnerSidecarError ? error.code : "start_failed"
      const message =
        error instanceof Error
          ? error.message
          : "Failed to start mac-runner sidecar."
      this.lastError = { code, message }
      await this.emitCurrentStatus()
      throw error
    }

    return this.emitCurrentStatus()
  }

  async setPaused(paused: boolean): Promise<MacRunnerStatus> {
    this.assertSupported()
    const current = await this.readConfig()
    if (!current.enabled) {
      throw new MacRunnerSidecarError(
        "start_failed",
        "Enable Ditto Mac Compute before pausing or resuming."
      )
    }
    await this.callSidecar("POST", paused ? "/v1/pause" : "/v1/resume", {})
    await this.writeConfig({
      ...current,
      paused: Boolean(paused),
    })
    return this.emitCurrentStatus()
  }

  async updatePreferences(
    patch: MacRunnerPreferencesPatch
  ): Promise<MacRunnerStatus> {
    const current = await this.readConfig()
    const preferences = mergePreferences(current.preferences, patch)
    await this.writeConfig({
      ...current,
      preferences,
    })
    return this.emitCurrentStatus()
  }

  async attest(challenge: string): Promise<MacRunnerAttestationReport> {
    this.assertSupported()
    if (typeof challenge !== "string" || challenge.trim().length === 0) {
      throw new MacRunnerSidecarError(
        "invalid_operation",
        "Attestation challenge must be a non-empty string."
      )
    }
    return this.callSidecar<MacRunnerAttestationReport>("POST", "/v1/attest", {
      challenge: challenge.trim(),
    })
  }

  /**
   * Stops the sidecar cleanly, removes the downloaded sidecar directory, and
   * resets enabled/consent state.
   */
  async uninstall(): Promise<MacRunnerStatus> {
    await this.stop()
    this.lastError = null
    this.lastHardware = null
    this.lastSecurityPosture = null
    await rm(this.sidecarRootDir, { recursive: true, force: true }).catch(
      () => {}
    )
    const current = await this.readConfig()
    await this.writeConfig({
      v: 1,
      enabled: false,
      paused: false,
      consent: null,
      preferences: current.preferences,
    })
    return this.emitCurrentStatus()
  }

  /** Resumes an already opted-in and installed sidecar on app launch. */
  async resumeIfOptedIn(): Promise<void> {
    if (!this.supported || this.closing) return
    if (!existsSync(this.settingsPath)) return
    const config = await this.readConfig()
    if (!config.enabled || !isValidConsentReceipt(config.consent)) return
    const installed = await this.isBinaryInstalledOnDisk()
    if (!installed) return
    try {
      await this.ensureRunning()
      if (config.paused) {
        await this.callSidecar("POST", "/v1/pause", {}).catch(() => {})
      }
      await this.emitCurrentStatus()
    } catch (error) {
      const code =
        error instanceof MacRunnerSidecarError ? error.code : "start_failed"
      const message =
        error instanceof Error
          ? error.message
          : "Failed to resume mac-runner sidecar."
      this.lastError = { code, message }
      this.logError("mac-runner sidecar could not resume", error)
      await this.emitCurrentStatus()
    }
  }

  /** Stops the running sidecar cleanly without marking the manager closed. */
  async stop(): Promise<void> {
    this.startGeneration += 1
    const active = this.child
    const pending = this.pendingChild
    const flight = this.startFlight
    const port = this.port
    const token = this.token
    this.child = null
    this.pendingChild = null
    this.port = null
    this.token = null
    await Promise.allSettled([
      active ? this.terminateChild(active, port, token) : Promise.resolve(),
      pending && pending !== active
        ? this.terminateChild(pending, null, null)
        : Promise.resolve(),
      flight ? flight.catch(() => {}) : Promise.resolve(),
    ])
  }

  /** Permanently closes the manager (app quit). */
  async close(): Promise<void> {
    this.closing = true
    await this.stop()
  }
}

export interface RegisterMacRunnerOptions {
  readonly trustedSender: (event: IpcMainInvokeEvent) => boolean
  readonly isAppContents: (contents: WebContents) => boolean
  readonly logError: (message: string, error?: unknown) => void
  readonly managerFactory?: (
    emit: (status: MacRunnerStatus) => void
  ) => MacRunnerSidecarManager
}

export interface MacRunnerRegistrationHandle {
  status(): Promise<MacRunnerStatus>
  close(): Promise<void>
}

export function registerMacRunnerSidecar(
  options: RegisterMacRunnerOptions
): MacRunnerRegistrationHandle {
  let manager: MacRunnerSidecarManager | undefined
  let closing: Promise<void> | undefined
  let drained = false

  const emit = (status: MacRunnerStatus) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && options.isAppContents(window.webContents)) {
        window.webContents.send(MAC_RUNNER_EVENT_CHANNEL, status)
      }
    }
  }

  const getManager = (): MacRunnerSidecarManager => {
    if (!manager) {
      manager = options.managerFactory
        ? options.managerFactory(emit)
        : new MacRunnerSidecarManager({
            userDataDir: app.getPath("userData"),
            isPackaged: app.isPackaged,
            overrideBinaryPath: app.isPackaged
              ? undefined
              : process.env.DITTO_DESKTOP_MAC_RUNNER_BIN,
            onStatusChange: emit,
            logError: options.logError,
          })
    }
    return manager
  }

  const touched = () =>
    existsSync(join(app.getPath("userData"), MAC_RUNNER_SETTINGS_FILE))

  ipcMain.handle(
    MAC_RUNNER_CHANNEL,
    async (event, operation: unknown, ...args: unknown[]) => {
      if (closing || !options.trustedSender(event)) {
        return { ok: false, code: "unauthorized" }
      }
      if (typeof operation !== "string") {
        return { ok: false, code: "invalid_operation" }
      }
      try {
        const svc = getManager()
        switch (operation) {
          case "status":
            return { ok: true, value: await svc.status() }
          case "get-manifest":
            return { ok: true, value: svc.getManifest() }
          case "install":
            return {
              ok: true,
              value: await svc.install(args[0] as MacRunnerConsentInput),
            }
          case "uninstall":
            return { ok: true, value: await svc.uninstall() }
          case "set-enabled":
            return {
              ok: true,
              value: await svc.setEnabled(
                args[0] === true,
                args[1] as MacRunnerConsentInput | undefined
              ),
            }
          case "set-paused":
            return { ok: true, value: await svc.setPaused(args[0] === true) }
          case "update-preferences":
            return {
              ok: true,
              value: await svc.updatePreferences(
                args[0] as MacRunnerPreferencesPatch
              ),
            }
          case "attest":
            return { ok: true, value: await svc.attest(args[0] as string) }
          default:
            return { ok: false, code: "invalid_operation" }
        }
      } catch (error) {
        if (error instanceof MacRunnerSidecarError) {
          return { ok: false, code: error.code, message: error.message }
        }
        options.logError("Ditto Mac Compute operation failed", error)
        return { ok: false, code: "mac_runner_failed" }
      }
    }
  )

  void app
    .whenReady()
    .then(() => {
      if (!closing && touched()) {
        return getManager().resumeIfOptedIn()
      }
    })
    .catch((error) =>
      options.logError("Ditto Mac Compute could not resume", error)
    )

  app.on("before-quit", (event) => {
    if (!manager) {
      if (closing && !drained) event.preventDefault()
      return
    }
    event.preventDefault()
    const current = manager
    manager = undefined
    closing ??= current
      .close()
      .catch((error) =>
        options.logError("Ditto Mac Compute did not stop cleanly", error)
      )
      .finally(() => {
        drained = true
        setImmediate(() => app.quit())
      })
  })

  return {
    status: () => getManager().status(),
    close: async () => {
      if (!manager) return
      const current = manager
      manager = undefined
      await current.close()
    },
  }
}
