import {
  BUNDLED_APP_URL,
  getDesktopURLOrigin,
  isBundledAppURL,
} from "./bundledRenderer"

const DEVELOPMENT_APP_URL = "http://localhost:3000"

const AUTH_CALLBACK_HOSTS = new Set([
  "assistant.heyditto.ai",
  "app.heyditto.ai",
  "staging-app.heyditto.ai",
  "ditto-app-dev.firebaseapp.com",
  "ditto-app-dev.web.app",
  "heyditto.ai",
])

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

/**
 * Web protocols a link may use to leave the app for the system browser. Chat
 * messages carry links to arbitrary sites, so the host is not checked: any
 * credential-free web page opens in the browser, like Slack or Discord desktop.
 * Everything else (file:, javascript:, custom schemes that would launch a
 * local program) stays blocked; discord: links have their own narrow rule.
 */
const EXTERNAL_WEB_PROTOCOLS = new Set(["https:", "http:"])

/**
 * A bare mailto: address opens the person's mail app. No query and no percent
 * escapes: a chat link must not prefill hidden cc/bcc recipients or headers.
 */
const MAILTO_PATTERN = /^mailto:[^\s@/?#%]+@[^\s@/?#%]+$/i

/**
 * Hosts on this machine. A chat link to one would have the browser send a
 * request to a local service (a dev server, a wallet RPC), so it never leaves
 * the app. `hostname` is WHATWG-normalized, so short, hex and decimal IPv4
 * forms arrive dotted. Raw IPv6 literals are refused as a class: loopback has
 * too many spellings (mapped, compatible, zone ids) and chat links to real
 * sites use names.
 */
const THIS_MACHINE_NAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "localhost6",
  "localhost6.localdomain6",
  "ip6-localhost",
  "ip6-loopback",
])

function isThisMachineHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "")
  return (
    THIS_MACHINE_NAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.startsWith("[") ||
    host === "0.0.0.0" ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  )
}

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
  allowXSignIn?: boolean
  allowDiscordCaptcha?: boolean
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
  /**
   * Permits an explicit local loopback URL override (`http://localhost:*` /
   * `http://127.0.0.1:*` / `http://[::1]:*`) in packaged smoke/QA runs. Normal
   * packaged launches always load the bundled renderer at `ditto-desktop://app/`.
   */
  allowLoopbackOverride?: boolean
  buildOverride?: string
  isPackaged: boolean
  releaseChannel?: string
  runtimeOverride?: string
}

interface AllowedDesktopAppURLOptions {
  allowLoopbackOverride?: boolean
  isPackaged?: boolean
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

/**
 * Slack and Discord sign in inside connection popups that share the app's
 * session, so sign-out clears them too: the next Ditto account on this computer
 * must not find the last person still signed in there. Kept apart from the list
 * above, which also decides who may ask for a passkey.
 */
export const DESKTOP_CONNECTOR_SESSION_ORIGINS = [
  "https://discord.com",
  "https://slack.com",
] as const

const DESKTOP_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  // 'wasm-unsafe-eval' lets onnxruntime-web compile its WebAssembly (Live mode
  // VAD, the "Hey Ditto" wake word). It permits WebAssembly only, not eval().
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://apis.google.com https://www.gstatic.com",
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
  allowLoopbackOverride = false,
  buildOverride,
  isPackaged,
  runtimeOverride,
}: DesktopAppURLOptions): URL {
  const fallback = new URL(isPackaged ? BUNDLED_APP_URL : DEVELOPMENT_APP_URL)

  for (const value of [runtimeOverride, buildOverride]) {
    if (!value) continue

    const url = parseURL(value)
    if (
      url &&
      isAllowedDesktopAppURL(url, {
        allowLoopbackOverride,
        isPackaged,
      })
    ) {
      return url
    }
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

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  )
}

export function isAllowedDesktopAppURL(
  url: URL,
  {
    allowLoopbackOverride = false,
    isPackaged = true,
  }: AllowedDesktopAppURLOptions = {}
): boolean {
  if (isBundledAppURL(url)) {
    return true
  }

  if (
    url.protocol === "http:" &&
    isLoopbackHost(url.hostname) &&
    !url.username &&
    !url.password
  ) {
    return !isPackaged || allowLoopbackOverride
  }

  return false
}

export function isTrustedAppURL(
  value: string,
  desktopAppOrigin: string
): boolean {
  if (!desktopAppOrigin || desktopAppOrigin === "null") return false
  const url = parseURL(value)
  if (!url) return false
  const origin = getDesktopURLOrigin(url)
  if (origin === "null") return false

  return origin === desktopAppOrigin
}

function isFirebaseAuthWidgetURL(url: URL, desktopAppOrigin: string): boolean {
  return (
    (getDesktopURLOrigin(url) === desktopAppOrigin ||
      AUTH_CALLBACK_HOSTS.has(url.hostname)) &&
    AUTH_CALLBACK_PATH_PREFIXES.some((pathPrefix) =>
      url.pathname.startsWith(pathPrefix)
    )
  )
}

// Permissions the bundled app's own main frame may use without a prompt.
// "fullscreen" backs element.requestFullscreen(), including the fullscreen
// button in native <video controls>; denying it makes that button a no-op.
const TRUSTED_APP_PERMISSIONS: ReadonlySet<string> = new Set([
  "fullscreen",
  "notifications",
])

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

  if (TRUSTED_APP_PERMISSIONS.has(permission)) {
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

  if (TRUSTED_APP_PERMISSIONS.has(permission)) {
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

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export function isAllowedExternalURL(value: string): boolean {
  if (hasControlChar(value)) return false
  const url = parseURL(value)
  if (!url) return false
  if (url.protocol === "discord:")
    return /^discord:\/\/(?:discord\.com|-)\/channels\/(?:@me|\d{5,25})\/\d{5,25}(?:\/threads\/\d{5,25})?(?:\/\d{5,25})?$/.test(
      url.href
    )
  if (url.protocol === "slack:")
    return /^slack:\/\/channel\?team=[TE][A-Z0-9]{4,32}&id=[CG][A-Z0-9]{4,32}$/.test(
      url.href
    )
  if (url.protocol === "tg:")
    return /^tg:\/\/(?:privatepost\?channel=\d{1,20}&post=\d{1,20}|user\?id=\d{1,20}|resolve\?domain=[A-Za-z][A-Za-z0-9_]{3,31}(?:&post=\d{1,20})?)$/.test(
      url.href
    )
  if (url.protocol === "whatsapp:")
    return /^whatsapp:\/\/send\?phone=\d{7,15}$/.test(url.href)
  // Strictly view-only X status deep link (never allow compose/write intents
  // like twitter://post?message=...).
  if (url.protocol === "twitter:")
    return /^twitter:\/\/status\?id=\d{1,25}$/.test(url.href)
  if (url.protocol === "mailto:") return MAILTO_PATTERN.test(value)
  if (!EXTERNAL_WEB_PROTOCOLS.has(url.protocol)) return false
  // user:pass@host links are a phishing shape ("https://bank.com@evil.example").
  return (
    Boolean(url.hostname) &&
    !url.username &&
    !url.password &&
    !isThisMachineHost(url.hostname)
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

/**
 * Google signs a person in on their own country's domain too: it redirects
 * through `accounts.google.<domain>` to set cookies there. From
 * https://www.google.com/supported_domains. Used for redirects alone.
 */
const GOOGLE_COUNTRY_ACCOUNT_HOSTS = new Set(
  (
    "ad ae com.af com.ag al am co.ao com.ar as at com.au az ba com.bd be bf " +
    "bg com.bh bi bj com.bn com.bo com.br bs bt co.bw by com.bz ca cat cd cf " +
    "cg ch ci co.ck cl cm cn com.co co.cr com.cu cv com.cy cz de dj dk dm " +
    "com.do dz com.ec ee com.eg es com.et fi com.fj fm fr ga ge gg com.gh " +
    "com.gi gl gm gr com.gt gy com.hk hn hr ht hu co.id ie co.il im co.in iq " +
    "is it je com.jm jo co.jp co.ke com.kh ki kg co.kr com.kw kz la com.lb li " +
    "lk co.ls lt lu lv com.ly co.ma md me mg mk ml com.mm mn com.mt mu mv mw " +
    "com.mx com.my co.mz com.na com.ng com.ni ne nl no com.np nr nu co.nz " +
    "com.om com.pa com.pe com.pg com.ph com.pk pl pn com.pr ps pt com.py " +
    "com.qa ro rs ru rw com.sa com.sb sc se com.sg sh si sk com.sl sn so sm " +
    "sr st com.sv td tg co.th com.tj tl tm tn to com.tr tt com.tw co.tz " +
    "com.ua co.ug co.uk com.uy co.uz com.vc co.ve co.vi com.vn vu ws co.za " +
    "co.zm co.zw"
  )
    .split(" ")
    .map((domain) => "accounts.google." + domain)
)

export const GOOGLE_PASSKEY_ORIGINS = Object.freeze(
  Array.from(GOOGLE_MESSAGES_SIGN_IN_HOSTS)
    .filter((host) => host.startsWith("accounts.google."))
    .map((host) => "https://" + host)
)

export function isGoogleMessagesSignInNavigationURL(value: string): boolean {
  const url = parseURL(value)
  if (!url || url.protocol !== "https:") return false
  if (url.username || url.password) return false
  return GOOGLE_MESSAGES_SIGN_IN_HOSTS.has(url.hostname)
}

const X_SIGN_IN_EXACT_HOSTS = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "api.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
  "api.twitter.com",
  ...Array.from(GOOGLE_MESSAGES_SIGN_IN_HOSTS).filter((host) =>
    host.startsWith("accounts.google.")
  ),
  "appleid.apple.com",
  "challenges.cloudflare.com",
])

export function isXSignInNavigationURL(value: string): boolean {
  const url = parseURL(value)
  if (!url || url.protocol !== "https:") return false
  if (url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  return (
    X_SIGN_IN_EXACT_HOSTS.has(host) ||
    host.endsWith(".x.com") ||
    host.endsWith(".twitter.com") ||
    host.endsWith(".arkoselabs.com") ||
    host.endsWith(".funcaptcha.com")
  )
}

export function isXSignInPopupURL(value: string): boolean {
  return isBlankPopupURL(value) || isXSignInNavigationURL(value)
}

export function isDiscordCaptchaNavigationURL(value: string): boolean {
  const url = parseURL(value)
  if (!url || url.protocol !== "https:") return false
  if (url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  if (host === "discord.com") {
    return (
      url.pathname === "/__ditto_captcha__" ||
      url.pathname === "/__ditto_captcha_done__"
    )
  }
  return (
    host === "hcaptcha.com" ||
    host.endsWith(".hcaptcha.com") ||
    host === "challenges.cloudflare.com"
  )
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
  if (hasControlChar(value)) return false
  const url = parseURL(value)
  if (!url || url.username || url.password) return false
  if (url.protocol === "https:") return true
  // A local MCP server signs in over plain HTTP on this machine; the web app's
  // safeAuthorizationURL allows exactly these hosts too.
  return url.protocol === "http:" && LOOPBACK_AUTH_HOSTS.has(url.hostname)
}

export type DesktopMediaKind = "image" | "audio" | "video"

/** Media the right-click menu may save: https, the app's own origin, or inline
 * data whose declared type matches what was clicked. */
export function isAllowedDesktopMediaDownloadURL(
  value: string,
  desktopAppOrigin: string,
  kind: DesktopMediaKind
): boolean {
  const dataKind = /^data:(image|audio|video)\/[a-z0-9.+-]+[;,]/i.exec(
    value
  )?.[1]
  if (dataKind?.toLowerCase() === kind) return true

  const url = parseURL(value)
  if (!url || url.username || url.password) return false
  // Never a server on this machine, as for external links. The app's own
  // development origin is allowed below.
  if (url.protocol === "https:" && !isThisMachineHost(url.hostname)) return true

  // A blob URL carries its owner's address after the scheme. Read it from
  // there: `origin` is "null" for the packaged app's own scheme.
  const owner = url.protocol === "blob:" ? parseURL(url.pathname) : url
  const origin = owner && getDesktopURLOrigin(owner)
  return origin !== null && origin !== "null" && origin === desktopAppOrigin
}

export function classifyNavigationURL(
  value: string,
  desktopAppOrigin: string,
  {
    allowAuthNavigation = false,
    allowConnectionNavigation = false,
    allowGoogleMessagesSignIn = false,
    allowXSignIn = false,
    allowDiscordCaptcha = false,
  }: NavigationPolicyOptions = {}
): NavigationPolicyDecision {
  if (allowDiscordCaptcha) {
    return isDiscordCaptchaNavigationURL(value) ? "allow-in-app" : "block"
  }

  if (allowGoogleMessagesSignIn) {
    return isGoogleMessagesSignInNavigationURL(value) ? "allow-in-app" : "block"
  }

  if (allowXSignIn) {
    return isXSignInNavigationURL(value) ? "allow-in-app" : "block"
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

/** Which of Ditto's own windows a page belongs to. None for browser tabs. */
export interface RedirectPolicyOptions extends NavigationPolicyOptions {
  isDesktopApp?: boolean
}

/**
 * Whether a page may follow a server redirect. Electron reports those as
 * `will-redirect` and not as `will-navigate`, so the address lists have to hold
 * here too. A redirect never opens another browser: nobody clicked it.
 *
 * Pages outside Ditto's own windows, such as Ditto Browser tabs, may go to any
 * web page. So may a frame, which the page's own policy limits.
 */
export function isAllowedRedirectURL(
  value: string,
  desktopAppOrigin: string,
  isMainFrame: boolean,
  { isDesktopApp = false, ...windowKind }: RedirectPolicyOptions = {}
): boolean {
  const url = parseURL(value)
  if (!url || hasControlChar(value)) return false
  const ownWindow = isDesktopApp || Object.values(windowKind).some(Boolean)
  if (!isMainFrame || !ownWindow)
    return url.protocol === "https:" || url.protocol === "http:"
  if (
    classifyNavigationURL(value, desktopAppOrigin, windowKind) ===
    "allow-in-app"
  )
    return true
  const signsInWithGoogle =
    windowKind.allowAuthNavigation ||
    windowKind.allowGoogleMessagesSignIn ||
    windowKind.allowXSignIn
  return (
    !!signsInWithGoogle &&
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    (GOOGLE_COUNTRY_ACCOUNT_HOSTS.has(url.hostname) ||
      GOOGLE_MESSAGES_SIGN_IN_HOSTS.has(url.hostname))
  )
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

  return isTrustedAppURL(value, desktopAppOrigin)
}

function hasDocumentFetchPolicy(headerValue: string | string[]): boolean {
  const values = Array.isArray(headerValue) ? headerValue : [headerValue]
  return values.some((value) =>
    value
      .split(",")
      .some((policy) =>
        policy
          .split(";")
          .some((directive) =>
            /^(?:default-src|script-src)(?:\s|$)/i.test(directive.trim())
          )
      )
  )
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
    const existingValue = responseHeaders[existingHeaderName]
    if (hasDocumentFetchPolicy(existingValue)) {
      return responseHeaders
    }
    const existingValues = Array.isArray(existingValue)
      ? existingValue
      : [existingValue]
    return {
      ...responseHeaders,
      [existingHeaderName]: [
        ...existingValues,
        DESKTOP_CONTENT_SECURITY_POLICY,
      ],
    }
  }

  return {
    ...responseHeaders,
    "Content-Security-Policy": [DESKTOP_CONTENT_SECURITY_POLICY],
  }
}
