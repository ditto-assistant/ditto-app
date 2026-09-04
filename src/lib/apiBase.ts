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

export const DEV_API_BASE_OPTIONS: readonly DevAPIBaseOption[] = [
  {
    id: "staging-1",
    label: "Staging 1",
    host: "staging-api.heyditto.ai",
    url: "https://staging-api.heyditto.ai",
    shareHost: "staging-share.heyditto.ai",
    shareUrl: "https://staging-share.heyditto.ai",
    queryValue: "staging-api",
  },
  {
    id: "staging-2",
    label: "Staging 2",
    host: "staging-api-2.heyditto.ai",
    url: "https://staging-api-2.heyditto.ai",
    shareHost: "staging-share-2.heyditto.ai",
    shareUrl: "https://staging-share-2.heyditto.ai",
    queryValue: "staging-api-2",
  },
  {
    id: "staging-3",
    label: "Staging 3",
    host: "staging-api-3.heyditto.ai",
    url: "https://staging-api-3.heyditto.ai",
    shareHost: "staging-share-3.heyditto.ai",
    shareUrl: "https://staging-share-3.heyditto.ai",
    queryValue: "staging-api-3",
  },
  {
    id: "staging-4",
    label: "Staging 4",
    host: "staging-api-4.heyditto.ai",
    url: "https://staging-api-4.heyditto.ai",
    shareHost: "staging-share-4.heyditto.ai",
    shareUrl: "https://staging-share-4.heyditto.ai",
    queryValue: "staging-api-4",
  },
  {
    id: "staging-5",
    label: "Staging 5",
    host: "staging-api-5.heyditto.ai",
    url: "https://staging-api-5.heyditto.ai",
    shareHost: "staging-share-5.heyditto.ai",
    shareUrl: "https://staging-share-5.heyditto.ai",
    queryValue: "staging-api-5",
  },
  {
    id: "staging-6",
    label: "Staging 6",
    host: "staging-api-6.heyditto.ai",
    url: "https://staging-api-6.heyditto.ai",
    shareHost: "staging-share-6.heyditto.ai",
    shareUrl: "https://staging-share-6.heyditto.ai",
    queryValue: "staging-api-6",
  },
  {
    id: "staging-7",
    label: "Staging 7",
    host: "staging-api-7.heyditto.ai",
    url: "https://staging-api-7.heyditto.ai",
    shareHost: "staging-share-7.heyditto.ai",
    shareUrl: "https://staging-share-7.heyditto.ai",
    queryValue: "staging-api-7",
  },
  {
    id: "staging-8",
    label: "Staging 8",
    host: "staging-api-8.heyditto.ai",
    url: "https://staging-api-8.heyditto.ai",
    shareHost: "staging-share-8.heyditto.ai",
    shareUrl: "https://staging-share-8.heyditto.ai",
    queryValue: "staging-api-8",
  },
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

const MODE = import.meta.env.MODE
const IS_VITE_DEV_SERVER = import.meta.env.DEV
const BUILD_BACKEND_ALIAS = import.meta.env.VITE_DITTO_BACKEND_ALIAS
const DEFAULT_STAGING_API_BASE_URL =
  DEV_API_BASE_OPTIONS.find((option) => option.id === "staging-4")?.url ??
  DEV_API_BASE_OPTIONS[0].url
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

export function isBuildAPIBasePinned(
  mode = MODE,
  buildBackendAlias = BUILD_BACKEND_ALIAS
) {
  return getBuildAPIBaseURL(mode, buildBackendAlias) !== null
}

export function isDevAPIBaseSelectionEnabled(
  mode = MODE,
  buildBackendAlias = BUILD_BACKEND_ALIAS
) {
  return !isBuildAPIBasePinned(mode, buildBackendAlias)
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
    if (
      candidate.protocol === "https:" &&
      !candidate.port &&
      !candidate.username &&
      !candidate.password &&
      /^pr-[1-9][0-9]*-api\.heyditto\.ai$/.test(candidate.hostname)
    )
      return origin
    return API_BASE_ALIASES.get(origin) ?? null
  } catch {
    return null
  }
}

export function readDevAPIBaseURLFromSearch(search: string) {
  const params = new URLSearchParams(search)
  for (const key of DEV_API_BASE_QUERY_PARAMS) {
    const normalized = normalizeDevAPIBaseURL(params.get(key))
    if (normalized) return normalized
  }
  return null
}

export function hydrateDevAPIBaseURLFromQuery() {
  if (!isDevAPIBaseSelectionEnabled()) return null
  if (typeof window === "undefined") return null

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

export function getConfiguredDevAPIBaseURL() {
  if (!isDevAPIBaseSelectionEnabled()) return null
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

export function getAPIBaseURL() {
  const configured = getConfiguredDevAPIBaseURL()
  return configured ?? getDefaultAPIBaseURL()
}

export function getDevAPIBaseOptionByURL(url: string) {
  const normalized = normalizeDevAPIBaseURL(url)
  if (!normalized) return undefined
  const preview = normalized.match(
    /^https:\/\/pr-([1-9][0-9]*)-api\.heyditto\.ai$/
  )
  if (preview) {
    const shareHost = `pr-${preview[1]}-share.heyditto.ai`
    return {
      id: `pr-${preview[1]}`,
      label: `PR ${preview[1]}`,
      host: new URL(normalized).hostname,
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
      hostname === "share.heyditto.ai" ||
      hostname === "staging-share.heyditto.ai" ||
      /^staging-share-[2-8]\.heyditto\.ai$/.test(hostname)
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
