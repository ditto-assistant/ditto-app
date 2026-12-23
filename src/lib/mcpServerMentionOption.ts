import type { MCPServer } from "@/api/mcpServers"
import type { MentionOption } from "@/components/RepoMentionPopover"
import type { TranslateFn } from "@/i18n"
import { brandedConnectorLogoURL } from "@/lib/brandedConnectors"
import { mcpServerMentionToken } from "@/lib/contextMentions"

/**
 * The composer @-mention option for one of the person's MCP servers.
 *
 * A server on a branded connector (`server.connector`, lib/brandedConnectors.ts)
 * is offered as the partner's app: its name, logo and copy, under Apps. Only
 * a custom server is offered under MCP servers. Either way the mention sent
 * is the same `mcp_server` mention of this server, so what the agent can use
 * and what restricted agents are offered (mentionPolicyTarget) do not change.
 */
export function mcpServerMentionOption(
  server: MCPServer,
  t: TranslateFn,
  /** Set when several servers share this connector: what tells them apart. */
  qualifier?: string
): MentionOption {
  const token = mcpServerMentionToken(server.name, server.id)
  const base = {
    key: `mcp:${server.id}`,
    token,
    contextMention: { type: "mcp_server" as const, id: server.id, token },
  }
  const connector = server.connector
  if (connector) {
    return {
      ...base,
      kind: "app",
      label: qualifier ? `${connector.name} (${qualifier})` : connector.name,
      detail: t(connector.description),
      iconUrl: brandedConnectorLogoURL(connector),
    }
  }
  return {
    ...base,
    kind: "mcp_server",
    label: server.name,
    detail: server.description?.trim() || "Connected MCP server",
  }
}

/**
 * Options for all of the person's servers. The composer maps a mention's
 * visible text back to the option it came from, so no two options may share a
 * label: two servers on one connector (two Leadpoet workspaces, say) are
 * qualified by their own names, any label still shared (two custom servers
 * with one name, or branded servers with one name) by a short id, and by the
 * whole id if even that collides.
 */
export function mcpServerMentionOptions(
  servers: readonly MCPServer[],
  t: TranslateFn
): MentionOption[] {
  const shortId = (server: MCPServer) => server.id.slice(0, 6)
  const perConnector = new Map<string, number>()
  for (const server of servers) {
    const id = server.connector?.id
    if (id) perConnector.set(id, (perConnector.get(id) ?? 0) + 1)
  }
  const options = servers.map((server) => {
    const shared = server.connector
      ? (perConnector.get(server.connector.id) ?? 0) > 1
      : false
    return mcpServerMentionOption(
      server,
      t,
      shared ? server.name.trim() || shortId(server) : undefined
    )
  })
  const labelCount = new Map<string, number>()
  for (const option of options)
    labelCount.set(option.label, (labelCount.get(option.label) ?? 0) + 1)
  const qualified = options.map((option, i) => {
    if ((labelCount.get(option.label) ?? 0) < 2) return option
    const server = servers[i]!
    return server.connector
      ? mcpServerMentionOption(server, t, shortId(server))
      : { ...option, label: `${option.label} (${shortId(server)})` }
  })
  // Ids that share their first characters as well: the whole id is unique.
  const qualifiedCount = new Map<string, number>()
  for (const option of qualified)
    qualifiedCount.set(
      option.label,
      (qualifiedCount.get(option.label) ?? 0) + 1
    )
  return qualified.map((option, i) => {
    if ((qualifiedCount.get(option.label) ?? 0) < 2) return option
    const server = servers[i]!
    return server.connector
      ? mcpServerMentionOption(server, t, server.id)
      : { ...option, label: `${server.name.trim() || "Server"} (${server.id})` }
  })
}
