import type { CreateMCPServerRequest, MCPServer } from "@/api/mcpServers"
import type { SettingsAppStatus } from "@/components/modals/Settings/SettingsAppShell"

/**
 * Apps Ditto connects through the vendor's own hosted MCP server, using the
 * MCP OAuth flow the backend already runs for any user MCP server (discovery,
 * dynamic client registration, PKCE; pkg/mcp/oauthspec.go). The catalog entry
 * only saves the person from pasting a URL: connecting creates (or reuses) an
 * ordinary user MCP server pointed at `url` and starts its OAuth sign-in.
 *
 * Add a vendor only after checking that its server answers an unauthenticated
 * request with a `WWW-Authenticate` challenge naming protected-resource
 * metadata, and that its authorization server offers a registration endpoint
 * and S256 PKCE. Composio's copies of these toolkits are DCR-only and hidden
 * from the Composio catalog on purpose (DITTO-1885).
 *
 * Two more things the backend's OAuth client (mcp-go) needs, which a vendor
 * can get wrong while still looking standard:
 * - The protected-resource metadata's `resource` must be this `url` (a
 *   trailing slash aside). Otter.ai declares `https://mcp.otter.ai/` for a
 *   server at `/mcp`, so discovery refuses it (DITTO-1860).
 * - The `authorization_endpoint` must have no query string: mcp-go appends
 *   `?…` to it. Ramp's ends in `?auth_level=auto`, which turns the request
 *   into `…?auth_level=auto?client_id=…` (DITTO-1850).
 */
export type OfficialMcpApp = {
  slug: string
  name: string
  categories: string[]
  url: string
}

export const OFFICIAL_MCP_APPS: readonly OfficialMcpApp[] = [
  {
    // DITTO-1848. Checked 2026-11-03: mcp.granola.ai answers 401 with
    // resource_metadata; mcp-auth.granola.ai advertises /oauth2/register,
    // S256 and offline_access.
    slug: "granola",
    name: "Granola",
    categories: ["Productivity"],
    url: "https://mcp.granola.ai/mcp",
  },
  {
    // DITTO-1831. Checked 2026-11-04: answers 401 with resource_metadata for
    // resource https://netlify-mcp.netlify.app/mcp; the authorization server
    // (same host) advertises /oauth-server/reg, S256 and offline_access.
    slug: "netlify",
    name: "Netlify",
    categories: ["Developer tools"],
    url: "https://netlify-mcp.netlify.app/mcp",
  },
  {
    // DITTO-1833. Checked 2026-11-04: answers 401 with resource_metadata and
    // scope "openid offline_access" for resource
    // https://api.wisprflow.ai/connect/mcp; mcp-auth.wisprflow.com advertises
    // /oauth2/register, S256 and client ID metadata documents.
    slug: "wispr-flow",
    name: "Wispr Flow",
    categories: ["Productivity"],
    url: "https://api.wisprflow.ai/connect/mcp",
  },
  {
    // DITTO-2357. HighLevel's official MCP v2 (LeadConnector) is OAuth-first:
    // the person signs in to HighLevel, picks the sub-account(s) in
    // HighLevel's own chooser and approves scopes, so no Private Integration
    // Token is needed. The generic /mcp/v2 path is used because HighLevel
    // allowlists clients on its per-client paths (/mcp/openai/v2 refuses
    // Ditto's registration as unrecognized_client). Its protected-resource
    // metadata names `/mcp/` rather than this URL, which the backend handles
    // for HighLevel specifically (pkg/mcp/highlevel, pkg/mcp/useroauth.go).
    // Checked 2026-11-05: registration 201 and authorize 302 to HighLevel's
    // sub-account picker. The Composio Private Integration Token toolkit
    // (highlevel_mcp) stays reachable as an advanced fallback for people
    // already connected through it.
    slug: "highlevel",
    name: "HighLevel",
    categories: ["CRM", "Marketing"],
    url: "https://services.leadconnectorhq.com/mcp/v2",
  },
  {
    // DITTO-1974. Checked 2026-11-12: answers 401 with resource_metadata for
    // resource https://leadpoet.com/mcp; the authorization server (same
    // host) advertises /oauth/register, S256 and the refresh_token grant.
    // Leadpoet's own consent page chooses read only or read and edit, and
    // whether sending is allowed. The backend holds every Leadpoet tool not
    // declared read-only for the person's approval (pkg/mcp/leadpoet).
    slug: "leadpoet",
    name: "Leadpoet",
    categories: ["Sales", "CRM"],
    url: "https://leadpoet.com/mcp",
  },
]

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
 * The person's existing server for this app, if any. Reusing it matters: a
 * second server for the same vendor is a second session and a second set of
 * duplicate tools. An OAuth server wins over a hand-added header one.
 */
export function findOfficialMcpServer(
  app: OfficialMcpApp,
  servers: readonly MCPServer[]
): MCPServer | undefined {
  const target = normalizeMcpServerURL(app.url)
  const matches = servers.filter(
    (server) =>
      server.config.url !== undefined &&
      normalizeMcpServerURL(server.config.url) === target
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

export function officialMcpServerRequest(
  app: OfficialMcpApp
): CreateMCPServerRequest {
  return {
    name: app.name,
    transport: "sse",
    config: { url: app.url, auth_type: "oauth" },
    enabled: true,
    metadata: { official_app: app.slug },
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
