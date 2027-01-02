import { randomBytes, timingSafeEqual } from "node:crypto"
import { z } from "zod"
import type { ConsentRequest } from "@/api/appGrants"
import type { ChatAgent } from "@/api/chatAgents"
import type { FeaturesResponse } from "@/api/features"
import type { ConsentContext, ConsentProfile } from "@/api/oauth"
import type {
  AuthDeviceContext,
  AuthDevicePage,
  AuthDevicePermission,
  AuthLoginContext,
  AuthPageData,
  AuthPublicError,
  AuthSession,
} from "./contracts"

const PREVIEW_API = /^(pr|be|br)-([1-9][0-9]*)-api\.heyditto\.ai$/
const STAGING_API = /^staging-api(?:-([1-9][0-9]*))?\.heyditto\.ai$/
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"])
const accountSchema = z.object({
  userID: z.string(),
  email: z.string(),
  displayName: z.string().optional(),
  photoURL: z.string().optional(),
  emailVerified: z.boolean(),
  canAccess: z.boolean().optional(),
  active: z.boolean(),
})
const sessionSchema = z.object({
  userID: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  canAccess: z.boolean().optional(),
  accounts: z.array(accountSchema),
})

export interface AuthServerConfig {
  publicOrigin: string
  apiOrigin: string
  cookieName: string
  csrfCookieName: string
  appURL: string
  secure: boolean
}

function cleanOrigin(value: string): URL {
  const url = new URL(value)
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== "/" && url.pathname !== "")
  )
    throw new Error("Auth origins must be origins without paths or credentials")
  return url
}

/** One trusted API per deployment. Link query parameters never select a backend. */
export function authServerConfig(request: Request): AuthServerConfig {
  const incoming = new URL(request.url)
  const local = LOOPBACK.has(incoming.hostname)
  const publicURL = cleanOrigin(
    process.env.AUTH_PUBLIC_ORIGIN || (local ? incoming.origin : "")
  )
  if (publicURL.origin !== incoming.origin)
    throw new Error("Request origin does not match AUTH_PUBLIC_ORIGIN")
  const api = cleanOrigin(
    process.env.AUTH_API_BASE_URL ||
      (local ? "http://127.0.0.1:3400" : "https://api.heyditto.ai")
  )
  if (
    api.protocol !== "https:" &&
    !(api.protocol === "http:" && LOOPBACK.has(api.hostname) && local)
  )
    throw new Error("Auth backend must use HTTPS or local loopback")
  let cookieName = ""
  const preview = PREVIEW_API.exec(api.hostname)
  const staging = STAGING_API.exec(api.hostname)
  if ((preview || staging) && api.port)
    throw new Error("Auth lane API origins cannot use a custom port")
  if (preview) {
    const expected = `${preview[1]}-${preview[2]}-auth.heyditto.ai`
    if (
      local ||
      publicURL.protocol !== "https:" ||
      publicURL.hostname !== expected ||
      publicURL.port
    )
      throw new Error("Auth preview must use its own lane API")
    cookieName = `__Host-session_${preview[1]}_${preview[2]}`
  } else if (staging) {
    const lane = staging[1] || "1"
    const expected = `staging-auth${staging[1] ? `-${lane}` : ""}.heyditto.ai`
    if (
      local ||
      publicURL.protocol !== "https:" ||
      publicURL.hostname !== expected ||
      publicURL.port
    )
      throw new Error("Staging auth must use its own lane API")
    cookieName = `__Host-session_staging_${lane}`
  } else if (api.origin === "https://api.heyditto.ai") {
    if (publicURL.origin !== "https://auth.heyditto.ai")
      throw new Error(
        "Production sessions are restricted to the production auth origin"
      )
    if (process.env.AUTH_INGRESS_POLICY_READY !== "true")
      throw new Error(
        "Production auth ingress policy must be verified before activation"
      )
    cookieName = "__session"
  } else if (local && LOOPBACK.has(api.hostname)) {
    cookieName = "__session"
  } else {
    throw new Error("Unsupported auth/backend origin pair")
  }
  const secure = publicURL.protocol === "https:"
  return {
    publicOrigin: publicURL.origin,
    apiOrigin: api.origin,
    cookieName,
    csrfCookieName: secure ? "__Host-ditto_auth_csrf" : "ditto_auth_csrf",
    appURL:
      cookieName === "__session" && !local
        ? "https://app.heyditto.ai/"
        : preview
          ? `https://${preview[1]}-${preview[2]}-app.heyditto.ai/`
          : staging
            ? "https://staging-app.heyditto.ai/"
            : "http://localhost:5173/",
    secure,
  }
}

function cookies(value: string): Map<string, string> {
  const result = new Map<string, string>()
  for (const part of value.split(";")) {
    const split = part.indexOf("=")
    if (split < 1) continue
    const name = part.slice(0, split).trim()
    const data = part.slice(split + 1).trim()
    if (!result.has(name)) result.set(name, data)
  }
  return result
}

export function isSessionCookie(
  name: string,
  config: AuthServerConfig
): boolean {
  return (
    name === config.cookieName ||
    (name.startsWith(`${config.cookieName}_a_`) &&
      /^[0-9a-f]{16}$/.test(name.slice(config.cookieName.length + 3)))
  )
}

export interface AuthRequestContext {
  request: Request
  config: AuthServerConfig
  jar: Map<string, string>
  setCookies: string[]
  csrfToken: string
}

export function authRequestContext(request: Request): AuthRequestContext {
  const config = authServerConfig(request)
  const incoming = cookies(request.headers.get("Cookie") || "")
  const existing = incoming.get(config.csrfCookieName)
  const csrfToken =
    existing && /^[0-9a-f]{64}$/.test(existing)
      ? existing
      : randomBytes(32).toString("hex")
  const setCookies: string[] = []
  if (existing !== csrfToken)
    setCookies.push(
      `${config.csrfCookieName}=${csrfToken}; Path=/; HttpOnly; SameSite=Lax${config.secure ? "; Secure" : ""}`
    )
  return {
    request,
    config,
    csrfToken,
    setCookies,
    jar: new Map(
      [...incoming].filter(([name]) => isSessionCookie(name, config))
    ),
  }
}

export function cloneAuthContext(
  context: AuthRequestContext
): AuthRequestContext {
  return { ...context, jar: new Map(context.jar), setCookies: [] }
}

function applySetCookies(
  context: AuthRequestContext,
  values: string[],
  relay: boolean
) {
  for (const value of values) {
    const pair = value.split(";", 1)[0]
    const split = pair.indexOf("=")
    const name = pair.slice(0, split)
    const data = pair.slice(split + 1)
    if (split < 1 || !isSessionCookie(name, context.config)) continue
    // The Go service owns session attributes. Never relay a cookie for another domain.
    const domain = /;\s*domain=([^;]+)/i
      .exec(value)?.[1]
      .toLowerCase()
      .replace(/^\./, "")
    if (
      domain &&
      (context.config.cookieName !== "__session" || domain !== "heyditto.ai")
    )
      continue
    if (!data || /;\s*max-age=0(?:;|$)/i.test(value)) context.jar.delete(name)
    else context.jar.set(name, data)
    if (relay) context.setCookies.push(value)
  }
}

const API_ROUTES = [
  /^\/api\/v5\/auth\/session(?:\/(?:switch|handoff))?$/,
  /^\/api\/v2\/oauth\/consent-context$/,
  /^\/api\/v5\/consent-profile\/[^/]+$/,
  /^\/api\/v5\/chat-agents$/,
  /^\/api\/v5\/features$/,
  /^\/api\/v5\/consent-requests\/[^/]+(?:\/approve|\/decline)?$/,
  /^\/api\/v2\/oauth\/(?:authorize|deny)$/,
  /^\/api\/v2\/mcp\/device-verify$/,
  // The heyditto CLI device sign-in reads what the CLI asked for (DITTO-3976).
  /^\/api\/v2\/mcp\/device-code\/[^/]+$/,
  /^\/api\/v2\/users(?:\/[^/]+)?$/,
  // The Terms + AI processing step (DITTO-2792): read the current Terms and
  // what the account has agreed to, then record its agreement.
  /^\/api\/v2\/terms-of-service(?:\/accept)?$/,
  /^\/api\/v2\/users\/[^/]+\/tos-status$/,
  /^\/api\/v5\/user-acknowledgements$/,
  // Public company invite link metadata lookup for contextual sign-in copy.
  /^\/api\/v5\/company-invite-links\/[^/]+$/,
]

export interface AuthAPIResult<T> {
  status: number
  data: T | null
  referenceId?: string
  /**
   * A refusal's machine fields (go-kit errs `code` and `action`). Copy is
   * chosen from these, never from the backend's message, which is not read.
   */
  code?: string
  action?: string
}

const MACHINE_FIELD = /^[a-z0-9_]{1,64}$/

function machineField(raw: unknown, name: "code" | "action") {
  const value =
    raw && typeof raw === "object" && name in raw
      ? (raw as Record<string, unknown>)[name]
      : undefined
  return typeof value === "string" && MACHINE_FIELD.test(value)
    ? value
    : undefined
}

/** Internal allowlisted API calls only; this is deliberately not an HTTP proxy. */
export async function authAPI<T>(
  context: AuthRequestContext,
  path: string,
  options: {
    method?: string
    body?: unknown
    token?: string
    relayCookies?: boolean
  } = {}
): Promise<AuthAPIResult<T>> {
  const url = new URL(path, context.config.apiOrigin)
  if (
    !path.startsWith("/") ||
    url.origin !== context.config.apiOrigin ||
    !API_ROUTES.some((pattern) => pattern.test(url.pathname))
  )
    throw new Error("Unsupported auth API route")
  const headers = new Headers({
    Accept: "application/json",
    Origin: context.config.publicOrigin,
  })
  if (context.jar.size > 0)
    headers.set(
      "Cookie",
      [...context.jar].map(([name, value]) => `${name}=${value}`).join("; ")
    )
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`)
  if (options.body !== undefined)
    headers.set("Content-Type", "application/json")
  const response = await fetch(url, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([
      context.request.signal,
      AbortSignal.timeout(15_000),
    ]),
  })
  applySetCookies(
    context,
    response.headers.getSetCookie(),
    options.relayCookies !== false
  )
  const raw = (await response.json().catch(() => null)) as unknown
  const ref =
    response.headers.get("Request-Id") ||
    (raw &&
    typeof raw === "object" &&
    "ref" in raw &&
    typeof raw.ref === "string"
      ? raw.ref
      : undefined)
  return {
    status: response.status,
    data: response.ok ? (raw as T) : null,
    referenceId: ref && /^[A-Za-z0-9_-]{1,160}$/.test(ref) ? ref : undefined,
    ...(response.ok
      ? {}
      : {
          code: machineField(raw, "code"),
          action: machineField(raw, "action"),
        }),
  }
}

export async function readAuthSession(
  context: AuthRequestContext
): Promise<AuthSession | null> {
  const response = await authAPI<unknown>(context, "/api/v5/auth/session")
  // A blocked account's browser is signed out; signing in again says why.
  if (response.status === 401 || response.code === "account_blocked")
    return null
  const parsed = sessionSchema.safeParse(response.data)
  if (!parsed.success) throw new Error("Could not read browser session")
  return {
    ...parsed.data,
    canAccess: parsed.data.canAccess ?? parsed.data.emailVerified,
  }
}

export function parseDesktopSignInParams(
  params: URLSearchParams
): { port: number; state: string; pairingCode: string } | null {
  const port = Number(params.get("port"))
  const state = params.get("state") ?? ""
  const pairingCode = params.get("code") ?? ""
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(state)) return null
  if (!/^\d{6}$/.test(pairingCode)) return null
  return { port, state, pairingCode }
}

/** A device code as the CLI prints it (`ABCD-1234`), or null. */
export function normalizeDeviceUserCode(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 32) return null
  const cleaned = value.toUpperCase().replace(/[^A-Z0-9]/g, "")
  return cleaned.length === 8
    ? `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`
    : null
}

/**
 * Intents the auth site approves: the heyditto CLI's sign-in, with or without
 * provider-key access. Claude Code, Codex and MCP links stay in the app.
 */
const CLI_DEVICE_INTENTS = new Set(["", "login", "keys", "cli"])

export function isCLIDeviceIntent(intent: string | null | undefined): boolean {
  return CLI_DEVICE_INTENTS.has((intent ?? "").trim().toLowerCase())
}

/**
 * The same device link on the app, for the intents the app approves. An account
 * link keeps none of the query: the person has to type its code, and the link
 * must not say which computer or client asked.
 */
export function appDeviceURL(
  config: AuthServerConfig,
  search: string,
  intent: string | null
): string {
  const accountLink = intent?.trim().toLowerCase() === "mcp_link"
  return appReturnURL(
    config,
    "/device" + (accountLink ? "?intent=mcp_link" : search)
  )
}

const devicePermissionsSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(128),
      group: z.string().min(1).max(64).optional(),
      group_title: z.string().max(120).optional(),
      title: z.string().max(200),
      description: z.string().max(1000).default(""),
      risk: z.enum(["standard", "sensitive", "high"]).optional(),
    })
  )
  .max(128)
  .nullish()

function devicePermissions(
  entries: z.infer<typeof devicePermissionsSchema>
): AuthDevicePermission[] {
  return (entries ?? []).map((entry) => ({
    id: entry.id,
    ...(entry.group ? { group: entry.group } : {}),
    ...(entry.group_title ? { groupTitle: entry.group_title } : {}),
    title: entry.title,
    description: entry.description,
    ...(entry.risk ? { risk: entry.risk } : {}),
  }))
}

const deviceContextSchema = z.object({
  user_code: z.string(),
  status: z.enum(["pending", "approved", "denied", "expired"]),
  intent: z.string().default("login"),
  client: z.string().default(""),
  client_version: z.string().default(""),
  hostname: z.string().default(""),
  client_unverified: z.boolean().optional(),
  network_mismatch: z.boolean().optional(),
  permissions: devicePermissionsSchema,
  also_granted: devicePermissionsSchema,
})

/** Read what the CLI asked for. Only the fields this page shows are kept. */
export async function loadDevicePage(
  context: AuthRequestContext,
  params: URLSearchParams,
  session: AuthSession | null
): Promise<AuthDevicePage> {
  const userCode = normalizeDeviceUserCode(params.get("code"))
  if (!userCode) return { userCode: "", context: null, lookup: "invalid" }
  if (!session?.canAccess) return { userCode, context: null, lookup: "ok" }
  const result = await authAPI<unknown>(
    context,
    `/api/v2/mcp/device-code/${encodeURIComponent(userCode)}`
  ).catch((error: unknown) => {
    console.error("Reading the device code failed", { error })
    return { status: 503, data: null }
  })
  if (result.status === 404 || result.status === 410)
    return { userCode, context: null, lookup: "not_found" }
  const parsed = deviceContextSchema.safeParse(result.data)
  if (result.status >= 400 || !parsed.success)
    return { userCode, context: null, lookup: "unavailable" }
  const data = parsed.data
  const device: AuthDeviceContext = {
    userCode: data.user_code,
    status: data.status,
    intent: data.intent.trim().toLowerCase() || "login",
    client: data.client,
    clientVersion: data.client_version,
    hostname: data.hostname,
    clientUnverified: data.client_unverified === true,
    networkMismatch: data.network_mismatch === true,
    permissions: devicePermissions(data.permissions),
    alsoGranted: devicePermissions(data.also_granted),
  }
  return { userCode, context: device, lookup: "ok" }
}

/** Only local auth/consent routes can be a continuation; never an arbitrary URL. */
export function safeReturnTo(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 16_384 ||
    /[\r\n\\]/.test(value)
  )
    return "/"
  try {
    const url = new URL(value, "https://auth.invalid")
    if (url.origin !== "https://auth.invalid" || !value.startsWith("/"))
      return "/"
    if (
      url.pathname === "/oauth/consent" ||
      /^\/apps\/consent\/[A-Za-z0-9_-]+$/.test(url.pathname) ||
      (url.pathname === "/desktop-sign-in" &&
        parseDesktopSignInParams(url.searchParams) !== null) ||
      url.pathname === "/device"
    )
      return url.pathname + url.search
    return "/"
  } catch {
    return "/"
  }
}

/**
 * Validates a relative path on `context.config.appURL` for returning the user
 * to the Ditto app after signing in on `auth.heyditto.ai`.
 * Never accepts external origins, protocol-relative paths, or auth loops.
 */
export function safeAppReturn(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 4096 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\r\n\t\\]/.test(value)
  ) {
    return null
  }
  try {
    const url = new URL(value, "https://app.invalid")
    if (url.origin !== "https://app.invalid" || url.pathname.startsWith("//")) {
      return null
    }
    if (url.pathname === "/login" || url.pathname === "/signup") {
      return "/"
    }
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return null
  }
}

export function appReturnURL(
  config: AuthServerConfig,
  appReturn: string
): string {
  return new URL(appReturn, config.appURL).href
}

// Pure URL parsers (kept out of `@/lib/deviceFunnel` / `@/lib/onboardingIntent`
// so the SSR server bundle never pulls in `@/lib/firebase`).
const DEVICE_INTENTS = new Set([
  "claude",
  "codex",
  "cli",
  "mcp_link",
  "mcp_inbox_recovery",
])

function deviceFunnelIntent(destination: string): string | undefined {
  if (!destination) return undefined
  let path = destination
  try {
    path = decodeURIComponent(destination)
  } catch {
    /* keep raw */
  }
  if (!path.startsWith("/device")) return undefined
  const queryStart = path.indexOf("?")
  const params = new URLSearchParams(
    queryStart >= 0 ? path.slice(queryStart + 1) : ""
  )
  const raw = params.get("intent")?.trim().toLowerCase() ?? ""
  return DEVICE_INTENTS.has(raw) ? raw : undefined
}

function deviceFunnelLabel(destination: string): string {
  switch (deviceFunnelIntent(destination)) {
    case undefined:
    case "mcp_link":
    case "mcp_inbox_recovery":
      return ""
    case "claude":
      return "Claude Code"
    case "codex":
      return "Codex"
    default:
      return "the Ditto CLI"
  }
}

function isGoogleDocsNotionDestination(destination: string): boolean {
  try {
    const url = new URL(destination, "https://app.heyditto.ai")
    return (
      url.origin === "https://app.heyditto.ai" &&
      url.pathname === "/onboarding" &&
      url.searchParams.get("template") === "google-docs-notion"
    )
  } catch {
    return false
  }
}

async function resolveLoginContext(
  context: AuthRequestContext,
  pathname: string,
  appReturn: string | null
): Promise<AuthLoginContext | undefined> {
  if (appReturn) {
    const inviteMatch = /^\/companies\/join\/([^/?#]+)/.exec(appReturn)
    if (inviteMatch?.[1]) {
      let token = inviteMatch[1]
      try {
        token = decodeURIComponent(token)
      } catch {
        // Keep raw token if malformed percent-encoding.
      }
      if (token && !token.includes("/")) {
        const info = await authAPI<{
          companyName?: string
          companySlug?: string
        }>(
          context,
          `/api/v5/company-invite-links/${encodeURIComponent(token)}`
        ).catch(() => ({ status: 503, data: null }))
        const companyName =
          info.data?.companyName?.trim() ||
          (info.data?.companySlug?.trim()
            ? `@${info.data.companySlug.trim()}`
            : "")
        if (companyName) {
          return { kind: "company_invite", companyName }
        }
      }
    }
    if (deviceFunnelIntent(appReturn) === "mcp_link") {
      return { kind: "mcp_link" }
    }
    const cliLabel = deviceFunnelLabel(appReturn)
    if (cliLabel) {
      return { kind: "cli_connect", label: cliLabel }
    }
    if (isGoogleDocsNotionDestination(appReturn)) {
      return { kind: "template_docs_notion" }
    }
    return pathname === "/signup" ? { kind: "signup" } : { kind: "app_signin" }
  }
  if (pathname === "/signup") {
    return { kind: "signup" }
  }
  return undefined
}

export function publicError(
  message: string,
  result?: { referenceId?: string }
): AuthPublicError {
  return {
    message,
    ...(result?.referenceId ? { referenceId: result.referenceId } : {}),
  }
}

export async function loadAuthPage(
  context: AuthRequestContext,
  returnTo?: string,
  session?: AuthSession | null,
  appReturnOverride?: string | null
): Promise<AuthPageData> {
  const url = new URL(context.request.url)
  const target =
    returnTo === undefined
      ? safeReturnTo(
          url.pathname === "/login" || url.pathname === "/signup"
            ? url.searchParams.get("redirect")
            : url.pathname + url.search
        )
      : safeReturnTo(returnTo)
  const appReturn =
    target === "/"
      ? appReturnOverride !== undefined
        ? safeAppReturn(appReturnOverride)
        : safeAppReturn(url.searchParams.get("appReturn"))
      : null
  const page: AuthPageData = {
    path: url.pathname,
    returnTo: target,
    ...(appReturn ? { appReturn } : {}),
    csrfToken: context.csrfToken,
    session: session === undefined ? await readAuthSession(context) : session,
    error: null,
    microsoftEnabled: import.meta.env.VITE_MICROSOFT_SIGN_IN === "true",
    appURL: context.config.appURL,
    apiURL: context.config.apiOrigin,
  }
  const consent = new URL(target, context.config.publicOrigin)
  if (consent.pathname === "/oauth/consent") {
    const params: Record<string, string> = {}
    for (const name of [
      "client_id",
      "redirect_uri",
      "response_type",
      "scope",
      "state",
      "nonce",
      "code_challenge",
      "code_challenge_method",
      "resource",
    ])
      params[name] = consent.searchParams.get(name) || ""
    const reportQuery = new URLSearchParams()
    for (const field of ["required_connectors", "optional_connectors"]) {
      const value = consent.searchParams.getAll(field).join(",")
      if (value) {
        params[field] = value
        reportQuery.set(field, value)
      }
    }
    const reportFields = reportQuery.toString()
    const clientID = params.client_id
    const urlClient = /^https?:\/\//i.test(clientID)
    // A client-metadata URL has a profile too: the name its own document
    // publishes ("Claude Code"), resolved by the backend. That name is
    // optional, so a failed lookup still renders the consent page.
    const profilePromise = clientID
      ? authAPI<ConsentProfile>(
          context,
          `/api/v5/consent-profile/${encodeURIComponent(clientID)}`
        ).catch((error) => {
          if (!urlClient) throw error
          return { status: 503, data: null }
        })
      : Promise.resolve({ status: 200, data: null })
    const contextPromise =
      clientID && !urlClient && page.session?.canAccess
        ? authAPI<ConsentContext>(
            context,
            `/api/v2/oauth/consent-context?client_id=${encodeURIComponent(clientID)}${reportFields ? "&" + reportFields : ""}`
          )
        : Promise.resolve({ status: 200, data: null })
    // A metadata-URL client's context is read only for its chat apps; a
    // failure there just hides them.
    const chatContextPromise =
      clientID && urlClient && page.session?.canAccess
        ? authAPI<ConsentContext>(
            context,
            `/api/v2/oauth/consent-context?client_id=${encodeURIComponent(clientID)}`
          ).catch(() => ({ status: 503, data: null }))
        : Promise.resolve({ status: 200, data: null })
    const [profile, access, urlChatContext] = await Promise.all([
      profilePromise,
      contextPromise,
      chatContextPromise,
    ])
    const [agents, features] = page.session?.canAccess
      ? await Promise.all([
          authAPI<{ agents: ChatAgent[] }>(
            context,
            "/api/v5/chat-agents?status=active"
          ),
          authAPI<FeaturesResponse>(context, "/api/v5/features"),
        ])
      : [
          { status: 200, data: null },
          { status: 200, data: null },
        ]
    page.oauth = {
      params,
      profile: profile.data,
      context: access.data,
      chatContext: urlClient
        ? urlChatContext.status < 400
          ? urlChatContext.data
          : null
        : access.data,
      agents: agents.data?.agents ?? [],
      features: features.data,
      contextFailed: access.status >= 400,
      agentsFailed: agents.status >= 400,
    }
  } else if (/^\/apps\/consent\//.test(consent.pathname)) {
    const id = consent.pathname.slice("/apps/consent/".length)
    const response = await authAPI<{ consentRequest: ConsentRequest }>(
      context,
      `/api/v5/consent-requests/${encodeURIComponent(id)}`
    )
    page.appConsent = response.data?.consentRequest ?? null
  } else if (consent.pathname === "/device") {
    page.device = await loadDevicePage(
      context,
      consent.searchParams,
      page.session
    )
    if (!page.session?.canAccess)
      page.loginContext = { kind: "cli_connect", label: "the Ditto CLI" }
  } else if (consent.pathname === "/desktop-sign-in") {
    page.desktopSignIn =
      parseDesktopSignInParams(consent.searchParams) ?? undefined
  } else {
    page.loginContext = await resolveLoginContext(
      context,
      url.pathname,
      appReturn
    )
  }
  return page
}

/** Read a small URL-encoded form without allowing an unbounded multipart upload. */
export async function readAuthForm(request: Request): Promise<FormData | null> {
  if (
    !request.headers
      .get("Content-Type")
      ?.toLowerCase()
      .startsWith("application/x-www-form-urlencoded")
  )
    return null
  const reader = request.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let bytes = 0
  for (;;) {
    const next = await reader.read()
    if (next.done) break
    bytes += next.value.byteLength
    if (bytes > 32_768) {
      await reader.cancel()
      return null
    }
    chunks.push(next.value)
  }
  const joined = new Uint8Array(bytes)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.byteLength
  }
  const result = new FormData()
  for (const [key, value] of new URLSearchParams(
    new TextDecoder().decode(joined)
  ))
    result.append(key, value)
  return result
}

export function validAuthPost(
  context: AuthRequestContext,
  form: FormData
): boolean {
  if (context.request.headers.get("Origin") !== context.config.publicOrigin)
    return false
  const values = form.getAll("csrfToken")
  if (
    values.length !== 1 ||
    typeof values[0] !== "string" ||
    !/^[0-9a-f]{64}$/.test(values[0])
  )
    return false
  return timingSafeEqual(Buffer.from(values[0]), Buffer.from(context.csrfToken))
}

/** Switch only this immutable request jar. The browser changes only for an explicit account-switch action. */
export async function actingContext(
  context: AuthRequestContext,
  userID: string
): Promise<AuthRequestContext | null> {
  if (!userID || userID.length > 256) return null
  const acting = cloneAuthContext(context)
  const response = await authAPI(acting, "/api/v5/auth/session/switch", {
    method: "POST",
    body: { userID },
    relayCookies: false,
  })
  return response.status >= 200 && response.status < 300 ? acting : null
}

export function authResponse(
  context: AuthRequestContext,
  response: Response
): Response {
  response.headers.set("Cache-Control", "private, no-store, max-age=0")
  response.headers.set("Pragma", "no-cache")
  response.headers.set("Vary", "Cookie")
  response.headers.set("Referrer-Policy", "strict-origin")
  response.headers.set("X-Content-Type-Options", "nosniff")
  response.headers.set("X-Frame-Options", "DENY")
  // Browsers apply form-action to the complete redirect chain. OAuth's
  // registered callback is deliberately cross-origin, including after retry;
  // /auth/switch with appReturn redirects back to the paired Ditto app origin.
  const pathname = new URL(context.request.url).pathname
  const oauthPage =
    /^\/(?:oauth\/consent|desktop-sign-in|auth\/(?:oauth\/(?:approve|deny|accept-terms)|desktop-sign-in\/confirm))$/.test(
      pathname
    )
  const appOrigin = new URL(context.config.appURL).origin
  const formAction = oauthPage
    ? ""
    : pathname === "/auth/switch"
      ? `; form-action 'self' ${appOrigin}`
      : "; form-action 'self'"
  response.headers.set(
    "Content-Security-Policy",
    `frame-ancestors 'none'; base-uri 'none'${formAction}`
  )
  for (const cookie of context.setCookies)
    response.headers.append("Set-Cookie", cookie)
  return response
}
