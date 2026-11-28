const DEFAULT_HOSTED_APP_URL = "https://assistant.heyditto.ai"
const DEVELOPMENT_APP_URL = "http://localhost:3000"

const RELEASE_CHANNEL_APP_URLS = {
  dev: "https://ditto-app-dev.web.app",
  production: DEFAULT_HOSTED_APP_URL,
  staging: "https://staging-app.heyditto.ai",
} as const

const TRUSTED_APP_HOSTS = new Set([
  "assistant.heyditto.ai",
  "app.heyditto.ai",
  "staging-app.heyditto.ai",
  "ditto-app-dev.firebaseapp.com",
  "ditto-app-dev.web.app",
])

const AUTH_CALLBACK_HOSTS = new Set([...TRUSTED_APP_HOSTS, "heyditto.ai"])

const AUTH_POPUP_START_PATH_PREFIXES = new Map<string, readonly string[]>([
  ["accounts.google.com", ["/o/oauth2/", "/signin/oauth"]],
  ["appleid.apple.com", ["/auth/authorize"]],
  ["github.com", ["/login/oauth/authorize"]],
  ["api.twitter.com", ["/oauth/authenticate", "/oauth/authorize"]],
  ["twitter.com", ["/i/oauth2/authorize"]],
  ["x.com", ["/i/oauth2/authorize"]],
])

const AUTH_POPUP_NAVIGATION_HOSTS = new Set([
  "accounts.google.com",
  "api.twitter.com",
  "appleid.apple.com",
  "github.com",
  "twitter.com",
  "x.com",
])

const AUTH_CALLBACK_PATH_PREFIXES = ["/__/auth/"] as const

const EXTERNAL_LINK_DOMAINS = [
  // Ditto app, support, billing, auth, and source-control destinations.
  "heyditto.ai",
  "stripe.com",
  "google.com",
  "github.com",
  "apple.com",
  "twitter.com",
  "x.com",
  // Settings docs and integration provider key-management destinations.
  "antigravity.google",
  "anthropic.com",
  "brave.com",
  "cerebras.ai",
  "chutes.ai",
  "claude.com",
  "clawhub.ai",
  "cursor.com",
  "desearch.ai",
  "exa.ai",
  "firecrawl.dev",
  "jina.ai",
  "nvidia.com",
  "openai.com",
  "openclaw.ai",
  "opencode.ai",
  "openrouter.ai",
  "parallel.ai",
  "perplexity.ai",
] as const

export type NavigationPolicyDecision =
  | "allow-in-app"
  | "block"
  | "open-external"

export type WindowOpenPolicyDecision =
  | "allow-auth-popup"
  | "block"
  | "open-external"

export type ConnectorAuthorizationProvider = "slack" | "discord"

interface NavigationPolicyOptions {
  allowAuthNavigation?: boolean
  allowConnectorAuthorizationNavigation?: ConnectorAuthorizationProvider
}

interface DesktopAppURLOptions {
  buildOverride?: string
  isPackaged: boolean
  releaseChannel?: string
  runtimeOverride?: string
}

interface SecureWebPreferencesOptions {
  devTools: boolean
  preload?: string
}

interface DesktopPermissionPolicyBase {
  desktopAppOrigin: string
  isMainFrame?: boolean
  permission: string
  requestingUrl?: string
  securityOrigin?: string
  webContentsUrl?: string
}

interface DesktopPermissionRequestPolicyOptions extends DesktopPermissionPolicyBase {
  mediaTypes?: readonly string[]
}

interface DesktopPermissionCheckPolicyOptions extends DesktopPermissionPolicyBase {
  mediaType?: string
  requestingOrigin?: string
}

type ResponseHeaders = Record<string, string | string[]>

const DISCORD_ORIGIN = "https://discord.com"

export const DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS = [
  DISCORD_ORIGIN,
  "https://accounts.google.com",
  "https://github.com",
  "https://appleid.apple.com",
  "https://api.twitter.com",
  "https://api.x.com",
  "https://twitter.com",
  "https://x.com",
  "https://slack.com",
] as const

const DESKTOP_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com https://plausible.io",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https://fonts.gstatic.com",
  // Attachment previews fetch bytes from object URLs created by the renderer.
  "connect-src 'self' https: wss: ws: blob:",
  "media-src 'self' data: blob: https:",
  "worker-src 'self' blob:",
  "frame-src 'self' https:",
  "manifest-src 'self'",
  "form-action 'self' https://*.heyditto.ai https://*.stripe.com",
].join("; ")

const CLIPBOARD_WRITE_PERMISSIONS = new Set([
  "clipboard-sanitized-write",
  "clipboard-write",
])

export function resolveDesktopAppURL({
  buildOverride,
  isPackaged,
  releaseChannel,
  runtimeOverride,
}: DesktopAppURLOptions): URL {
  const fallback = new URL(
    isPackaged ? DEFAULT_HOSTED_APP_URL : DEVELOPMENT_APP_URL
  )

  for (const value of [runtimeOverride, buildOverride]) {
    if (!value) continue

    const url = parseURL(value)
    if (url && isAllowedDesktopAppURL(url)) return url
  }

  if (isPackaged) {
    return resolveReleaseChannelAppURL(releaseChannel) ?? fallback
  }

  return fallback
}

function parseURL(value: string): URL | null {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

function hostMatchesDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`)
}

function resolveReleaseChannelAppURL(value: string | undefined): URL | null {
  if (!value) return null

  const releaseChannel = value.trim().toLowerCase()
  const appURL =
    RELEASE_CHANNEL_APP_URLS[
      releaseChannel as keyof typeof RELEASE_CHANNEL_APP_URLS
    ]

  return appURL ? new URL(appURL) : null
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1"
  )
}

export function isAllowedDesktopAppURL(url: URL): boolean {
  if (url.protocol === "https:" && TRUSTED_APP_HOSTS.has(url.hostname)) {
    return true
  }

  if (url.protocol === "http:" && isLoopbackHost(url.hostname)) {
    return true
  }

  return false
}

export function isTrustedAppURL(
  value: string,
  desktopAppOrigin: string
): boolean {
  const url = parseURL(value)
  if (!url) return false

  if (url.origin === desktopAppOrigin) return true
  if (url.protocol === "https:" && TRUSTED_APP_HOSTS.has(url.hostname)) {
    return true
  }

  return false
}

function isFirebaseAuthWidgetURL(url: URL, desktopAppOrigin: string): boolean {
  return (
    (url.origin === desktopAppOrigin ||
      AUTH_CALLBACK_HOSTS.has(url.hostname)) &&
    AUTH_CALLBACK_PATH_PREFIXES.some((pathPrefix) =>
      url.pathname.startsWith(pathPrefix)
    )
  )
}

export function getConnectorAuthorizationCallback(
  url: URL,
  desktopAppOrigin: string
): {
  callback: URL
  provider: ConnectorAuthorizationProvider
  returnToOpener: boolean
} | null {
  const slack =
    url.origin === "https://slack.com" && url.pathname === "/oauth/v2/authorize"
  const discord =
    url.origin === DISCORD_ORIGIN && url.pathname === "/oauth2/authorize"
  if ((!slack && !discord) || url.username || url.password || url.hash)
    return null

  const params = url.searchParams
  const [redirect, duplicateRedirect] = params.getAll("redirect_uri")
  const callback = redirect ? parseURL(redirect) : null
  if (
    !params.get("state")?.trim() ||
    duplicateRedirect !== undefined ||
    !callback ||
    !isAllowedDesktopAppURL(callback) ||
    (callback.origin !== desktopAppOrigin &&
      (callback.protocol !== "https:" || callback.port)) ||
    callback.username ||
    callback.password ||
    callback.search ||
    callback.hash
  ) {
    return null
  }

  const clientID = params.get("client_id") ?? ""
  const scope = params.get("scope")?.trim()
  if (slack && /^\d+\.\d+$/.test(clientID)) {
    if (callback.pathname === "/slack/callback" && scope)
      return { callback, provider: "slack", returnToOpener: false }

    if (
      callback.pathname === "/connect/oauth/slack" &&
      !scope &&
      params.get("user_scope")?.trim()
    ) {
      return { callback, provider: "slack", returnToOpener: true }
    }
  }

  if (
    discord &&
    callback.pathname === "/connect/oauth/discord" &&
    /^\d+$/.test(clientID) &&
    params.get("response_type") === "code" &&
    !params.has("permissions") &&
    (scope === "identify guilds" || scope === "guilds identify")
  ) {
    return { callback, provider: "discord", returnToOpener: true }
  }
  return null
}

function isConnectorAuthorizationNavigationURL(
  value: string,
  desktopAppOrigin: string,
  provider: ConnectorAuthorizationProvider
): boolean {
  const url = parseURL(value)
  if (
    !url ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password
  ) {
    return false
  }

  if (provider === "slack")
    return (
      hostMatchesDomain(url.hostname, "slack.com") &&
      /^\/(?:oauth\/?$|sign_?in(?:\/|$))/.test(url.pathname)
    )

  if (url.origin !== DISCORD_ORIGIN || url.pathname !== "/login") return false
  const [target, duplicateTarget] = url.searchParams.getAll("redirect_to")
  if (!target || duplicateTarget !== undefined) return false
  const authorization = parseURL(
    target.startsWith("/") ? url.origin + target : target
  )
  return (
    !!authorization &&
    getConnectorAuthorizationCallback(authorization, desktopAppOrigin)
      ?.provider === "discord"
  )
}

function getPermissionOrigin({
  requestingOrigin,
  requestingUrl,
  securityOrigin,
  webContentsUrl,
}: {
  requestingOrigin?: string
  requestingUrl?: string
  securityOrigin?: string
  webContentsUrl?: string
}): string | undefined {
  return securityOrigin ?? requestingOrigin ?? requestingUrl ?? webContentsUrl
}

function isTrustedDesktopPermissionSource({
  desktopAppOrigin,
  isMainFrame,
  requestingOrigin,
  requestingUrl,
  securityOrigin,
  webContentsUrl,
}: DesktopPermissionPolicyBase & {
  requestingOrigin?: string
}): boolean {
  if (isMainFrame !== true) return false

  const origin = getPermissionOrigin({
    requestingOrigin,
    requestingUrl,
    securityOrigin,
    webContentsUrl,
  })

  return origin ? isTrustedAppURL(origin, desktopAppOrigin) : false
}

export function shouldGrantDesktopPermissionRequest({
  desktopAppOrigin,
  isMainFrame,
  mediaTypes,
  permission,
  requestingUrl,
  securityOrigin,
  webContentsUrl,
}: DesktopPermissionRequestPolicyOptions): boolean {
  if (permission === "media") {
    if (!mediaTypes || mediaTypes.length === 0) return false
    if (mediaTypes.some((mediaType) => mediaType !== "audio")) return false

    return isTrustedDesktopPermissionSource({
      desktopAppOrigin,
      isMainFrame,
      permission,
      requestingUrl,
      securityOrigin,
      webContentsUrl,
    })
  }

  if (!CLIPBOARD_WRITE_PERMISSIONS.has(permission)) return false

  return isTrustedDesktopPermissionSource({
    desktopAppOrigin,
    isMainFrame,
    permission,
    requestingUrl,
    securityOrigin,
    webContentsUrl,
  })
}

export function shouldGrantDesktopPermissionCheck({
  desktopAppOrigin,
  isMainFrame,
  mediaType,
  permission,
  requestingOrigin,
  requestingUrl,
  securityOrigin,
  webContentsUrl,
}: DesktopPermissionCheckPolicyOptions): boolean {
  if (permission === "media") {
    if (mediaType !== "audio") return false

    return isTrustedDesktopPermissionSource({
      desktopAppOrigin,
      isMainFrame,
      permission,
      requestingOrigin,
      requestingUrl,
      securityOrigin,
      webContentsUrl,
    })
  }

  if (!CLIPBOARD_WRITE_PERMISSIONS.has(permission)) return false

  return isTrustedDesktopPermissionSource({
    desktopAppOrigin,
    isMainFrame,
    permission,
    requestingOrigin,
    requestingUrl,
    securityOrigin,
    webContentsUrl,
  })
}

export function isAuthPopupURL(
  value: string,
  desktopAppOrigin: string
): boolean {
  const url = parseURL(value)
  if (!url || url.protocol !== "https:") return false

  if (isFirebaseAuthWidgetURL(url, desktopAppOrigin)) {
    return true
  }

  const pathPrefixes = AUTH_POPUP_START_PATH_PREFIXES.get(url.hostname)
  if (pathPrefixes) {
    return pathPrefixes.some((pathPrefix) =>
      url.pathname.startsWith(pathPrefix)
    )
  }

  return getConnectorAuthorizationCallback(url, desktopAppOrigin) !== null
}

export function isAuthPopupNavigationURL(
  value: string,
  desktopAppOrigin: string
): boolean {
  if (isAuthPopupURL(value, desktopAppOrigin)) return true

  const url = parseURL(value)
  if (!url || url.protocol !== "https:") return false

  return AUTH_POPUP_NAVIGATION_HOSTS.has(url.hostname)
}

export function isAllowedExternalURL(value: string): boolean {
  if (/[\u0000-\u001f\u007f]/.test(value)) return false
  const url = parseURL(value)
  if (!url) return false
  if (url.protocol === "discord:")
    return /^discord:\/\/-\/channels\/(?:@me|\d{5,25})\/\d{5,25}(?:\/threads\/\d{5,25})?$/.test(url.href)
  if (url.protocol !== "https:") return false
  if (url.hostname === "discord.com")
    return /^\/channels\/(?:@me|\d{5,25})\/\d{5,25}(?:\/threads\/\d{5,25})?$/.test(url.pathname) && !url.search && !url.hash && !url.username && !url.password && !url.port

  return EXTERNAL_LINK_DOMAINS.some((domain) =>
    hostMatchesDomain(url.hostname, domain)
  )
}

export function classifyNavigationURL(
  value: string,
  desktopAppOrigin: string,
  {
    allowAuthNavigation = false,
    allowConnectorAuthorizationNavigation,
  }: NavigationPolicyOptions = {}
): NavigationPolicyDecision {
  if (isTrustedAppURL(value, desktopAppOrigin)) {
    return "allow-in-app"
  }

  if (
    (allowAuthNavigation &&
      isAuthPopupNavigationURL(value, desktopAppOrigin)) ||
    (allowConnectorAuthorizationNavigation &&
      isConnectorAuthorizationNavigationURL(
        value,
        desktopAppOrigin,
        allowConnectorAuthorizationNavigation
      ))
  ) {
    return "allow-in-app"
  }

  if (isAllowedExternalURL(value)) {
    return "open-external"
  }

  return "block"
}

export function classifyWindowOpenURL(
  value: string,
  desktopAppOrigin: string
): WindowOpenPolicyDecision {
  if (isAuthPopupURL(value, desktopAppOrigin)) {
    return "allow-auth-popup"
  }

  if (isAllowedExternalURL(value)) {
    return "open-external"
  }

  return "block"
}

export function createSecureWebPreferences({
  devTools,
  preload,
}: SecureWebPreferencesOptions) {
  const preferences = {
    contextIsolation: true,
    devTools,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
  } as const

  if (!preload) return preferences

  return {
    ...preferences,
    preload,
  }
}

export function getDesktopContentSecurityPolicy(): string {
  return DESKTOP_CONTENT_SECURITY_POLICY
}

export function shouldInjectDesktopContentSecurityPolicy(
  value: string,
  desktopAppOrigin: string
): boolean {
  const url = parseURL(value)
  if (!url) return false
  if (isFirebaseAuthWidgetURL(url, desktopAppOrigin)) return false

  return isAllowedDesktopAppURL(url) || url.origin === desktopAppOrigin
}

export function withDesktopContentSecurityPolicy(
  responseHeaders: ResponseHeaders | undefined,
  requestURL: string,
  desktopAppOrigin: string
): ResponseHeaders | undefined {
  if (
    !responseHeaders ||
    !shouldInjectDesktopContentSecurityPolicy(requestURL, desktopAppOrigin)
  ) {
    return responseHeaders
  }

  const existingHeaderName = Object.keys(responseHeaders).find(
    (headerName) => headerName.toLowerCase() === "content-security-policy"
  )

  if (existingHeaderName) {
    return responseHeaders
  }

  return {
    ...responseHeaders,
    "Content-Security-Policy": [DESKTOP_CONTENT_SECURITY_POLICY],
  }
}
