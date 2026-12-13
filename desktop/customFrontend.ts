import { existsSync, lstatSync, realpathSync } from "node:fs"
import { join, resolve, sep } from "node:path"
import { BUNDLED_APP_URL } from "./bundledRenderer"

export const CUSTOM_FRONTEND_SCHEME = "ditto-fork"
export const CUSTOM_FRONTEND_PARTITION_PREFIX = "custom-frontend:"

const FORK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/
const COMMIT_SHA_PATTERN = /^[0-9a-f]{7,40}$/i

const ALLOWED_API_PATH_PREFIXES = ["/api/v4/", "/api/v5/"] as const
const DENIED_API_PATH_PREFIXES = [
  "/api/v4/auth/",
  "/api/v5/auth/",
  "/api/v4/account/delete",
  "/api/v5/account/delete",
  "/api/v4/billing/",
  "/api/v5/billing/",
  "/api/v4/tokens",
  "/api/v5/tokens",
  "/api/v4/keys",
  "/api/v5/keys",
] as const

const BLOCKED_REQUEST_HEADERS = new Set([
  "authorization",
  "cookie",
  "host",
  "origin",
  "referer",
  "x-api-key",
])

const BLOCKED_RESPONSE_HEADERS = new Set([
  "authorization",
  "set-cookie",
  "x-api-key",
])

const ALLOWED_HTTP_METHODS = new Set([
  "DELETE",
  "GET",
  "HEAD",
  "PATCH",
  "POST",
  "PUT",
])

export interface CustomFrontendManifest {
  id: string
  name: string
  repo: string
  commitSha: string
  mode: "bundle" | "vite-dev"
  bundleDir?: string
  devUrl?: string
}

export interface CustomFrontendWebPreferences {
  allowRunningInsecureContent: false
  contextIsolation: true
  nodeIntegration: false
  partition: string
  preload: string
  sandbox: true
  webviewTag: false
}

export interface LoadedCustomFrontend {
  manifest: CustomFrontendManifest
  origin: string
  entryUrl: string
  partition: string
  webPreferences: CustomFrontendWebPreferences
}

export interface CustomFrontendApiRequest {
  method?: string
  path: string
  headers?: Record<string, string>
  body?: string
}

export interface CustomFrontendApiResponse {
  status: number
  headers: Record<string, string>
  body: string
}

export interface CustomFrontendSessionAdapter {
  clearStorageData: (partition: string) => Promise<void> | void
  destroyView: (forkId: string) => Promise<void> | void
  fallbackToOfficialApp: (officialUrl: string) => Promise<void> | void
}

export interface CustomFrontendManagerOptions {
  /** Feature flag gate (`desktop_custom_frontends`). Defaults to false (OFF). */
  isFeatureEnabled: () => boolean
  /** Path to the minimal fork-only preload script (never `desktop/preload.ts`). */
  forkPreloadPath: string
  /** Base URL of the HeyDitto API (e.g. `https://api.heyditto.ai`). */
  apiBaseUrl: string
  /** Main-process token supplier. Tokens are never returned to fork code. */
  getAuthToken: () => Promise<string | null> | string | null
  /** Fetch implementation for proxying API requests. */
  fetchImpl?: typeof fetch
  /** Permits dev-only loopback Vite HMR URLs. Defaults to false. */
  allowViteDev?: boolean
  /** Lifecycle adapter for Electron view/session cleanup. */
  sessionAdapter: CustomFrontendSessionAdapter
}

export type ForkBundleResolution =
  | { kind: "file"; path: string }
  | { kind: "missing" }
  | { kind: "invalid" }

function isWithinRoot(root: string, candidate: string): boolean {
  if (process.platform === "win32") {
    const normalizedRoot = root.toLowerCase()
    const normalizedCandidate = candidate.toLowerCase()
    return (
      normalizedCandidate === normalizedRoot ||
      normalizedCandidate.startsWith(`${normalizedRoot}${sep}`)
    )
  }
  return candidate === root || candidate.startsWith(`${root}${sep}`)
}

export function isValidForkId(forkId: string): boolean {
  return FORK_ID_PATTERN.test(forkId)
}

export function getForkOrigin(forkId: string): string {
  if (!isValidForkId(forkId)) {
    throw new Error("Invalid custom frontend fork ID")
  }
  return `${CUSTOM_FRONTEND_SCHEME}://${forkId}`
}

export function getForkPartition(forkId: string): string {
  if (!isValidForkId(forkId)) {
    throw new Error("Invalid custom frontend fork ID")
  }
  return `${CUSTOM_FRONTEND_PARTITION_PREFIX}${forkId}`
}

export function isAllowedViteDevUrl(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== "http:") {
    return false
  }
  if (parsed.username || parsed.password) {
    return false
  }
  const host = parsed.hostname.toLowerCase()
  return host === "127.0.0.1" || host === "localhost"
}

export function resolveForkBundleFilePath(
  bundleRoot: string,
  rawPathname: string
): ForkBundleResolution {
  let decoded: string
  try {
    decoded = decodeURIComponent(rawPathname)
  } catch {
    return { kind: "invalid" }
  }

  if (
    !decoded.startsWith("/") ||
    decoded.includes("\0") ||
    decoded.includes("\\")
  ) {
    return { kind: "invalid" }
  }

  for (const segment of decoded.split("/")) {
    if (segment === "..") {
      return { kind: "invalid" }
    }
  }

  const normalizedRoot = resolve(bundleRoot)
  let rootReal: string
  try {
    rootReal = realpathSync(normalizedRoot)
  } catch {
    return { kind: "missing" }
  }

  const relativePath = decoded === "/" ? "index.html" : decoded.slice(1)
  const candidate = join(rootReal, relativePath)
  if (!isWithinRoot(rootReal, candidate)) {
    return { kind: "invalid" }
  }

  if (!existsSync(candidate)) {
    return { kind: "missing" }
  }

  try {
    const realCandidate = realpathSync(candidate)
    if (!isWithinRoot(rootReal, realCandidate)) {
      return { kind: "invalid" }
    }
    const stat = lstatSync(realCandidate)
    if (!stat.isFile()) {
      return { kind: "missing" }
    }
    return { kind: "file", path: realCandidate }
  } catch {
    return { kind: "invalid" }
  }
}

export function buildForkWebPreferences(
  forkId: string,
  forkPreloadPath: string
): CustomFrontendWebPreferences {
  return {
    allowRunningInsecureContent: false,
    contextIsolation: true,
    nodeIntegration: false,
    partition: getForkPartition(forkId),
    preload: forkPreloadPath,
    sandbox: true,
    webviewTag: false,
  }
}

function isAllowedApiPath(rawPath: string): boolean {
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) {
    return false
  }
  let normalized: URL
  try {
    normalized = new URL(rawPath, "https://heyditto.invalid")
  } catch {
    return false
  }
  if (normalized.origin !== "https://heyditto.invalid") {
    return false
  }
  let decodedPathname = normalized.pathname
  try {
    if (decodedPathname.includes("%")) {
      decodedPathname = decodeURIComponent(decodedPathname)
    }
    while (/%[0-9a-fA-F]{2}/.test(decodedPathname)) {
      const next = decodeURIComponent(decodedPathname)
      if (next === decodedPathname) {
        break
      }
      decodedPathname = next
    }
    if (/[?#\\]/.test(decodedPathname)) {
      return false
    }
    const canonical = new URL(decodedPathname, normalized.origin)
    if (canonical.origin !== normalized.origin) {
      return false
    }
    decodedPathname = canonical.pathname
  } catch {
    return false
  }
  const pathname = decodedPathname
  if (
    DENIED_API_PATH_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(prefix)
    )
  ) {
    return false
  }
  return ALLOWED_API_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

function sanitizeRequestHeaders(
  headers?: Record<string, string>
): Record<string, string> {
  const clean: Record<string, string> = {}
  if (!headers) {
    return clean
  }
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase()
    if (
      BLOCKED_REQUEST_HEADERS.has(lower) ||
      lower.startsWith("x-ditto-") ||
      lower.startsWith("sec-")
    ) {
      continue
    }
    clean[lower] = value
  }
  return clean
}

function sanitizeResponseHeaders(headers: Headers): Record<string, string> {
  const clean: Record<string, string> = {}
  headers.forEach((value, key) => {
    const lower = key.toLowerCase()
    if (BLOCKED_RESPONSE_HEADERS.has(lower) || lower.startsWith("x-ditto-")) {
      return
    }
    clean[lower] = value
  })
  return clean
}

export class CustomFrontendManager {
  private readonly options: CustomFrontendManagerOptions
  private readonly revokedForkIds = new Set<string>()
  private activeFork: LoadedCustomFrontend | null = null

  constructor(options: CustomFrontendManagerOptions) {
    this.options = options
  }

  getActiveFork(): LoadedCustomFrontend | null {
    return this.activeFork
  }

  isRevoked(forkId: string): boolean {
    return this.revokedForkIds.has(forkId)
  }

  async loadFork(
    manifest: CustomFrontendManifest
  ): Promise<LoadedCustomFrontend> {
    if (!this.options.isFeatureEnabled()) {
      throw new Error("Custom frontends feature flag is disabled")
    }
    if (!isValidForkId(manifest.id)) {
      throw new Error("Invalid custom frontend fork ID")
    }
    if (!COMMIT_SHA_PATTERN.test(manifest.commitSha)) {
      throw new Error("Invalid custom frontend commit SHA")
    }
    if (this.revokedForkIds.has(manifest.id)) {
      throw new Error(`Custom frontend "${manifest.id}" has been revoked`)
    }

    let origin: string
    let entryUrl: string

    if (manifest.mode === "bundle") {
      if (!manifest.bundleDir) {
        throw new Error("Bundle mode requires bundleDir")
      }
      const indexResolution = resolveForkBundleFilePath(
        manifest.bundleDir,
        "/index.html"
      )
      if (indexResolution.kind !== "file") {
        throw new Error("Custom frontend bundle is missing index.html")
      }
      origin = getForkOrigin(manifest.id)
      entryUrl = `${origin}/`
    } else if (manifest.mode === "vite-dev") {
      if (!this.options.allowViteDev) {
        throw new Error("Vite dev mode is disabled")
      }
      if (!manifest.devUrl || !isAllowedViteDevUrl(manifest.devUrl)) {
        throw new Error("Vite dev URL must be a loopback http:// URL")
      }
      const parsed = new URL(manifest.devUrl)
      origin = parsed.origin
      entryUrl = parsed.toString()
    } else {
      throw new Error("Unsupported custom frontend mode")
    }

    const webPreferences = buildForkWebPreferences(
      manifest.id,
      this.options.forkPreloadPath
    )

    const loaded: LoadedCustomFrontend = {
      manifest: { ...manifest },
      origin,
      entryUrl,
      partition: webPreferences.partition,
      webPreferences,
    }
    if (this.activeFork) {
      await this.options.sessionAdapter.destroyView(this.activeFork.manifest.id)
    }
    this.activeFork = loaded
    return loaded
  }

  async proxyApiRequest(
    forkId: string,
    request: CustomFrontendApiRequest
  ): Promise<CustomFrontendApiResponse> {
    if (!this.options.isFeatureEnabled()) {
      throw new Error("Custom frontends feature flag is disabled")
    }
    if (this.revokedForkIds.has(forkId)) {
      throw new Error(`Custom frontend "${forkId}" has been revoked`)
    }
    if (!this.activeFork || this.activeFork.manifest.id !== forkId) {
      throw new Error("Custom frontend is not active")
    }

    const method = (request.method ?? "GET").toUpperCase()
    if (!ALLOWED_HTTP_METHODS.has(method)) {
      throw new Error(`Unsupported HTTP method: ${method}`)
    }
    if (!isAllowedApiPath(request.path)) {
      throw new Error("Requested API path is not allowed for custom frontends")
    }

    const base = new URL(this.options.apiBaseUrl)
    const targetUrl = new URL(request.path, base)
    if (targetUrl.origin !== base.origin) {
      throw new Error("Cross-origin API requests are blocked")
    }

    const token = await this.options.getAuthToken()
    if (!token) {
      throw new Error("Not authenticated")
    }

    const sanitizedHeaders = sanitizeRequestHeaders(request.headers)
    sanitizedHeaders.authorization = `Bearer ${token}`

    const fetchFn = this.options.fetchImpl ?? fetch
    let response: Response
    try {
      response = await fetchFn(targetUrl.toString(), {
        method,
        headers: sanitizedHeaders,
        body: method === "GET" || method === "HEAD" ? undefined : request.body,
      })
    } catch {
      // Never propagate raw upstream error strings that might echo headers.
      throw new Error("HeyDitto API request failed")
    }

    const body = await response.text()
    if (this.revokedForkIds.has(forkId)) {
      throw new Error(`Custom frontend "${forkId}" has been revoked`)
    }
    return {
      status: response.status,
      headers: sanitizeResponseHeaders(response.headers),
      body,
    }
  }

  async revokeFork(forkId: string): Promise<void> {
    if (!isValidForkId(forkId)) {
      throw new Error("Invalid custom frontend fork ID")
    }
    this.revokedForkIds.add(forkId)
    const partition = getForkPartition(forkId)
    const wasActive = this.activeFork?.manifest.id === forkId
    if (wasActive) {
      this.activeFork = null
    }

    try {
      await this.options.sessionAdapter.destroyView(forkId)
    } finally {
      try {
        await this.options.sessionAdapter.clearStorageData(partition)
      } finally {
        if (wasActive) {
          await this.options.sessionAdapter.fallbackToOfficialApp(
            BUNDLED_APP_URL
          )
        }
      }
    }
  }
}
