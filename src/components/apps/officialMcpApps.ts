import type { CreateMCPServerRequest, MCPServer } from "@/api/mcpServers"
import type { SettingsAppStatus } from "@/components/modals/Settings/SettingsAppShell"
import type { BrandedConnector } from "@/lib/brandedConnectors"

/**
 * Apps Ditto connects through the vendor's own hosted MCP server: the branded
 * connectors the backend registry declares (lib/brandedConnectors.ts, backend
 * docs/branded-connectors.md). Connecting creates (or reuses) an ordinary user
 * MCP server pointed at the connector's `url` and starts the MCP OAuth sign-in
 * the backend runs for any user server. Adding a vendor is a backend registry
 * entry; nothing here names one.
 */
export type OfficialMcpApp = BrandedConnector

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
 * duplicate tools. An OAuth server wins over a hand-added header one.
 */
export function findOfficialMcpServer(
  app: OfficialMcpApp,
  servers: readonly MCPServer[]
): MCPServer | undefined {
  const matches = officialMcpServers(app, servers)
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

export function officialMcpServerRequest(
  app: OfficialMcpApp
): CreateMCPServerRequest {
  return {
    name: app.name,
    transport: "sse",
    config: { url: app.url, auth_type: "oauth" },
    enabled: true,
    metadata: { official_app: app.id },
  }
}

/**
 * Catalog status for the app given the person's matching server. A server
 * that exists but cannot be used (expired sign-in, disabled, or saved without
 * OAuth, which these vendors do not accept) needs attention rather than
 * reading as connected.
 */
export function officialMcpAppStatus(
  server: MCPServer | undefined
): SettingsAppStatus {
  if (!server) return "available"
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
