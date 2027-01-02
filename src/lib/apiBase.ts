import { previewServiceURL } from "./previewEnvironment"
import { isNativePlatform } from "@/lib/platform"

export const DEV_API_BASE_LOCAL_STORAGE_KEY = "ditto:dev-api-base-url"
export const DEV_API_BASE_QUERY_PARAMS = [
  "apiBase",
  "dittoApiBase",
  "stagingApi",
] as const

export type DevAPIBaseOption = {
  id: string
  label: string
  host: string
  url: string
  shareHost: string
  shareUrl: string
  queryValue: string
}

// Named compatibility staging lanes on prod-2 (staging-1..N). PR previews
// (pr-N-api.heyditto.ai) are dynamic and never enumerated here.
//
// One lane remains. staging-2..16 were decommissioned in favour of
// spawn-and-die pr-N/be-N previews, and their DNS records are gone, so
// enumerating them here would only offer dead hosts in the Dev tab and accept
// `?apiBase=staging-api-7` overrides that cannot resolve. Reach a preview
// backend through its own `pr-N`/`be-N` hostname instead.
export const STAGING_LANE_COUNT = 1
// Ephemeral previews on prod-2: `pr-N` is provisioned for frontend PR N and
// compiled into that PR's Firebase preview; `be-N` is provisioned for backend
// PR N alone and `br-N` for Backroom PR N, both reached from the staging
// frontend through `?apiBase=`. All are accepted as query/localStorage
// overrides wherever the selector is unlocked. Keep in sync with
// scripts/preview-backend.ts.
const PREVIEW_API_HOST_PATTERN = /^(pr|be|br)-([1-9][0-9]*)-api\.heyditto\.ai$/
const PREVIEW_SHARE_HOST_PATTERN =
  /^(pr|be|br)-([1-9][0-9]*)-share\.heyditto\.ai$/
// Lane used for frontend-preview QA: a PR with no [backend:...] marker builds
// against it (alias `qa`) so its preview can mint test-account logins. Lane 1
// is the canonical staging-api.heyditto.ai.
// Keep in sync with QA_LANE in scripts/preview-backend.ts.
const QA_LANE = 1

function stagingLaneOption(lane: number): DevAPIBaseOption {
  // staging-1 keeps the historical unsuffixed hostnames.
  const suffix = lane === 1 ? "" : `-${lane}`
  const host = `staging-api${suffix}.heyditto.ai`
  const shareHost = `staging-share${suffix}.heyditto.ai`
  return {
    id: `staging-${lane}`,
    label: `Staging ${lane}`,
    host,
    url: `https://${host}`,
    shareHost,
    shareUrl: `https://${shareHost}`,
    queryValue: `staging-api${suffix}`,
  }
}

export const DEV_API_BASE_OPTIONS: readonly DevAPIBaseOption[] = [
  ...Array.from({ length: STAGING_LANE_COUNT }, (_, index) =>
    stagingLaneOption(index + 1)
  ),
  {
    id: "production",
    label: "Production",
    host: "api.heyditto.ai",
    url: "https://api.heyditto.ai",
    shareHost: "share.heyditto.ai",
    shareUrl: "https://share.heyditto.ai",
    queryValue: "prod",
  },
]

export const STAGING_API_BASE_OPTIONS = DEV_API_BASE_OPTIONS.filter((option) =>
  option.id.startsWith("staging-")
)

const PRODUCTION_API_BASE_URL = "https://api.heyditto.ai"
const MODE = import.meta.env.MODE
const IS_VITE_DEV_SERVER = import.meta.env.DEV
const BUILD_BACKEND_ALIAS = import.meta.env.VITE_DITTO_BACKEND_ALIAS
// `staging` and `default` name the QA lane, the same host the backend's own
// staging deploys target. Keep in sync with DEFAULT_STAGING_LANE in
// scripts/preview-backend.ts.
const DEFAULT_STAGING_API_BASE_URL =
  DEV_API_BASE_OPTIONS.find((option) => option.id === `staging-${QA_LANE}`)
    ?.url ?? DEV_API_BASE_OPTIONS[0].url
let queryConfiguredDevAPIBaseURL: string | null = null

const API_BASE_ALIASES = new Map<string, string>(
  DEV_API_BASE_OPTIONS.flatMap((option) => [
    [option.id, option.url],
    [option.host, option.url],
    [option.queryValue, option.url],
    [option.url, option.url],
  ])
)

API_BASE_ALIASES.set("default", DEFAULT_STAGING_API_BASE_URL)
API_BASE_ALIASES.set("staging", DEFAULT_STAGING_API_BASE_URL)
API_BASE_ALIASES.set("production", "https://api.heyditto.ai")
API_BASE_ALIASES.set(
  "qa",
  DEV_API_BASE_OPTIONS.find((option) => option.id === `staging-${QA_LANE}`)
    ?.url ?? DEFAULT_STAGING_API_BASE_URL
)

export function getBuildAPIBaseURL(
  mode = MODE,
  buildBackendAlias = BUILD_BACKEND_ALIAS
) {
  const normalized = normalizeDevAPIBaseURL(buildBackendAlias)
  if (!normalized) return null
  if (mode === "production" && normalized !== "https://api.heyditto.ai") {
    return null
  }
  return normalized
}

/**
 * Whether this build may only ever talk to the production API: every
 * production-mode build, and every build pinned to production whatever its Vite
 * mode. The Android, iOS and extension releases are built in their own modes.
 */
function isProductionAPIOnly(
  mode: string,
  buildBackendAlias: string | undefined
) {
  return (
    mode === "production" ||
    getBuildAPIBaseURL(mode, buildBackendAlias) === PRODUCTION_API_BASE_URL
  )
}

export function isBuildAPIBasePinned(
  mode = MODE,
  buildBackendAlias = BUILD_BACKEND_ALIAS
) {
  return getBuildAPIBaseURL(mode, buildBackendAlias) !== null
}

// The only hosts where `?apiBase=` works. The live build is unpinned so that QA
// can point staging-app.heyditto.ai at a preview backend, and the same build is
// served on every host customers use. A link there must not be able to send a
// signed-in customer's requests, and the sign-in token they carry, to another
// backend, or leave the app stuck on one (DITTO-4371). So a host that is not
// listed here, such as a new alias or the desktop and mobile shells, has the
// override off. That includes Firebase's default hosting names for the live site
// (ditto-app-dev.web.app and ditto-app-dev.firebaseapp.com), which serve the live
// build too. Previews have a `--<channel>` name of their own, matched below.
const STAGING_APP_HOSTNAMES: ReadonlySet<string> = new Set([
  "staging-app.heyditto.ai",
  "staging-assistant.heyditto.ai",
])
// Firebase preview channels: <site>--<channel>.web.app.
const PREVIEW_CHANNEL_PATTERN =
  /^(?:ditto-app-dev|ditto-v2)--[a-z0-9-]+\.web\.app$/

function currentHostname() {
  return typeof window === "undefined" ? "" : window.location.hostname
}

export function isDevAPIBaseSelectionEnabled(
  mode = MODE,
  buildBackendAlias = BUILD_BACKEND_ALIAS,
  hostname = currentHostname(),
  isViteDevServer = IS_VITE_DEV_SERVER
) {
  if (isBuildAPIBasePinned(mode, buildBackendAlias)) return false
  const host = hostname.toLowerCase()
  return (
    STAGING_APP_HOSTNAMES.has(host) ||
    PREVIEW_CHANNEL_PATTERN.test(host) ||
    (mode !== "production" && isViteDevServer && isLocalDevHostname(host))
  )
}

// Whether the Dev settings tab (which shows / lets you switch the backend the
// build talks to) should be present at all. Native apps never expose the tab.
// On the web, it's visible in every NON-production context — local dev, staging,
// and pinned staging previews (e.g.
// `[backend:staging-1]`), where the api-base selector is read-only but you still
// need to SEE which backend is wired in. It's hidden only for a real production
// build (unpinned production, or pinned to the production backend). Note this is
// distinct from isDevAPIBaseSelectionEnabled, which gates whether the selector is
// EDITABLE (unpinned only) — a pinned staging preview shows the tab read-only.
export function isDevSettingsTabVisible(
  mode = MODE,
  buildBackendAlias = BUILD_BACKEND_ALIAS,
  isNativeApp = isNativePlatform()
) {
  if (isNativeApp) return false

  const pinned = getBuildAPIBaseURL(mode, buildBackendAlias)
  if (pinned === null) return mode !== "production"
  return pinned !== "https://api.heyditto.ai"
}

export function getDefaultAPIBaseURL(
  mode = MODE,
  isViteDevServer = IS_VITE_DEV_SERVER,
  envAPIBaseURL = import.meta.env.VITE_DITTO_API_BASE,
  allowEnvAPIBaseOverride = import.meta.env.VITE_ALLOW_DITTO_API_BASE_OVERRIDE,
  buildBackendAlias = BUILD_BACKEND_ALIAS
) {
  const buildAPIBaseURL = getBuildAPIBaseURL(mode, buildBackendAlias)
  if (buildAPIBaseURL) return buildAPIBaseURL

  const configuredDefault =
    mode !== "production" && allowEnvAPIBaseOverride === "true"
      ? normalizeDevAPIBaseURL(envAPIBaseURL)
      : null
  if (configuredDefault) return configuredDefault

  switch (mode) {
    case "simulator":
      return import.meta.env.VITE_SIMULATOR_API_URL || "http://localhost:4100"
    case "development":
      return isViteDevServer
        ? "http://localhost:3400"
        : "https://api.heyditto.ai"
    case "production":
      return "https://api.heyditto.ai"
    case "staging":
      return "https://api.heyditto.ai"
    default:
      return "https://api.heyditto.ai"
  }
}

export function normalizeDevAPIBaseURL(value: string | null | undefined) {
  const trimmed = value?.trim()
  if (!trimmed) return null

  const alias = API_BASE_ALIASES.get(trimmed.toLowerCase())
  if (alias) return alias

  try {
    const candidate = trimmed.includes("://")
      ? new URL(trimmed)
      : new URL(`https://${trimmed}`)
    const origin = candidate.origin.toLowerCase()
    // An ephemeral preview backend (`[backend:<branch>]` on a frontend PR) is
    // a per-PR host rather than a named lane, so it cannot be in the alias
    // table. Accept the exact shape the preview coordinator provisions, and
    // nothing looser: https, no port, no credentials.
    if (
      candidate.protocol === "https:" &&
      !candidate.port &&
      !candidate.username &&
      !candidate.password &&
      PREVIEW_API_HOST_PATTERN.test(candidate.hostname)
    )
      return origin
    return API_BASE_ALIASES.get(origin) ?? null
  } catch {
    return null
  }
}

function isLoopbackHostname(hostname: string) {
  return (
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]"
  )
}

/** This computer, or its address on the local network, as a phone opens it. */
function isLocalDevHostname(hostname: string) {
  return (
    isLoopbackHostname(hostname) ||
    hostname.endsWith(".local") ||
    /^(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2,3}$/.test(
      hostname
    )
  )
}

/**
 * The API base a link may name for one page (the OAuth consent page's
 * `_api_base`): in production builds, and in builds pinned to production, only
 * the production API origin (`https://api.heyditto.ai`) is trusted so production
 * Firebase ID tokens are never sent to staging or ephemeral preview backends
 * (P3-5 / DITTO-3914). Other builds (local development, unpinned native
 * development builds, previews and staging) still accept Ditto-operated
 * staging/preview lanes and loopback backends.
 */
export function trustedLinkAPIBaseURL(
  value: string | null | undefined,
  mode = MODE,
  buildBackendAlias = BUILD_BACKEND_ALIAS
): string | null {
  const normalized = normalizeDevAPIBaseURL(value)
  if (isProductionAPIOnly(mode, buildBackendAlias)) {
    return normalized === PRODUCTION_API_BASE_URL ? normalized : null
  }
  if (normalized) return normalized
  try {
    const candidate = new URL(value?.trim() ?? "")
    if (
      (candidate.protocol === "http:" || candidate.protocol === "https:") &&
      !candidate.username &&
      !candidate.password &&
      isLoopbackHostname(candidate.hostname)
    )
      return candidate.origin
  } catch {
    return null
  }
  return null
}

/**
 * Whether the page's own origin is a web server of ours, which may be sent
 * credentials. A packaged app's is not: capacitor://, ditto-desktop://,
 * chrome-extension:// and Android's https://localhost only hold the app's own
 * files, and their origins can be opaque, which makes unrelated addresses look
 * the same. A release build doesn't trust plain http or this computer either.
 */
function isOwnWebOrigin(here: URL, productionOnly: boolean) {
  if (here.protocol === "https:")
    return !productionOnly || !isLoopbackHostname(here.hostname)
  return here.protocol === "http:" && !productionOnly
}

/**
 * Whether a request to `url` may carry the signed-in user's Ditto credentials:
 * this app's own web origin, its configured API, or another Ditto-operated API
 * host (or loopback) where this build may use one. A URL from anywhere else gets
 * no Authorization header, whoever built it.
 */
export function mayCarryDittoCredentials(
  url: string,
  mode = MODE,
  buildBackendAlias = BUILD_BACKEND_ALIAS,
  here = typeof window === "undefined" ? undefined : window.location.href
): boolean {
  let target: URL
  try {
    target = new URL(url, here)
  } catch {
    return false
  }
  if (target.protocol !== "https:" && target.protocol !== "http:") return false
  if (here) {
    const page = new URL(here)
    if (
      target.origin === page.origin &&
      isOwnWebOrigin(page, isProductionAPIOnly(mode, buildBackendAlias))
    )
      return true
  }
  try {
    const configured = getAPIBaseURL(currentHostname(), buildBackendAlias)
    if (target.origin === new URL(configured).origin) return true
  } catch {
    // An unparsable configured base cannot vouch for anything.
  }
  return (
    trustedLinkAPIBaseURL(target.origin, mode, buildBackendAlias) ===
    target.origin
  )
}

export function readDevAPIBaseURLFromSearch(search: string) {
  const params = new URLSearchParams(search)
  for (const key of DEV_API_BASE_QUERY_PARAMS) {
    const normalized = normalizeDevAPIBaseURL(params.get(key))
    if (normalized) return normalized
  }
  return null
}

export function hydrateDevAPIBaseURLFromQuery(hostname = currentHostname()) {
  if (typeof window === "undefined") return null
  if (!isDevAPIBaseSelectionEnabled(MODE, BUILD_BACKEND_ALIAS, hostname)) {
    // An earlier version may have stored an override here. Nothing in the app
    // could clear it.
    try {
      if (localStorage.getItem(DEV_API_BASE_LOCAL_STORAGE_KEY) !== null)
        clearConfiguredDevAPIBaseURL()
    } catch {
      // localStorage may be blocked; the override is ignored either way.
    }
    return null
  }

  const selected = readDevAPIBaseURLFromSearch(window.location.search)
  if (!selected) return null

  queryConfiguredDevAPIBaseURL = selected
  try {
    localStorage.setItem(DEV_API_BASE_LOCAL_STORAGE_KEY, selected)
  } catch {
    // localStorage may be blocked; the current page still uses the query value.
  }
  return selected
}

export function getConfiguredDevAPIBaseURL(hostname = currentHostname()) {
  if (!isDevAPIBaseSelectionEnabled(MODE, BUILD_BACKEND_ALIAS, hostname))
    return null
  if (queryConfiguredDevAPIBaseURL) return queryConfiguredDevAPIBaseURL
  if (typeof window === "undefined") return null

  try {
    const stored = localStorage.getItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
    const normalized = normalizeDevAPIBaseURL(stored)
    if (!stored || normalized) return normalized
    localStorage.removeItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
  } catch {
    return null
  }
  return null
}

export function setConfiguredDevAPIBaseURL(url: string) {
  if (!isDevAPIBaseSelectionEnabled()) {
    throw new Error("This Ditto build is pinned to its backend")
  }
  const normalized = normalizeDevAPIBaseURL(url)
  if (!normalized) {
    throw new Error("Unsupported Ditto API backend")
  }
  queryConfiguredDevAPIBaseURL = normalized
  localStorage.setItem(DEV_API_BASE_LOCAL_STORAGE_KEY, normalized)
  return normalized
}

export function clearConfiguredDevAPIBaseURL() {
  queryConfiguredDevAPIBaseURL = null
  localStorage.removeItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
}

export function getAPIBaseURL(
  hostname = currentHostname(),
  buildBackendAlias = BUILD_BACKEND_ALIAS
) {
  // A build pinned to production stays there on every host it is served from.
  if (getBuildAPIBaseURL(MODE, buildBackendAlias) === PRODUCTION_API_BASE_URL)
    return PRODUCTION_API_BASE_URL
  const canonical = hostname ? previewServiceURL("api", hostname) : null
  if (canonical) return canonical
  const configured = getConfiguredDevAPIBaseURL(hostname)
  return configured ?? getDefaultAPIBaseURL()
}

export function getDevAPIBaseOptionByURL(url: string) {
  const normalized = normalizeDevAPIBaseURL(url)
  if (!normalized) return undefined
  const host = new URL(normalized).hostname
  const preview = host.match(PREVIEW_API_HOST_PATTERN)
  if (preview) {
    const [, kind, number] = preview
    const shareHost = `${kind}-${number}-share.heyditto.ai`
    return {
      id: `${kind}-${number}`,
      label:
        kind === "be"
          ? `Backend PR ${number}`
          : kind === "br"
            ? `Backroom PR ${number}`
            : `PR ${number}`,
      host,
      url: normalized,
      shareHost,
      shareUrl: `https://${shareHost}`,
      queryValue: normalized,
    }
  }
  return DEV_API_BASE_OPTIONS.find((option) => option.url === normalized)
}

function inferShareBaseURLFromPublicURL(publicURL: string) {
  if (!publicURL) return null

  try {
    const { hostname, origin } = new URL(publicURL)
    if (hostname === "staging.heyditto.ai") {
      return "https://staging-share.heyditto.ai"
    }
    if (
      PREVIEW_SHARE_HOST_PATTERN.test(hostname) ||
      DEV_API_BASE_OPTIONS.some((option) => option.shareHost === hostname)
    ) {
      return origin
    }
  } catch {
    return null
  }

  return null
}

export function getShareBaseURL(apiBaseURL = getAPIBaseURL(), publicURL = "") {
  return (
    getDevAPIBaseOptionByURL(apiBaseURL)?.shareUrl ??
    inferShareBaseURLFromPublicURL(publicURL) ??
    "https://share.heyditto.ai"
  )
}

export function resolveShareURL(
  publicURL: string,
  shareID = "",
  apiBaseURL = getAPIBaseURL()
) {
  const shareBaseURL = getShareBaseURL(apiBaseURL, publicURL)
  if (shareID) return `${shareBaseURL}/s/${encodeURIComponent(shareID)}`
  if (!publicURL) return ""

  try {
    const url = new URL(publicURL)
    if (url.pathname.startsWith("/s/")) {
      const shareURL = new URL(
        url.pathname + url.search + url.hash,
        shareBaseURL
      )
      return shareURL.toString()
    }
  } catch {
    return publicURL
  }

  return publicURL
}

hydrateDevAPIBaseURLFromQuery()
