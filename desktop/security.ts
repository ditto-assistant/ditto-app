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
  | "allow-connection-popup"
  | "block"
  | "open-external"

interface NavigationPolicyOptions {
  allowAuthNavigation?: boolean
  allowConnectionNavigation?: boolean
  allowGoogleMessagesSignIn?: boolean
}

interface WindowOpenPolicyOptions {
  /**
   * The window calling `window.open` is Ditto's own app window (not a popup,
   * not a third-party page) and is currently on the desktop app's origin.
   */
  openerIsDesktopApp?: boolean
  /**
   * The page asked for a popup window (`window.open` with window features,
   * Electron disposition `new-window`) rather than a new tab. Plain links
   * (`_blank`, `noopener`) are tabs and keep opening in the system browser.
   */
  popupWindow?: boolean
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

export const DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS = [
  "https://accounts.google.com",
  "https://github.com",
  "https://appleid.apple.com",
  "https://api.twitter.com",
  "https://api.x.com",
  "https://twitter.com",
  "https://x.com",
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

/**
 * Clipboard reads are never granted silently. A trusted main-frame Ditto
 * request is routed to the user consent prompt (see clipboardReadConsent.ts);
 * everything else is denied.
 */
export function isDesktopClipboardReadConsentRequest(
  options: DesktopPermissionCheckPolicyOptions
): boolean {
  if (options.permission !== "clipboard-read") return false
  return isTrustedDesktopPermissionSource(options)
}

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

  return false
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

function isHomeLinkDestination(url: URL): boolean {
  if (url.port || url.username || url.password) return false

  switch (url.hostname) {
    case "linear.app":
      return /^\/[A-Za-z0-9-]+\/issue\/[A-Za-z][A-Za-z0-9]{0,9}-\d{1,7}(?:\/[^/]+)?\/?$/.test(
        url.pathname
      )
    case "www.figma.com":
      return /^\/(?:file|design|board|proto|slides|deck)\/[A-Za-z0-9]+(?:\/[^/]+)?\/?$/.test(
        url.pathname
      )
    case "www.youtube.com":
      return url.pathname === "/watch"
        ? /^[A-Za-z0-9_-]{11}$/.test(url.searchParams.get("v") ?? "")
        : /^\/shorts\/[A-Za-z0-9_-]{11}\/?$/.test(url.pathname)
    default:
      if (/^[a-z0-9][a-z0-9-]*\.slack\.com$/.test(url.hostname)) {
        return /^\/archives\/[A-Z][A-Z0-9]+\/p\d{16}\/?$/.test(url.pathname)
      }
      return (
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.atlassian\.net$/.test(
          url.hostname
        ) && /^\/browse\/[A-Z][A-Z0-9_]{1,15}-\d{1,7}\/?$/.test(url.pathname)
      )
  }
}

export function isAllowedExternalURL(value: string): boolean {
  if (/[\u0000-\u001f\u007f]/.test(value)) return false
  const url = parseURL(value)
  if (!url) return false
  if (url.protocol === "discord:")
    return /^discord:\/\/-\/channels\/(?:@me|\d{5,25})\/\d{5,25}(?:\/threads\/\d{5,25})?$/.test(
      url.href
    )
  if (url.protocol !== "https:") return false
  if (url.hostname === "discord.com")
    return (
      /^\/channels\/(?:@me|\d{5,25})\/\d{5,25}(?:\/threads\/\d{5,25})?$/.test(
        url.pathname
      ) &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password &&
      !url.port
    )

  if (isHomeLinkDestination(url)) return true

  return EXTERNAL_LINK_DOMAINS.some((domain) =>
    hostMatchesDomain(url.hostname, domain)
  )
}

const GOOGLE_MESSAGES_SIGN_IN_HOSTS = new Set([
  "accounts.google.com",
  "accounts.google.co.uk",
  "accounts.google.ca",
  "accounts.google.de",
  "accounts.google.fr",
  "accounts.google.es",
  "accounts.google.it",
  "accounts.google.nl",
  "accounts.google.com.au",
  "accounts.google.co.jp",
  "accounts.google.co.in",
  "accounts.google.com.br",
  "accounts.google.com.mx",
  "accounts.google.co.kr",
  "accounts.google.pl",
  "accounts.google.se",
  "accounts.google.ch",
  "accounts.google.at",
  "accounts.google.be",
  "accounts.google.ie",
  "accounts.google.co.nz",
  "accounts.google.com.sg",
  "accounts.google.com.hk",
  "accounts.google.com.tw",
  "messages.google.com",
  "myaccount.google.com",
  "gds.google.com",
  "consent.google.com",
  "accounts.youtube.com",
  "ogs.google.com",
])

export function isGoogleMessagesSignInNavigationURL(value: string): boolean {
  const url = parseURL(value)
  if (!url || url.protocol !== "https:") return false
  if (url.username || url.password) return false
  return GOOGLE_MESSAGES_SIGN_IN_HOSTS.has(url.hostname)
}

/**
 * A blank `window.open`: the connect flows (Composio apps such as Jira,
 * connector OAuth, MCP sign-in) open an empty window inside the person's click,
 * because popup blockers allow nothing later, and point it at the provider once
 * the backend has minted a link. Electron reports that open as `about:blank`.
 */
const LOOPBACK_AUTH_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"])

export function isBlankPopupURL(value: string): boolean {
  return value === "" || value === "about:blank"
}

/**
 * Where a connection popup may go. The provider's sign-in page is whatever
 * the backend minted (Composio, Atlassian, Microsoft, an MCP server), so no
 * host list can name it: any credential-free HTTPS page is allowed, and the
 * flow ends back on Ditto's own callback. The popup gets no preload, so a
 * provider page has no desktop bridge.
 */
export function isConnectionPopupNavigationURL(
  value: string,
  desktopAppOrigin: string
): boolean {
  if (isTrustedAppURL(value, desktopAppOrigin)) return true
  if (/[\u0000-\u001f\u007f]/.test(value)) return false
  const url = parseURL(value)
  if (!url || url.username || url.password) return false
  if (url.protocol === "https:") return true
  // A local MCP server signs in over plain HTTP on this machine; the web app's
  // safeAuthorizationURL allows exactly these hosts too.
  return url.protocol === "http:" && LOOPBACK_AUTH_HOSTS.has(url.hostname)
}

export function classifyNavigationURL(
  value: string,
  desktopAppOrigin: string,
  {
    allowAuthNavigation = false,
    allowConnectionNavigation = false,
    allowGoogleMessagesSignIn = false,
  }: NavigationPolicyOptions = {}
): NavigationPolicyDecision {
  if (allowGoogleMessagesSignIn) {
    return isGoogleMessagesSignInNavigationURL(value) ? "allow-in-app" : "block"
  }

  if (allowConnectionNavigation) {
    return isConnectionPopupNavigationURL(value, desktopAppOrigin)
      ? "allow-in-app"
      : "block"
  }

  if (isTrustedAppURL(value, desktopAppOrigin)) {
    return "allow-in-app"
  }

  if (
    allowAuthNavigation &&
    isAuthPopupNavigationURL(value, desktopAppOrigin)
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
  desktopAppOrigin: string,
  {
    openerIsDesktopApp = false,
    popupWindow = false,
  }: WindowOpenPolicyOptions = {}
): WindowOpenPolicyDecision {
  // FB-13: denying this left every connect button on "Allow pop-ups" — the
  // web app's window.open returned null before a link was even requested.
  if (isBlankPopupURL(value)) {
    return openerIsDesktopApp ? "allow-connection-popup" : "block"
  }

  if (isAuthPopupURL(value, desktopAppOrigin)) {
    return "allow-auth-popup"
  }

  // The Slack and Discord connects open the provider's authorize page
  // directly as a sized popup and wait for it, as a browser would let them.
  if (
    openerIsDesktopApp &&
    popupWindow &&
    isConnectionPopupNavigationURL(value, desktopAppOrigin)
  ) {
    return "allow-connection-popup"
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
