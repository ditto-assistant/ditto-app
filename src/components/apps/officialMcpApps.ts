import type { CreateMCPServerRequest, MCPServer } from "@/api/mcpServers"
import type { SettingsAppStatus } from "@/components/modals/Settings/SettingsAppShell"
import type { BrandedConnector } from "@/lib/brandedConnectors"
import type { BrandedConnectorAPIKey } from "@/lib/brandedConnectorSchema"

/**
 * Apps Ditto connects through the vendor's own hosted MCP server: the branded
 * connectors the backend registry declares (lib/brandedConnectors.ts, backend
 * docs/branded-connectors.md). Connecting creates (or reuses) an ordinary user
 * MCP server pointed at the connector's `url` and starts the MCP OAuth sign-in
 * the backend runs for any user server. A connector whose `auth` is
 * "api_key" instead saves a key the person pastes as the server's static
 * header. Adding a vendor is a backend registry entry; nothing here names one.
 */
export type OfficialMcpApp = BrandedConnector

/**
 * Whether the connector declares API-key sign-in, even when its key
 * description failed to parse. Such a connector must never start OAuth.
 */
export function officialMcpDeclaresAPIKey(
  app: Pick<OfficialMcpApp, "auth"> | undefined
): boolean {
  return app?.auth === "api_key"
}

/**
 * Where an API-key connector's key goes, or undefined for a connector that
 * signs in with OAuth (including an `auth` mode this build does not know).
 */
export function officialMcpAPIKey(
  app: Pick<OfficialMcpApp, "auth" | "api_key"> | undefined
): BrandedConnectorAPIKey | undefined {
  if (app?.auth !== "api_key") return undefined
  return app.api_key
}

/** The header value a key is sent as: `scheme key`, or the bare key. */
export function officialMcpKeyHeaderValue(
  spec: BrandedConnectorAPIKey,
  key: string
): string {
  const scheme = spec.scheme?.trim()
  return scheme ? `${scheme} ${key}` : key
}

/** Whether the server sends a non-empty value in the key's header. */
export function hasOfficialMcpKey(
  server: MCPServer,
  spec: BrandedConnectorAPIKey
): boolean {
  const wanted = spec.header.toLowerCase()
  return Object.entries(server.config.headers ?? {}).some(
    ([name, value]) => name.toLowerCase() === wanted && value.trim() !== ""
  )
}

export type OfficialMcpKeyProblem = "empty" | "whitespace" | "prefix"

/**
 * What is wrong with a pasted key, if anything. A key with the wrong prefix
 * is never sent: it is most likely another secret pasted by mistake.
 */
export function officialMcpKeyProblem(
  spec: BrandedConnectorAPIKey,
  raw: string
): OfficialMcpKeyProblem | undefined {
  const key = raw.trim()
  if (!key) return "empty"
  if (/\s/.test(key)) return "whitespace"
  if (spec.prefix && !key.startsWith(spec.prefix)) return "prefix"
  return undefined
}

/** The partner's page for creating a key, only when it is https. */
export function officialMcpKeyHelpURL(
  spec: BrandedConnectorAPIKey
): string | undefined {
  const url = spec.help_url ? parseURL(spec.help_url.trim()) : undefined
  return url?.protocol === "https:" ? url.href : undefined
}

/**
 * The config that sends `key` to the app: the server's URL (the app's for a
 * new server), its other headers, and the key in the connector's header,
 * replacing any earlier value, sent as static headers.
 */
export function officialMcpKeyConfig(
  app: OfficialMcpApp,
  spec: BrandedConnectorAPIKey,
  key: string,
  server?: MCPServer
): CreateMCPServerRequest["config"] {
  const wanted = spec.header.toLowerCase()
  const kept = Object.entries(server?.config.headers ?? {}).filter(
    ([name]) => name.toLowerCase() !== wanted
  )
  // A key is a bearer credential: never send it over plain http. A matched
  // row saved with an http:// (or unparsable) URL is moved to the
  // connector's own https URL.
  const existingURL = server?.config.url
    ? parseURL(server.config.url)
    : undefined
  return {
    url: existingURL?.protocol === "https:" ? server!.config.url! : app.url,
    // Explicit, so a row once saved for OAuth (a connector that changed its
    // sign-in, or a hand-added server at the same URL) sends the key.
    auth_type: "headers",
    headers: {
      ...Object.fromEntries(kept),
      [spec.header]: officialMcpKeyHeaderValue(spec, key.trim()),
    },
  }
}

/**
 * Compares server URLs the way a person means them: case-insensitive host, no
 * trailing slash, and https assumed when the scheme was left off.
 */
export function normalizeMcpServerURL(url: string): string {
  const trimmed = url.trim()
  const parsed =
    parseURL(trimmed) ??
    (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)
      ? undefined
      : parseURL(`https://${trimmed}`))
  if (!parsed) return trimmed
  const path = parsed.pathname.replace(/\/+$/, "")
  return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}`
}

function parseURL(text: string): URL | undefined {
  try {
    return new URL(text)
  } catch {
    return undefined
  }
}

/**
 * Every server of the person's that is this app. A row the backend stamped
 * with this connector counts even when its URL is another one the connector
 * matches (Leadpoet's www host, say). Usually one; a second can exist when
 * someone added the same partner by hand.
 */
export function officialMcpServers(
  app: OfficialMcpApp,
  servers: readonly MCPServer[]
): MCPServer[] {
  const target = normalizeMcpServerURL(app.url)
  return servers.filter(
    (server) =>
      server.connector?.id === app.id ||
      (server.config.url !== undefined &&
        normalizeMcpServerURL(server.config.url) === target)
  )
}

/**
 * The person's existing server for this app, if any. Reusing it matters: a
 * second server for the same vendor is a second session and a second set of
 * duplicate tools. An OAuth server wins over a hand-added header one; for an
 * API-key app, a server that sends a key wins.
 */
export function findOfficialMcpServer(
  app: OfficialMcpApp,
  servers: readonly MCPServer[]
): MCPServer | undefined {
  const matches = officialMcpServers(app, servers)
  const spec = officialMcpAPIKey(app)
  if (spec)
    return (
      matches.find(
        (server) => server.enabled && hasOfficialMcpKey(server, spec)
      ) ??
      matches.find((server) => hasOfficialMcpKey(server, spec)) ??
      matches[0]
    )
  return (
    matches.find(
      (server) =>
        server.config.auth_type === "oauth" &&
        server.oauth_status === "connected"
    ) ??
    matches.find((server) => server.config.auth_type === "oauth") ??
    matches[0]
  )
}

/**
 * The server to create for the app. With `key` (an API-key app), the key is
 * saved as the connector's static header; without, the server signs in with
 * OAuth.
 */
export function officialMcpServerRequest(
  app: OfficialMcpApp,
  key?: string
): CreateMCPServerRequest {
  const spec = officialMcpAPIKey(app)
  return {
    name: app.name,
    transport: "sse",
    config:
      spec && key !== undefined
        ? officialMcpKeyConfig(app, spec, key)
        : { url: app.url, auth_type: "oauth" },
    enabled: true,
    metadata: { official_app: app.id },
  }
}

// The backend's fixed reason for a server it skips because the partner
// refused its credentials (pkg/mcp connectReasonAuthorization).
const AUTHORIZATION_UNAVAILABLE_REASON = "authorization is missing or expired"

/** The partner recently refused the key this server sends. */
export function officialMcpKeyRejected(server: MCPServer): boolean {
  const health = server.connection_health
  return (
    health?.status === "unavailable" &&
    health.reason === AUTHORIZATION_UNAVAILABLE_REASON
  )
}

/**
 * Catalog status for the app given the person's matching server. A server
 * that exists but cannot be used (expired sign-in, disabled, or saved without
 * OAuth, which these vendors do not accept) needs attention rather than
 * reading as connected. An API-key app (`app`, else the server's own
 * connector) is connected while its server is on and sends a key the partner
 * has not refused; it never reads `oauth_status`.
 */
export function officialMcpAppStatus(
  server: MCPServer | undefined,
  app: OfficialMcpApp | undefined = server?.connector
): SettingsAppStatus {
  if (!server) return "available"
  const spec = officialMcpAPIKey(app)
  // Declared API-key sign-in with an unreadable key description: nothing
  // here can connect it, and OAuth is not its sign-in.
  if (!spec && officialMcpDeclaresAPIKey(app)) return "attention"
  if (spec) {
    if (server.config.auth_type === "oauth") return "attention"
    if (!server.enabled) return "attention"
    if (!hasOfficialMcpKey(server, spec)) return "attention"
    if (officialMcpKeyRejected(server)) return "attention"
    return "connected"
  }
  if (server.config.auth_type !== "oauth") return "attention"
  if (!server.enabled) return "attention"
  switch (server.oauth_status) {
    case "connected":
      return "connected"
    case "expired":
      return "attention"
    default:
      return "available"
  }
}

/**
 * When the sign-in window is blocked the whole tab goes to the vendor, so the
 * watch that would announce the result is gone by the time the person is back.
 * The app being signed in to is remembered across that navigation instead.
 */
const PENDING_REDIRECT_KEY = "ditto.officialMcp.pendingRedirect"
export const PENDING_REDIRECT_TTL_MS = 15 * 60_000

export function rememberOfficialMcpRedirect(slug: string, now = Date.now()) {
  try {
    localStorage.setItem(
      PENDING_REDIRECT_KEY,
      JSON.stringify({ slug, at: now })
    )
  } catch {
    // Storage blocked: the connection still works, only the toast is lost.
  }
}

/** The app a full-page sign-in left for, if it is recent enough to announce. */
export function pendingOfficialMcpRedirect(
  now = Date.now()
): string | undefined {
  try {
    const raw = localStorage.getItem(PENDING_REDIRECT_KEY)
    if (!raw) return undefined
    const value: unknown = JSON.parse(raw)
    if (
      typeof value === "object" &&
      value !== null &&
      "slug" in value &&
      "at" in value &&
      typeof value.slug === "string" &&
      typeof value.at === "number" &&
      now - value.at < PENDING_REDIRECT_TTL_MS
    )
      return value.slug
    localStorage.removeItem(PENDING_REDIRECT_KEY)
  } catch {
    // Unreadable or blocked storage reads as nothing pending.
  }
  return undefined
}

export function forgetOfficialMcpRedirect() {
  try {
    localStorage.removeItem(PENDING_REDIRECT_KEY)
  } catch {
    // Nothing to forget when storage is blocked.
  }
}
