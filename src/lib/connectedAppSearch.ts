import type { ComposioApp } from "@/api/composio"
import type { GitHubStatus } from "@/api/github"
import type { MCPServer } from "@/api/mcpServers"
import { isBuiltInNativeApp, type NativeApp } from "@/api/nativeApps"
import { presentComposioApp } from "@/components/apps/catalogPresentation"
import { officialMcpAppStatus } from "@/components/apps/officialMcpApps"
import { msg, type TranslateFn } from "@/i18n"
import { brandedConnectorLogoURL } from "@/lib/brandedConnectors"

/** Where a connected app is managed. */
export type ConnectedAppTarget =
  | { path: string }
  /** A branded connector, opened by name (requestConnectorManager). */
  | { connectorId: string }

/** An app the person connected, as ⌘K search lists it. */
export interface ConnectedAppResult {
  key: string
  name: string
  description: string
  iconUrl?: string
  /** A bundled logo (ConnectorLogo), for an app whose list sends no icon. */
  logoKey?: string
  needsAttention: boolean
  target: ConnectedAppTarget
}

export interface ConnectedAppSources {
  composio: readonly ComposioApp[]
  native: readonly NativeApp[]
  github: GitHubStatus | undefined
  servers: readonly MCPServer[]
}

const managerPath = (slug: string, source: "ditto" | "composio") =>
  `/settings/apps?connect=${encodeURIComponent(slug)}&connectSource=${source}`

const isConnected = (status: string) =>
  status === "connected" || status === "needs_attention"

/**
 * Every app the person connected, one row per manager. Two connections to one
 * product (Slack as a chat app, and Slack as a tool) have separate managers,
 * so both are listed; their descriptions tell them apart.
 */
export function connectedAppResults(
  sources: ConnectedAppSources,
  t: TranslateFn
): ConnectedAppResult[] {
  const results = new Map<string, ConnectedAppResult>()
  const add = (result: ConnectedAppResult) => {
    if (!results.has(result.key)) results.set(result.key, result)
  }

  for (const app of sources.native) {
    // Ditto holds a built-in app's credential, so it has nothing to manage.
    if (
      !app.enabled ||
      isBuiltInNativeApp(app) ||
      !isConnected(app.connectionStatus)
    )
      continue
    add({
      key: `quick-search-app-ditto-${app.id}`,
      name: app.name,
      description: app.description,
      iconUrl: app.iconUrl,
      needsAttention: app.connectionStatus === "needs_attention",
      target: { path: managerPath(app.id, "ditto") },
    })
  }
  if (sources.github?.connected || sources.github?.reauthorizationRequired)
    add({
      key: "quick-search-app-ditto-github",
      name: "GitHub",
      logoKey: "github",
      description: t(
        msg("Let Ditto Code clone and work on your repositories.")
      ),
      needsAttention: sources.github.reauthorizationRequired,
      target: { path: managerPath("github", "ditto") },
    })
  for (const app of sources.composio.map(presentComposioApp)) {
    if (!isConnected(app.connectionStatus)) continue
    add({
      key: `quick-search-app-composio-${app.slug}`,
      name: app.name,
      description: app.description,
      iconUrl: app.iconUrl,
      needsAttention: app.connectionStatus === "needs_attention",
      target: { path: managerPath(app.slug, "composio") },
    })
  }
  for (const server of sources.servers) {
    const connector = server.connector
    if (connector) {
      const status = officialMcpAppStatus(server)
      // Added, but its sign-in was never finished.
      if (status === "available") continue
      add({
        key: `quick-search-app-branded-${connector.id}`,
        name: connector.name,
        description: t(connector.description),
        iconUrl: brandedConnectorLogoURL(connector),
        needsAttention: status === "attention",
        target: { connectorId: connector.id },
      })
      continue
    }
    // Added, but never signed in to.
    if (
      server.config.auth_type === "oauth" &&
      server.oauth_status !== "connected" &&
      server.oauth_status !== "expired"
    )
      continue
    add({
      key: `quick-search-app-mcp-${server.id}`,
      name: server.name,
      description: server.description?.trim() || t(msg("MCP server")),
      needsAttention: !server.enabled || server.oauth_status === "expired",
      // The link a "reconnect this server" notice uses: it opens that row.
      target: {
        path: `/connections/mcp?reconnect=${encodeURIComponent(server.id)}`,
      },
    })
  }
  return [...results.values()]
}

/** Apps whose name contains `term`; names that start with it come first. */
export function searchConnectedApps(
  apps: readonly ConnectedAppResult[],
  term: string
): ConnectedAppResult[] {
  const needle = term.trim().toLowerCase()
  if (!needle) return []
  const at = (app: ConnectedAppResult) => app.name.toLowerCase().indexOf(needle)
  return [
    ...apps.filter((app) => at(app) === 0),
    ...apps.filter((app) => at(app) > 0),
  ]
}
