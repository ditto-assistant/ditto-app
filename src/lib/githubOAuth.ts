export const GITHUB_OAUTH_CALLBACK_MESSAGE_TYPE = "github-oauth-callback"
export const GITHUB_CALLBACK_CHANNEL_NAME = "ditto-github-callback"
export const GITHUB_CALLBACK_READY_MESSAGE_TYPE = "ditto-github-callback-ready"
export const GITHUB_CALLBACK_TARGET_MESSAGE_TYPE =
  "ditto-github-callback-target"
export const GITHUB_WEB_CALLBACK_PATH = "/github/callback"
export const GITHUB_NATIVE_HTTPS_CALLBACK_ORIGIN =
  "https://assistant.heyditto.ai"
export const GITHUB_NATIVE_HTTPS_CALLBACK_URL = `${GITHUB_NATIVE_HTTPS_CALLBACK_ORIGIN}${GITHUB_WEB_CALLBACK_PATH}`
export const GITHUB_NATIVE_CALLBACK_SCHEME = "ai.omniaura.ditto"
export const GITHUB_NATIVE_CALLBACK_HOST = "github"
export const GITHUB_NATIVE_CALLBACK_PATH = "/callback"

const GITHUB_HOSTED_WEB_ORIGINS = new Set([
  GITHUB_NATIVE_HTTPS_CALLBACK_ORIGIN,
  "https://staging-assistant.heyditto.ai",
  "https://staging-app.heyditto.ai",
  // V2 is the production shell at app.heyditto.ai; v2.heyditto.ai stays as
  // the alias it launched on.
  "https://app.heyditto.ai",
  "https://v2.heyditto.ai",
])

function normalizeGitHubReturnOrigin(rawOrigin: string): string | null {
  try {
    const url = new URL(rawOrigin)
    if (rawOrigin !== url.origin) return null

    const isLocalhost =
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "[::1]"
    if (isLocalhost) {
      return url.protocol === "http:" || url.protocol === "https:"
        ? url.origin
        : null
    }

    if (url.protocol !== "https:") return null
    if (GITHUB_HOSTED_WEB_ORIGINS.has(url.origin)) return url.origin

    // Canonical per-PR app origins are isolated by the preview coordinator.
    // They must receive the callback from the registered production endpoint.
    if (/^pr-[1-9][0-9]*-app\.heyditto\.ai$/.test(url.hostname) && !url.port) {
      return url.origin
    }

    const isDittoFirebaseHost =
      /^ditto-app-dev(?:--[a-z0-9-]+)?\.(?:web\.app|firebaseapp\.com)$/.test(
        url.hostname
      )
    return isDittoFirebaseHost ? url.origin : null
  } catch {
    return null
  }
}

export type GitHubOAuthCallbackParams = {
  code: string | null
  state: string | null
  error: string | null
}

export type GitHubCallbackMessage = GitHubOAuthCallbackParams & {
  type: typeof GITHUB_OAUTH_CALLBACK_MESSAGE_TYPE
  installationId: string | null
  setupAction: string | null
}

type GitHubCallbackHandshakeMessage = {
  type:
    | typeof GITHUB_CALLBACK_READY_MESSAGE_TYPE
    | typeof GITHUB_CALLBACK_TARGET_MESSAGE_TYPE
}

export function createGitHubCallbackReadyMessage(): GitHubCallbackHandshakeMessage {
  return { type: GITHUB_CALLBACK_READY_MESSAGE_TYPE }
}

export function createGitHubCallbackTargetMessage(): GitHubCallbackHandshakeMessage {
  return { type: GITHUB_CALLBACK_TARGET_MESSAGE_TYPE }
}

export function isGitHubCallbackReadyMessage(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    (value as Record<string, unknown>).type ===
      GITHUB_CALLBACK_READY_MESSAGE_TYPE
  )
}

export function isGitHubCallbackTargetMessage(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    (value as Record<string, unknown>).type ===
      GITHUB_CALLBACK_TARGET_MESSAGE_TYPE
  )
}

export function isAllowedGitHubReturnOrigin(origin: string): boolean {
  return normalizeGitHubReturnOrigin(origin) === origin
}

export function createGitHubCallbackMessage(
  search: string
): GitHubCallbackMessage {
  const params = new URLSearchParams(search)
  return {
    type: GITHUB_OAUTH_CALLBACK_MESSAGE_TYPE,
    code: params.get("code"),
    state: params.get("state"),
    error: params.get("error"),
    installationId: params.get("installation_id"),
    setupAction: params.get("setup_action"),
  }
}

export function parseGitHubCallbackMessage(
  value: unknown
): GitHubCallbackMessage | null {
  if (!value || typeof value !== "object") return null

  const message = value as Record<string, unknown>
  if (message.type !== GITHUB_OAUTH_CALLBACK_MESSAGE_TYPE) return null

  const nullableString = (field: string) => {
    const fieldValue = message[field]
    return fieldValue === null || typeof fieldValue === "string"
      ? fieldValue
      : undefined
  }
  const code = nullableString("code")
  const state = nullableString("state")
  const error = nullableString("error")
  const installationId = nullableString("installationId")
  const setupAction = nullableString("setupAction")
  if (
    code === undefined ||
    state === undefined ||
    error === undefined ||
    installationId === undefined ||
    setupAction === undefined
  ) {
    return null
  }

  return {
    type: GITHUB_OAUTH_CALLBACK_MESSAGE_TYPE,
    code,
    state,
    error,
    installationId,
    setupAction,
  }
}

export function getGitHubRedirectUri(_isNative: boolean, _origin: string) {
  return GITHUB_NATIVE_HTTPS_CALLBACK_URL
}

export function parseGitHubOAuthCallbackURL(
  rawURL: string
): GitHubOAuthCallbackParams | null {
  try {
    const url = new URL(rawURL)
    const isHostedCallback =
      url.protocol === "https:" &&
      url.origin === GITHUB_NATIVE_HTTPS_CALLBACK_ORIGIN &&
      url.pathname === GITHUB_WEB_CALLBACK_PATH
    const isNativeSchemeCallback =
      url.protocol === `${GITHUB_NATIVE_CALLBACK_SCHEME}:` &&
      url.hostname === GITHUB_NATIVE_CALLBACK_HOST &&
      url.pathname === GITHUB_NATIVE_CALLBACK_PATH

    if (!isHostedCallback && !isNativeSchemeCallback) return null

    return {
      code: url.searchParams.get("code"),
      state: url.searchParams.get("state"),
      error: url.searchParams.get("error"),
    }
  } catch {
    return null
  }
}

export function createGitHubNativeCallbackURL(search: string) {
  if (!search) {
    return `${GITHUB_NATIVE_CALLBACK_SCHEME}://${GITHUB_NATIVE_CALLBACK_HOST}${GITHUB_NATIVE_CALLBACK_PATH}`
  }
  const query = search.startsWith("?") ? search : `?${search}`
  return `${GITHUB_NATIVE_CALLBACK_SCHEME}://${GITHUB_NATIVE_CALLBACK_HOST}${GITHUB_NATIVE_CALLBACK_PATH}${query}`
}
